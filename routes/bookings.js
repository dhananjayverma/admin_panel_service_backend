const express = require('express');
const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const Provider = require('../models/Provider');
const IncidentReport = require('../models/IncidentReport');
const { protect } = require('../middleware/auth');
const { bookingCreateLimiter } = require('../middleware/rateLimit');
const {
  createBookingWithMatching,
  createDoctorSlotBooking,
  providerAccept,
  providerReject,
  markArrived,
  updateBookingStatus,
  reassignBooking,
  raiseDispute,
} = require('../services/bookingEngine');
const { generateStartOtp, verifyStartOtp, generateCompleteOtp, verifyCompleteOtp } = require('../services/otpService');

const router = express.Router();

router.post('/', bookingCreateLimiter, protect, async (req, res) => {
  try {
    const { providerId, doctorSlotId, serviceType, location, date, time, notes, isEmergency, requiresAmbulance, criticalPatientNotes, destination, providerGenderPreference, durationMinutes, addOns, bookForMemberId, preferredProviderId, reportUrls, photoUrls } = req.body;
    if (!serviceType || !location || !date) {
      return res.status(400).json({ message: 'Service type, location and date required' });
    }
    if (serviceType === 'ambulance' && (!destination || (!destination.address && !destination.name))) {
      return res.status(400).json({ message: 'Hospital destination required for ambulance booking' });
    }
    if (serviceType === 'doctor' && doctorSlotId && providerId) {
      const booking = await createDoctorSlotBooking(req.user._id, {
        providerId,
        doctorSlotId,
        serviceType: 'doctor',
        location,
        date,
        time,
        notes,
        providerGenderPreference: providerGenderPreference || 'any',
        durationMinutes,
        addOns: Array.isArray(addOns) ? addOns : undefined,
      }, req.deviceId);
      return res.status(201).json(booking);
    }
    if (!time) return res.status(400).json({ message: 'Time required for this booking' });
    const booking = await createBookingWithMatching(req.user._id, {
      serviceType,
      providerId: providerId || undefined,
      preferredProviderId: preferredProviderId || undefined,
      bookForMemberId: bookForMemberId || undefined,
      location,
      date,
      time,
      notes,
      reportUrls: Array.isArray(reportUrls) ? reportUrls : undefined,
      photoUrls: Array.isArray(photoUrls) ? photoUrls : undefined,
      isEmergency,
      requiresAmbulance,
      criticalPatientNotes,
      destination: serviceType === 'ambulance' ? destination : undefined,
      providerGenderPreference: providerGenderPreference || 'any',
      durationMinutes,
      addOns: Array.isArray(addOns) ? addOns : undefined,
    }, req.deviceId);
    const populated = await Booking.findById(booking._id).populate('providerId userId');
    res.status(201).json(populated);
  } catch (error) {
    if (error.code === 'BOOKING_VALIDATION') return res.status(400).json({ message: error.message });
    if (error.code === 'SLOT_FULL') return res.status(400).json({ message: error.message, suggestNext: error.suggestNext !== false });
    if (error.code === 'PROVIDER_OFFLINE') return res.status(400).json({ message: error.message });
    res.status(500).json({ message: error.message });
  }
});

router.get('/estimate', protect, async (req, res) => {
  try {
    const { lat, lng, serviceType, isEmergency } = req.query;
    const SystemConfig = require('../models/SystemConfig');
    const Provider = require('../models/Provider');
    const { haversineDistanceKm } = require('../services/geoService');
    const isAmbulance = serviceType === 'ambulance';
    const baseKey = isAmbulance ? 'ambulance_booking_amount' : 'base_booking_amount';
    const fallbackBase = (await SystemConfig.findOne({ key: 'base_booking_amount' }).lean())?.value ?? 0;
    const baseAmount = isAmbulance
      ? ((await SystemConfig.findOne({ key: 'ambulance_booking_amount' }).lean())?.value ?? fallbackBase)
      : fallbackBase;
    const emergencySurcharge = (await SystemConfig.findOne({ key: 'emergency_surcharge' }).lean())?.value ?? 0;
    const perKm = (await SystemConfig.findOne({ key: 'per_km_price' }).lean())?.value ?? 0;
    let amount = Number(baseAmount) || 0;
    if (isEmergency === 'true' || isAmbulance) amount += Number(emergencySurcharge) || 0;
    let distanceKm = null;
    let etaMins = null;
    if (!isAmbulance && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
      const providers = await Provider.find({
        verified: true,
        suspended: { $ne: true },
        serviceType: serviceType || 'doctor',
        online: true,
        lastKnownLat: { $exists: true, $ne: null },
        lastKnownLng: { $exists: true, $ne: null },
      }).limit(5).lean();
      let minDist = 999;
      for (const p of providers) {
        const d = haversineDistanceKm(p.lastKnownLat, p.lastKnownLng, Number(lat), Number(lng));
        if (d < minDist) minDist = d;
      }
      if (minDist < 999) {
        distanceKm = Math.round(minDist * 10) / 10;
        amount += (Number(perKm) || 0) * minDist;
        etaMins = Math.ceil((minDist / 30) * 60);
      }
    }
    amount = Math.round(amount * 100) / 100;
    res.json({ amount, distanceKm, etaMins });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.get('/my', protect, async (req, res) => {
  try {
    const bookings = await Booking.find({ userId: req.user._id })
      .populate({ path: 'providerId', populate: { path: 'userId', select: 'name mobile' } })
      .sort({ createdAt: -1 });
    res.json(bookings);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

/** POST /bookings/rebook/:bookingId - Rebook same provider (new booking with same provider/service) */
router.post('/rebook/:bookingId', protect, async (req, res) => {
  try {
    const old = await Booking.findById(req.params.bookingId).populate('providerId').lean();
    if (!old) return res.status(404).json({ message: 'Booking not found' });
    if (old.userId.toString() !== req.user._id.toString()) return res.status(403).json({ message: 'Not your booking' });
    const { date, time, location, notes } = req.body;
    const payload = {
      serviceType: old.serviceType,
      providerId: old.providerId?._id || old.providerId,
      location: location || old.location,
      date: date || old.date,
      time: time || old.time,
      notes: notes || old.notes,
    };
    const booking = await createBookingWithMatching(req.user._id, payload, req.deviceId);
    const populated = await Booking.findById(booking._id).populate('providerId userId');
    res.status(201).json(populated);
  } catch (error) {
    if (error.code === 'BOOKING_VALIDATION') return res.status(400).json({ message: error.message });
    res.status(500).json({ message: error.message });
  }
});

/** GET /bookings/:id/queue - Token number, queue position, estimated wait (for doctor slot bookings). */
router.get('/:id/queue', protect, async (req, res) => {
  try {
    const booking = await Booking.findOne({ _id: req.params.id, userId: req.user._id }).lean();
    if (!booking) return res.status(404).json({ message: 'Booking not found' });
    if (!booking.doctorSlotId) return res.status(400).json({ message: 'Not a queue booking' });
    res.json({
      tokenNumber: booking.tokenNumber,
      queuePosition: booking.queuePosition,
      estimatedWaitMinutes: booking.estimatedWaitMinutes,
      status: booking.status,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// User reports a real-world issue for a booking (no_show, delay, safety_concern, etc.)
router.post('/:id/report-issue', protect, async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ message: 'Invalid booking id' });
    const { type, description } = req.body;
    const allowed = ['no_show', 'delay', 'safety_concern', 'safety', 'unsafe_location', 'other'];
    if (!type || !allowed.includes(type)) {
      return res.status(400).json({ message: 'Type required: one of ' + allowed.join(', ') });
    }
    const booking = await Booking.findById(id);
    if (!booking) return res.status(404).json({ message: 'Booking not found' });
    if (booking.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Not your booking' });
    }
    const incident = await IncidentReport.create({
      bookingId: booking._id,
      userId: req.user._id,
      reportedBy: 'user',
      type,
      description: description || '',
      location: booking.location?.lat != null ? { lat: booking.location.lat, lng: booking.location.lng } : undefined,
      status: 'open',
    });
    res.status(201).json(incident);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.get('/provider', protect, async (req, res) => {
  try {
    const provider = await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 });
    if (!provider) return res.json([]);
    const bookings = await Booking.find({ providerId: provider._id })
      .populate('userId', 'name mobile location')
      .sort({ createdAt: -1 });
    res.json(bookings);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.get('/provider/pending', protect, async (req, res) => {
  try {
    const provider = await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 });
    if (!provider) return res.json([]);
    const bookings = await Booking.find({
      providerId: null,
      status: { $in: ['requested', 'broadcasting'] },
      serviceType: provider.serviceType,
    })
      .populate('userId', 'name mobile location')
      .sort({ createdAt: -1 })
      .limit(20);
    res.json(bookings);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.patch('/:id/status', protect, async (req, res) => {
  try {
    const { status } = req.body;
    const provider = await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 });
    if (!provider) return res.status(404).json({ message: 'Provider not found' });

    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    if (['accepted', 'rejected', 'matched'].includes(status)) {
      if (status === 'accepted') {
        const { lat, lng, deviceId } = req.body;
        const result = await providerAccept(req.params.id, provider._id, {
          providerLat: lat,
          providerLng: lng,
          deviceId: deviceId || req.deviceId,
        });
        if (result?.error) return res.status(400).json({ message: result.error });
        return res.json(result.booking);
      }
      if (status === 'rejected') {
        await providerReject(req.params.id, provider._id, req.body.reason);
        return res.json(await Booking.findById(req.params.id).populate({ path: 'userId', select: 'name mobile' }).populate({ path: 'providerId', populate: { path: 'userId', select: 'name mobile' } }));
      }
    }

    if (['en_route', 'in_progress', 'completed', 'cancelled'].includes(status)) {
      if (booking.providerId?.toString() !== provider._id.toString()) {
        return res.status(403).json({ message: 'Not your booking' });
      }
      const { lat, lng } = req.body;
      const cancelReason = (req.body.cancellationReason || req.body.reason || req.body.note || '').toLowerCase();
      const updated = await updateBookingStatus(req.params.id, status, req.user._id, (req.body.cancellationReason || req.body.reason || req.body.note) || '', {
        providerLat: lat,
        providerLng: lng,
      });
      if (updated && updated.error) return res.status(400).json({ message: updated.error });
      if (!updated) return res.status(400).json({ message: 'Invalid status' });
      const isNoShow = status === 'cancelled' && (cancelReason.includes('no_show') || cancelReason.includes('no show') || cancelReason.includes('customer not available'));
      if (status === 'cancelled' && booking.providerId?.toString() === provider._id.toString() && !isNoShow) {
        try { await reassignBooking(req.params.id); } catch (e) {}
      }
      if (status === 'completed' && (req.body.visitNotes !== undefined || req.body.prescriptionUrl !== undefined)) {
        await Booking.findByIdAndUpdate(req.params.id, {
          ...(req.body.visitNotes !== undefined && { visitNotes: req.body.visitNotes }),
          ...(req.body.prescriptionUrl !== undefined && { prescriptionUrl: req.body.prescriptionUrl }),
        });
      }
      return res.json(await Booking.findById(req.params.id).populate('userId providerId'));
    }

    return res.status(400).json({ message: 'Invalid status' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.patch('/:id/arrived', protect, async (req, res) => {
  try {
    const provider = await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 });
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    const { lat, lng } = req.body;
    const result = await markArrived(req.params.id, provider._id, lat, lng);
    if (result.error) return res.status(400).json({ message: result.error });
    return res.json(result.booking);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/:id/start-otp', protect, async (req, res) => {
  try {
    const provider = await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 });
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    const result = await generateStartOtp(req.params.id, provider._id);
    if (result.error) return res.status(400).json({ message: result.error });
    res.json({ otp: result.otp, expiresIn: result.expiresIn });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

router.post('/:id/verify-start', protect, async (req, res) => {
  try {
    const result = await verifyStartOtp(req.params.id, req.body.otp, req.user._id);
    if (result.error) return res.status(400).json({ message: result.error });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

router.post('/:id/complete-otp', protect, async (req, res) => {
  try {
    const provider = await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 });
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    const result = await generateCompleteOtp(req.params.id, provider._id);
    if (result.error) return res.status(400).json({ message: result.error });
    res.json({ otp: result.otp, expiresIn: result.expiresIn });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

router.post('/:id/verify-complete', protect, async (req, res) => {
  try {
    const result = await verifyCompleteOtp(req.params.id, req.body.otp, req.user._id);
    if (result.error) return res.status(400).json({ message: result.error });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

/** POST /bookings/:id/review - Submit rating and review (creates Review, updates Booking and provider rating) */
router.post('/:id/review', protect, async (req, res) => {
  try {
    const Review = require('../models/Review');
    const { rating, comment } = req.body;
    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Booking not found' });
    if (booking.userId?.toString() !== req.user._id.toString()) return res.status(403).json({ message: 'Not your booking' });
    if (!['completed', 'closed'].includes(booking.status)) return res.status(400).json({ message: 'Can rate only completed bookings' });
    const r = Math.min(5, Math.max(1, Math.round(Number(rating) || 0)));
    const feedback = String(comment || '').slice(0, 1000);
    await Booking.findByIdAndUpdate(req.params.id, { rating: r, feedback });
    await Review.findOneAndUpdate(
      { bookingId: booking._id },
      { userId: req.user._id, providerId: booking.providerId, rating: r, comment: feedback },
      { upsert: true, new: true }
    );
    if (booking.providerId) {
      const avg = await Booking.aggregate([
        { $match: { providerId: booking.providerId, rating: { $exists: true, $ne: null } } },
        { $group: { _id: null, avg: { $avg: '$rating' } } },
      ]);
      const newAvg = avg[0]?.avg ? Math.round(avg[0].avg * 10) / 10 : r;
      await Provider.findByIdAndUpdate(booking.providerId, { rating: newAvg });
    }
    res.json(await Booking.findById(req.params.id).populate('userId providerId'));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.patch('/:id/rate', protect, async (req, res) => {
  try {
    const { rating, feedback } = req.body;
    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Booking not found' });
    if (booking.userId?.toString() !== req.user._id.toString()) return res.status(403).json({ message: 'Not your booking' });
    if (!['completed', 'closed'].includes(booking.status)) return res.status(400).json({ message: 'Can rate only completed bookings' });
    const r = Math.min(5, Math.max(1, Math.round(Number(rating) || 0)));
    await Booking.findByIdAndUpdate(req.params.id, { rating: r, feedback: String(feedback || '').slice(0, 500) });
    if (booking.providerId) {
      const avg = await Booking.aggregate([
        { $match: { providerId: booking.providerId, rating: { $exists: true, $ne: null } } },
        { $group: { _id: null, avg: { $avg: '$rating' } } },
      ]);
      const newAvg = avg[0]?.avg ? Math.round(avg[0].avg * 10) / 10 : r;
      await Provider.findByIdAndUpdate(booking.providerId, { rating: newAvg });
    }
    res.json(await Booking.findById(req.params.id).populate('userId providerId'));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.patch('/:id/cancel', protect, async (req, res) => {
  try {
    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Booking not found' });
    if (booking.userId?.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'You can only cancel your own bookings' });
    }
    const terminalStatuses = ['completed', 'closed', 'cancelled', 'rejected', 'expired', 'refunded', 'disputed'];
    const currentStatus = (booking.status && String(booking.status).toLowerCase()) || '';
    if (terminalStatuses.includes(currentStatus)) {
      if (currentStatus === 'cancelled') {
        return res.json(await Booking.findById(req.params.id).populate('userId providerId'));
      }
      return res.status(400).json({
        message: `Booking cannot be cancelled. It is already ${currentStatus.replace(/_/g, ' ')}.`,
        status: booking.status,
      });
    }
    const reason = typeof req.body.cancellationReason === 'string' ? req.body.cancellationReason.trim().slice(0, 500) : '';
    booking.status = 'cancelled';
    booking.cancelledAt = new Date();
    booking.cancellationReason = reason || undefined;
    booking.timeline = booking.timeline || [];
    booking.timeline.push({ status: 'cancelled', at: new Date(), by: req.user._id, note: reason || 'User cancelled' });
    booking.updatedAt = new Date();
    await booking.save();
    const { addUserRiskFactor } = require('../services/riskScoreService');
    try { await addUserRiskFactor(req.user._id, 'user_cancel', 'User cancelled booking'); } catch (e) {}
    const { emitBookingUpdate } = require('../services/notificationService');
    try { await emitBookingUpdate(await Booking.findById(req.params.id).populate('userId providerId')); } catch (e) {}
    return res.json(await Booking.findById(req.params.id).populate('userId providerId'));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.patch('/:id/dispute', protect, async (req, res) => {
  try {
    const { reason, evidenceUrls } = req.body;
    if (!reason || typeof reason !== 'string') return res.status(400).json({ message: 'Reason required' });
    const result = await raiseDispute(req.params.id, req.user._id, reason.trim(), evidenceUrls);
    if (result.error) return res.status(400).json({ message: result.error });
    return res.json(result.booking);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.patch('/:id/complete', protect, async (req, res) => {
  try {
    const provider = await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 });
    const booking = await Booking.findOne({
      _id: req.params.id,
      providerId: provider?._id,
      status: { $in: ['accepted', 'en_route', 'in_progress'] },
    });
    if (!booking) return res.status(404).json({ message: 'Booking not found' });
    const { lat, lng } = req.body;
    const updated = await updateBookingStatus(req.params.id, 'completed', req.user._id, undefined, {
      providerLat: lat,
      providerLng: lng,
    });
    if (updated && updated.error) return res.status(400).json({ message: updated.error });
    const update = {};
    if (req.body.visitNotes !== undefined) update.visitNotes = req.body.visitNotes;
    if (req.body.prescriptionUrl !== undefined) update.prescriptionUrl = req.body.prescriptionUrl;
    if (req.body.treatmentPhotoUrls !== undefined) update.treatmentPhotoUrls = req.body.treatmentPhotoUrls;
    if (req.body.signatureUrl !== undefined) update.signatureUrl = req.body.signatureUrl;
    if (req.body.followUpDate !== undefined) update.followUpDate = req.body.followUpDate ? new Date(req.body.followUpDate) : null;
    if (req.body.patientRatingByProvider !== undefined) update.patientRatingByProvider = req.body.patientRatingByProvider;
    if (Object.keys(update).length) await Booking.findByIdAndUpdate(req.params.id, update);
    res.json(await Booking.findById(booking._id).populate('userId providerId'));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

module.exports = router;
