const Booking = require('../models/Booking');
const Provider = require('../models/Provider');
const Service = require('../models/Service');
const SystemConfig = require('../models/SystemConfig');
const Wallet = require('../models/Wallet');
const BlockedArea = require('../models/BlockedArea');
const DistrictLock = require('../models/DistrictLock');
const ProviderBlockedUser = require('../models/ProviderBlockedUser');
const { addBookingTimeout } = require('../queue/queues');
const { createNotification } = require('./notificationService');
const { emitBookingUpdate } = require('./notificationService');
const { sendBookingCreated } = require('./bookingNotificationService');
const { validateProviderCanAccept, validateProviderCanComplete, haversineDistanceKm } = require('./geoService');
const { withAcceptLock, withSlotLock } = require('../middleware/redisLock');
const DoctorSlot = require('../models/DoctorSlot');
const { addRiskFactor, addUserRiskFactor, recalcAndMaybeSuspend } = require('./riskScoreService');
const { validateCreateBooking } = require('./bookingValidation');

const DEFAULT_TIMEOUT_MINS = 10;
const DEFAULT_MAX_RADIUS_KM = 50;

async function getConfig(key, defaultValue) {
  const c = await SystemConfig.findOne({ key }).lean();
  return c?.value ?? defaultValue;
}

function normalizeStatus(s) {
  const map = { pending: 'requested', accepted: 'matched' };
  return map[s] || s;
}

async function findMatchingProviders(serviceType, location, date, isEmergency = false, userId = null, providerGenderPreference = null) {
  const district = location?.district || location?.village || '';
  const state = location?.state || '';
  if (!district && !state) return [];

  const query = {
    verified: true,
    suspended: { $ne: true },
    deletedAt: null,
    serviceType,
    $or: [
      { 'coverageAreas.district': new RegExp(district, 'i') },
      { 'coverageAreas.state': new RegExp(state, 'i') },
      { 'coverageAreas.village': new RegExp(location?.village || '', 'i') },
    ],
  };
  if (isEmergency) query.emergencyAvailability = true;
  query.$or.push({ online: true });
  let providers = await Provider.find(query)
    .populate('userId', 'name mobile')
    .sort({ rating: -1, trustScore: -1 })
    .limit(50)
    .lean();

  const activeStatuses = ['accepted', 'en_route', 'in_progress'];
  const bookingDate = new Date(date);
  const startOfDay = new Date(bookingDate);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(startOfDay);
  endOfDay.setDate(endOfDay.getDate() + 1);
  const providerIds = providers.map((p) => p._id);
  const [activeCounts, dayCounts, blockedByProvider] = await Promise.all([
    Booking.aggregate([{ $match: { providerId: { $in: providerIds }, status: { $in: activeStatuses } } }, { $group: { _id: '$providerId', count: { $sum: 1 } } }]),
    Booking.aggregate([{ $match: { providerId: { $in: providerIds }, date: { $gte: startOfDay, $lt: endOfDay }, status: { $in: ['accepted', 'en_route', 'in_progress', 'completed', 'closed'] } } }, { $group: { _id: '$providerId', count: { $sum: 1 } } }]),
    userId ? ProviderBlockedUser.find({ providerId: { $in: providerIds }, userId }).select('providerId').lean() : [],
  ]);
  const activeMap = Object.fromEntries((activeCounts || []).map((r) => [r._id.toString(), r.count]));
  const dayMap = Object.fromEntries((dayCounts || []).map((r) => [r._id.toString(), r.count]));
  const blockedSet = new Set((blockedByProvider || []).map((b) => b.providerId.toString()));

  providers = providers.filter((p) => {
    if (userId && blockedSet.has(p._id.toString())) return false;
    const maxActive = p.maxActiveBookings ?? 5;
    const maxDay = p.maxBookingsPerDay ?? 20;
    if ((activeMap[p._id] || 0) >= maxActive) return false;
    if ((dayMap[p._id] || 0) >= maxDay) return false;
    return true;
  });

  const bookingLat = location?.lat;
  const bookingLng = location?.lng;
  if (providerGenderPreference && providerGenderPreference !== 'any') {
    providers = providers.filter((p) => !p.gender || p.gender === 'any' || p.gender === providerGenderPreference);
  }

  if (Number.isFinite(bookingLat) && Number.isFinite(bookingLng)) {
    providers = providers
      .map((p) => {
        const dist = haversineDistanceKm(p.lastKnownLat, p.lastKnownLng, bookingLat, bookingLng);
        return { ...p, _distanceKm: dist };
      })
      .sort((a, b) => {
        const aDist = a._distanceKm ?? 999;
        const bDist = b._distanceKm ?? 999;
        return aDist - bDist;
      })
      .slice(0, 20);
  } else {
    providers = providers.slice(0, 20);
  }
  return providers;
}

async function createBookingWithMatching(userId, payload, deviceId = null) {
  const { serviceType, location, date, time, notes, reportUrls, photoUrls, isEmergency, requiresAmbulance, criticalPatientNotes, destination, providerGenderPreference, durationMinutes, addOns, bookForMemberId, preferredProviderId } = payload;
  const validation = await validateCreateBooking(userId, payload, deviceId);
  if (!validation.allowed) {
    const err = new Error(validation.error);
    err.code = 'BOOKING_VALIDATION';
    throw err;
  }
  const isAmbulance = serviceType === 'ambulance';
  const status = 'requested';

  let baseAmount = 0;
  let perKmPrice = 0;
  let emergencySurcharge = 0;
  const serviceDoc = await Service.findOne({ slug: serviceType, active: true }).lean();
  if (serviceDoc) {
    baseAmount = Number(serviceDoc.basePrice) || 0;
    perKmPrice = Number(serviceDoc.perKmPrice) || 0;
    emergencySurcharge = Number(serviceDoc.emergencySurcharge) || 0;
  } else {
    baseAmount = isAmbulance
      ? (await getConfig('ambulance_booking_amount', 0)) || (await getConfig('base_booking_amount', 0)) || 0
      : (await getConfig('base_booking_amount', 0)) || 0;
    emergencySurcharge = (await getConfig('emergency_surcharge', 0)) || 0;
  }
  const peakSurcharge = (await getConfig('peak_surcharge', 0)) || 0;
  const commissionRate = (await getConfig('commission_rate', 0.1)) || 0.1;
  let amount = Number(baseAmount) || 0;
  if (isEmergency || isAmbulance) amount += Number(emergencySurcharge) || 0;
  const timeHour = time ? parseInt(String(time).split(':')[0], 10) : null;
  const peakHours = (await getConfig('peak_hours', [18, 19, 20, 21]));
  const peakArr = Array.isArray(peakHours) ? peakHours : [18, 19, 20, 21];
  if (timeHour != null && peakArr.includes(timeHour)) amount += Number(peakSurcharge) || 0;
  const addOnsList = Array.isArray(addOns) ? addOns : [];
  const addOnsTotal = addOnsList.reduce((sum, a) => sum + (Number(a.price) || 0), 0);
  amount += addOnsTotal;
  const commission = Math.round(amount * commissionRate * 100) / 100;

  if (!isAmbulance) {
    if (payload.providerId) {
      const provider = await Provider.findById(payload.providerId).lean();
      if (!provider || provider.suspended || !provider.verified) {
        const err = new Error('Selected provider is no longer available.');
        err.code = 'BOOKING_VALIDATION';
        throw err;
      }
      if (!provider.online) {
        const err = new Error('Provider is currently offline. Please choose another or try later.');
        err.code = 'PROVIDER_OFFLINE';
        throw err;
      }
      const activeCount = await Booking.countDocuments({ providerId: provider._id, status: { $in: ['accepted', 'en_route', 'in_progress'] } });
      if (activeCount >= (provider.maxActiveBookings ?? 5)) {
        const err = new Error('Provider is busy. Please choose another provider.');
        err.code = 'BOOKING_VALIDATION';
        throw err;
      }
    }
    const providersCheck = await findMatchingProviders(serviceType, location, new Date(date), !!isEmergency, userId, providerGenderPreference || null);
    if (providersCheck.length === 0) {
      const err = new Error('No provider available in your area. Try a different date or location.');
      err.code = 'BOOKING_VALIDATION';
      throw err;
    }
  }

  const selectedProviderId = payload.providerId || preferredProviderId || null;
  const finalStatus = selectedProviderId ? 'matched' : status;

  const booking = await Booking.create({
    userId,
    bookForMemberId: bookForMemberId || undefined,
    preferredProviderId: preferredProviderId || undefined,
    providerId: selectedProviderId || undefined,
    serviceType,
    providerGenderPreference: providerGenderPreference || 'any',
    durationMinutes: Number(durationMinutes) || (serviceDoc?.durationMinutes) || 60,
    addOns: addOnsList.map((a) => ({ addOnId: a.addOnId, name: a.name, price: Number(a.price) || 0 })),
    location,
    destination: isAmbulance && destination ? destination : undefined,
    date: new Date(date),
    time,
    notes,
    reportUrls: Array.isArray(reportUrls) ? reportUrls : undefined,
    photoUrls: Array.isArray(photoUrls) ? photoUrls : undefined,
    isEmergency: !!isEmergency || !!isAmbulance,
    requiresAmbulance: !!requiresAmbulance || !!isAmbulance,
    criticalPatientNotes: criticalPatientNotes || undefined,
    status: finalStatus,
    amount,
    commission,
    timeline: [{ status: finalStatus, at: new Date(), note: selectedProviderId ? 'Created (provider selected)' : 'Created' }],
  });

  if (!isAmbulance) {
    const timeoutMins = await getConfig('booking_timeout_mins', DEFAULT_TIMEOUT_MINS);
    const delayMs = timeoutMins * 60 * 1000;
    try {
      addBookingTimeout(booking._id.toString(), delayMs);
    } catch (e) {}
  }

  if (selectedProviderId) {
    try {
      await createNotification({
        recipientType: 'provider',
        providerId: selectedProviderId,
        type: 'booking_created',
        title: 'New booking request',
        body: `${serviceType} at ${location?.village || location?.district} on ${new Date(date).toLocaleDateString()}`,
        data: { bookingId: booking._id },
      });
    } catch (e) {}
  } else {
    const providers = await findMatchingProviders(serviceType, location, new Date(date), !!isEmergency, userId, providerGenderPreference || null);
    if (providers.length > 0) {
      await Booking.findByIdAndUpdate(booking._id, { status: 'broadcasting' });
      booking.status = 'broadcasting';
      for (const p of providers) {
        try {
          await createNotification({
            recipientType: 'provider',
            providerId: p._id,
            type: 'booking_created',
            title: 'New booking request',
            body: `${serviceType} at ${location?.village || location?.district} on ${new Date(date).toLocaleDateString()}`,
            data: { bookingId: booking._id },
          });
        } catch (e) {}
      }
    }
  }

  const populated = await Booking.findById(booking._id).populate('userId', 'name mobile');
  try { await emitBookingUpdate(populated); } catch (e) {}
  try { await sendBookingCreated(populated); } catch (e) {}
  return populated;
}

async function providerAccept(bookingId, providerId, options = {}) {
  return withAcceptLock(bookingId, async () => {
    const { providerLat, providerLng, deviceId, adminOverride } = options;
    const booking = await Booking.findById(bookingId);
    if (!booking) return { booking: null, error: 'Booking not found' };
    if (!['pending', 'requested', 'broadcasting', 'matched'].includes(booking.status)) {
      return { booking: null, error: 'Booking no longer available' };
    }
    const provider = await Provider.findById(providerId).lean();
    if (!provider) return { booking: null, error: 'Provider not found' };
    const blocked = await ProviderBlockedUser.findOne({ providerId, userId: booking.userId });
    if (blocked) return { booking: null, error: 'You cannot accept bookings from this patient.' };
    const activeStatuses = ['accepted', 'en_route', 'in_progress'];
    const [activeCount, dayCount] = await Promise.all([
      Booking.countDocuments({ providerId, status: { $in: activeStatuses } }),
      Booking.countDocuments({
        providerId,
        date: { $gte: new Date(new Date().setHours(0, 0, 0, 0)), $lt: new Date(new Date().setHours(0, 0, 0, 0) + 24 * 60 * 60 * 1000) },
        status: { $in: ['accepted', 'en_route', 'in_progress', 'completed', 'closed'] },
      }),
    ]);
    if (activeCount >= (provider.maxActiveBookings ?? 5)) return { booking: null, error: 'You have reached maximum active bookings. Complete or cancel one first.' };
    if (dayCount >= (provider.maxBookingsPerDay ?? 20)) return { booking: null, error: 'Daily capacity reached.' };
    const geoCheck = validateProviderCanAccept(
    provider,
    booking,
    providerLat ?? provider.lastKnownLat,
    providerLng ?? provider.lastKnownLng,
    adminOverride
  );
  if (!geoCheck.allowed) {
    return { booking: null, error: geoCheck.reason === 'gps_required' ? 'GPS required to accept. Enable location and try again.' : geoCheck.reason === 'outside_radius' ? `You are outside the service area (${geoCheck.distanceKm} km).` : 'You are not in the coverage area for this booking.' };
  }
  booking.providerId = providerId;
  booking.status = 'accepted';
  booking.acceptedAt = new Date();
  if (providerLat != null && providerLng != null) {
    booking.providerLatLngAtAccept = { lat: providerLat, lng: providerLng };
  }
  if (deviceId) booking.deviceId = deviceId;
  const responseMins = await getConfig('sla_response_mins', 15);
  booking.slaResponseDueAt = new Date(Date.now() + responseMins * 60 * 1000);
  booking.timeline.push({ status: 'accepted', at: new Date(), by: providerId });
  booking.updatedAt = new Date();
  await booking.save();
  try {
    await createNotification({
      recipientType: 'user',
      userId: booking.userId,
      type: 'booking_accepted',
      title: 'Booking accepted',
      body: 'A provider has accepted your booking.',
      data: { bookingId: booking._id },
    });
    await emitBookingUpdate(await Booking.findById(bookingId).populate('userId providerId'));
  } catch (e) {}
    return { booking: await Booking.findById(bookingId).populate('userId providerId') };
  });
}

async function providerReject(bookingId, providerId, reason) {
  const booking = await Booking.findById(bookingId);
  if (!booking) return null;
  if (['accepted', 'en_route', 'in_progress', 'completed', 'closed', 'cancelled', 'expired'].includes(booking.status)) {
    return { booking, error: 'Cannot reject' };
  }
  booking.rejectionReason = typeof reason === 'string' ? reason.trim().slice(0, 500) : undefined;
  booking.timeline.push({ status: 'rejected', at: new Date(), by: providerId, note: booking.rejectionReason || 'Provider declined' });
  booking.updatedAt = new Date();
  await booking.save();
  return { booking: await Booking.findById(bookingId).populate('userId providerId') };
}

async function markArrived(bookingId, providerId, lat, lng) {
  const booking = await Booking.findById(bookingId);
  if (!booking) return { error: 'Booking not found' };
  if (booking.providerId?.toString() !== providerId.toString()) return { error: 'Not your booking' };
  if (!['accepted', 'en_route'].includes(booking.status)) return { error: 'Invalid status' };
  booking.providerLatLngAtArrival = lat != null && lng != null ? { lat, lng } : undefined;
  booking.arrivedAt = new Date();
  booking.status = 'in_progress';
  booking.timeline.push({ status: 'arrived', at: new Date(), by: providerId });
  booking.updatedAt = new Date();
  await booking.save();
  try { await emitBookingUpdate(await Booking.findById(bookingId).populate('userId providerId')); } catch (e) {}
  return { booking: await Booking.findById(bookingId).populate('userId providerId') };
}

async function updateBookingStatus(bookingId, status, byUserId, note, options = {}) {
  const { providerLat, providerLng, adminOverride } = options;
  const booking = await Booking.findById(bookingId);
  if (!booking) return null;
  const allowed = ['en_route', 'in_progress', 'completed', 'cancelled'];
  if (!allowed.includes(status)) return null;
  if (status === 'completed') {
    if (!options.adminOverride && !booking.completeOtpVerifiedAt) {
      if (booking.providerId) {
        try {
          await addRiskFactor(booking.providerId, 'complete_without_otp_attempt', 'Attempted to complete service without customer OTP verification');
        } catch (e) {}
      }
      return { error: 'Customer OTP must be verified before completing. Generate complete OTP and ask customer to verify.' };
    }
    const provider = await Provider.findById(booking.providerId).lean();
    if (provider) {
      const geoCheck = validateProviderCanComplete(
        provider,
        booking,
        providerLat ?? provider.lastKnownLat ?? booking.providerLatLngAtComplete?.lat,
        providerLng ?? provider.lastKnownLng ?? booking.providerLatLngAtComplete?.lng,
        adminOverride
      );
      if (!geoCheck.allowed) {
        return { error: geoCheck.reason === 'gps_required_to_complete' ? 'GPS required to mark completed. Enable location.' : 'You must be at the service location to mark completed. Admin can override.' };
      }
      if (providerLat != null && providerLng != null) {
        booking.providerLatLngAtComplete = { lat: providerLat, lng: providerLng };
      }
      if (adminOverride) {
        booking.geoOverrideAtComplete = true;
        try {
          await addRiskFactor(booking.providerId, 'geo_override_used', 'Admin geo override at complete');
          await recalcAndMaybeSuspend(booking.providerId);
        } catch (e) {}
      }
    }
  }
  booking.status = status;
  booking.timeline.push({ status, at: new Date(), by: byUserId, note });
  booking.updatedAt = new Date();
  if (status === 'completed') {
    booking.completedAt = new Date();
    const amt = (booking.amount || 0) - (booking.commission || 0);
    if (booking.providerId && amt > 0) {
      await Wallet.findOneAndUpdate(
        { providerId: booking.providerId },
        { $inc: { balance: amt }, updatedAt: new Date() },
        { upsert: true }
      );
    }
    await Provider.findByIdAndUpdate(booking.providerId, { $inc: { totalBookings: 1 } });
  }
  if (status === 'cancelled') {
    booking.cancelledAt = new Date();
    if (note) booking.cancellationReason = String(note).trim().slice(0, 500);
    if (booking.providerId) {
      try {
        await addRiskFactor(booking.providerId, 'provider_cancel', 'Provider cancelled booking');
        await recalcAndMaybeSuspend(booking.providerId);
      } catch (e) {}
    }
    if (booking.userId && booking.userId.toString() === byUserId.toString()) {
      try { await addUserRiskFactor(byUserId, 'user_cancel', 'User cancelled booking'); } catch (e) {}
    }
    await booking.save();
    try { await emitBookingUpdate(await Booking.findById(bookingId).populate('userId providerId')); } catch (e) {}
    return booking;
  }
  await booking.save();
  try { await emitBookingUpdate(await Booking.findById(bookingId).populate('userId providerId')); } catch (e) {}
  return booking;
}

async function reassignBooking(bookingId) {
  const booking = await Booking.findById(bookingId);
  if (!booking) return null;
  if (booking.status !== 'cancelled' || !booking.providerId) return null;
  const providerId = booking.providerId;
  booking.providerId = null;
  booking.status = 'broadcasting';
  booking.timeline.push({ status: 'reassigned', at: new Date(), note: 'Provider cancelled – re-broadcasting' });
  booking.updatedAt = new Date();
  await booking.save();
  const providers = await findMatchingProviders(
    booking.serviceType,
    booking.location,
    booking.date,
    !!booking.isEmergency,
    booking.userId
  );
  for (const p of providers) {
    if (p._id.toString() === providerId.toString()) continue;
    try {
      await createNotification({
        recipientType: 'provider',
        providerId: p._id,
        type: 'booking_created',
        title: 'Re-assigned booking request',
        body: `Previous provider cancelled. ${booking.serviceType} at ${booking.location?.village || booking.location?.district} on ${new Date(booking.date).toLocaleDateString()}`,
        data: { bookingId: booking._id },
      });
    } catch (e) {}
  }
  try { await emitBookingUpdate(await Booking.findById(bookingId).populate('userId providerId')); } catch (e) {}
  return booking;
}

async function raiseDispute(bookingId, byUserId, reason, evidenceUrls = []) {
  const booking = await Booking.findById(bookingId);
  if (!booking) return { error: 'Booking not found' };
  const isUser = booking.userId?.toString() === byUserId.toString();
  const provider = await Provider.findOne({ userId: byUserId }).sort({ createdAt: -1 }).select('_id').lean();
  const isProvider = provider && booking.providerId && provider._id.toString() === booking.providerId.toString();
  if (!isUser && !isProvider) return { error: 'Not authorized to dispute this booking' };
  booking.disputed = true;
  booking.disputeReason = reason;
  booking.disputeEvidenceUrls = Array.isArray(evidenceUrls) ? evidenceUrls : [];
  booking.disputeRaisedAt = new Date();
  booking.disputeRaisedBy = byUserId;
  booking.status = 'disputed';
  booking.timeline.push({ status: 'disputed', at: new Date(), by: byUserId, note: reason });
  booking.updatedAt = new Date();
  await booking.save();
  if (booking.providerId) {
    try {
      await addRiskFactor(booking.providerId, 'dispute_raised', 'Booking disputed');
      await recalcAndMaybeSuspend(booking.providerId);
    } catch (e) {}
  }
  if (booking.userId && booking.userId.toString() === byUserId.toString()) {
    try { await addUserRiskFactor(byUserId, 'dispute_raised_by_user', 'User raised dispute'); } catch (e) {}
  }
  return { booking: await Booking.findById(bookingId).populate('userId providerId') };
}

async function createDoctorSlotBooking(userId, payload, deviceId = null) {
  const { providerId, doctorSlotId, serviceType, location, date, time, notes, providerGenderPreference, durationMinutes, addOns } = payload;
  if (serviceType !== 'doctor' || !doctorSlotId || !providerId) {
    const err = new Error('Doctor slot booking requires providerId and doctorSlotId');
    err.code = 'BOOKING_VALIDATION';
    throw err;
  }
  const { validateCreateBooking } = require('./bookingValidation');
  const validation = await validateCreateBooking(userId, payload, deviceId);
  if (!validation.allowed) {
    const err = new Error(validation.error);
    err.code = 'BOOKING_VALIDATION';
    throw err;
  }

  const slot = await DoctorSlot.findById(doctorSlotId).lean();
  if (!slot || slot.providerId.toString() !== providerId.toString()) {
    const err = new Error('Invalid or mismatched slot');
    err.code = 'BOOKING_VALIDATION';
    throw err;
  }
  const slotDate = new Date(slot.date);
  const slotDateStr = slotDate.toISOString().slice(0, 10);
  const result = await withSlotLock(providerId, slotDateStr, slot.startTime, async () => {
    const bookedCount = await Booking.countDocuments({
      doctorSlotId,
      status: { $nin: ['cancelled', 'expired', 'rejected'] },
    });
    const maxTokens = slot.maxTokens ?? 10;
    if (bookedCount >= maxTokens) {
      return { error: 'Slot full', suggestNext: true };
    }
    const tokenNumber = bookedCount + 1;
    const durationPerPatient = slot.durationPerPatientMinutes ?? 15;
    const estimatedWaitMinutes = (tokenNumber - 1) * durationPerPatient;

    const providerDoc = await Provider.findById(providerId).select('consultationFee').lean();
    const Service = require('../models/Service');
    const serviceDoc = await Service.findOne({ slug: 'doctor', active: true }).lean();
    let amount = Number(providerDoc?.consultationFee) || Number(serviceDoc?.basePrice) || (await getConfig('base_booking_amount', 0)) || 0;
    const commissionRate = await getConfig('commission_rate', 0.1);
    const commission = Math.round(amount * commissionRate * 100) / 100;
    const addOnsList = Array.isArray(addOns) ? addOns : [];
    const addOnsTotal = addOnsList.reduce((sum, a) => sum + (Number(a.price) || 0), 0);
    amount += addOnsTotal;

    const booking = await Booking.create({
      userId,
      providerId,
      serviceType: 'doctor',
      doctorSlotId,
      tokenNumber,
      queuePosition: tokenNumber,
      estimatedWaitMinutes,
      providerGenderPreference: providerGenderPreference || 'any',
      durationMinutes: Number(durationMinutes) || durationPerPatient,
      addOns: addOnsList.map((a) => ({ addOnId: a.addOnId, name: a.name, price: Number(a.price) || 0 })),
      location,
      date: new Date(date),
      time: slot.startTime,
      notes,
      status: 'accepted',
      amount,
      commission,
      timeline: [{ status: 'accepted', at: new Date(), note: 'Doctor slot booked' }],
      acceptedAt: new Date(),
    });

    const populated = await Booking.findById(booking._id).populate('userId', 'name mobile').populate({ path: 'providerId', populate: { path: 'userId', select: 'name mobile' } });
    try {
      const { createNotification } = require('./notificationService');
      const { emitBookingUpdate } = require('./notificationService');
      await createNotification({
        recipientType: 'provider',
        providerId,
        type: 'booking_created',
        title: 'New appointment',
        body: `Token #${tokenNumber} – ${new Date(date).toLocaleDateString()} ${slot.startTime}`,
        data: { bookingId: booking._id },
      });
      await createNotification({
        recipientType: 'user',
        userId,
        type: 'booking_accepted',
        title: 'Booking confirmed',
        body: `Token #${tokenNumber}. Est. wait ~${estimatedWaitMinutes} min`,
        data: { bookingId: booking._id },
      });
      await emitBookingUpdate(populated);
    } catch (e) {}
    return { booking: populated };
  });

  if (result && result.error === 'Slot full') {
    const err = new Error('Slot full. Please choose another slot.');
    err.code = 'SLOT_FULL';
    err.suggestNext = true;
    throw err;
  }
  if (result && result.error) {
    const err = new Error(result.error);
    err.code = 'BOOKING_VALIDATION';
    throw err;
  }
  return result.booking;
}

module.exports = {
  findMatchingProviders,
  createBookingWithMatching,
  createDoctorSlotBooking,
  providerAccept,
  providerReject,
  markArrived,
  updateBookingStatus,
  reassignBooking,
  raiseDispute,
  getConfig,
};
