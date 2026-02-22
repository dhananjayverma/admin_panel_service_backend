const express = require('express');
const path = require('path');
const Provider = require('../models/Provider');
const User = require('../models/User');
const Booking = require('../models/Booking');
const Wallet = require('../models/Wallet');
const Payout = require('../models/Payout');
const IncidentReport = require('../models/IncidentReport');
const ProviderBlockedUser = require('../models/ProviderBlockedUser');
const { protect, providerOnly } = require('../middleware/auth');
const { PROVIDER_SERVICE_ROLES } = require('../constants/roles');
const { createNotification } = require('../services/notificationService');
const { upload } = require('../middleware/upload');
const { haversineDistanceKm, validateUserLocation } = require('../services/geoService');

const router = express.Router();

/** Resolve the canonical provider for the current user (most recent by createdAt). Same doc as admin list. */
function getProviderForUser(userId) {
  return Provider.findOne({ userId }).sort({ createdAt: -1 });
}

/** GET /providers/nearby - List providers by location (GPS), sorted by nearest.
 *  Query: lat, lng, radiusKm (1 | 3 | 5 or any 0.5–50), serviceType, availableOnly (default true = online only), availability24_7 (true = 24/7 only), userId (for blocking).
 */
router.get('/nearby', async (req, res) => {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const radiusKm = Math.min(Math.max(Number(req.query.radiusKm) || 1, 0.5), 50);
    const serviceType = req.query.serviceType || null;
    const availableOnly = req.query.availableOnly !== 'false' && req.query.availableOnly !== '0';
    const availability24_7 = req.query.availability24_7 === 'true' || req.query.availability24_7 === '1';
    const userId = req.query.userId ? req.query.userId : null;

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ message: 'lat and lng are required for nearby search' });
    }
    const locationCheck = validateUserLocation(lat, lng);
    if (!locationCheck.valid) {
      return res.status(400).json({ message: locationCheck.message || 'Invalid or out-of-area location.' });
    }

    const baseFilter = { verified: true, suspended: { $ne: true }, deletedAt: null };
    if (serviceType) baseFilter.serviceType = serviceType;
    if (availableOnly) baseFilter.online = true;
    if (availability24_7) baseFilter.emergencyAvailability = true;

    let providers = await Provider.find({
      ...baseFilter,
      $or: [
        { location: { $geoWithin: { $centerSphere: [[lng, lat], radiusKm / 6378.1] } } },
        { lastKnownLat: { $exists: true, $ne: null }, lastKnownLng: { $exists: true, $ne: null } },
      ],
    })
      .populate('userId', 'name mobile avatar')
      .select('-documents')
      .lean();

    const activeStatuses = ['accepted', 'en_route', 'in_progress'];
    const providerIds = providers.map((p) => p._id);
    const [activeCounts, dayCounts, blockedSet] = await Promise.all([
      Booking.aggregate([{ $match: { providerId: { $in: providerIds }, status: { $in: activeStatuses } } }, { $group: { _id: '$providerId', count: { $sum: 1 } } }]),
      Booking.aggregate([{ $match: { providerId: { $in: providerIds }, date: { $gte: new Date(new Date().setHours(0, 0, 0, 0)), $lt: new Date(new Date().setHours(0, 0, 0, 0) + 24 * 60 * 60 * 1000) }, status: { $in: ['accepted', 'en_route', 'in_progress', 'completed', 'closed'] } } }, { $group: { _id: '$providerId', count: { $sum: 1 } } }]),
      userId ? ProviderBlockedUser.find({ providerId: { $in: providerIds }, userId }).select('providerId').lean().then((r) => new Set(r.map((b) => b.providerId.toString()))) : Promise.resolve(new Set()),
    ]);
    const activeMap = Object.fromEntries((activeCounts || []).map((r) => [r._id.toString(), r.count]));
    const dayMap = Object.fromEntries((dayCounts || []).map((r) => [r._id.toString(), r.count]));

    providers = providers
      .filter((p) => {
        if (userId && blockedSet.has(p._id.toString())) return false;
        const maxActive = p.maxActiveBookings ?? 5;
        const maxDay = p.maxBookingsPerDay ?? 20;
        if ((activeMap[p._id] || 0) >= maxActive) return false;
        if ((dayMap[p._id] || 0) >= maxDay) return false;
        const coords = p.location?.coordinates;
        const pLat = coords && coords.length === 2 ? coords[1] : p.lastKnownLat;
        const pLng = coords && coords.length === 2 ? coords[0] : p.lastKnownLng;
        if (pLat == null || pLng == null) return false;
        const dist = haversineDistanceKm(pLat, pLng, lat, lng);
        if (dist != null && dist > radiusKm) return false;
        return true;
      })
      .map((p) => {
        const coords = p.location?.coordinates;
        const pLat = coords && coords.length === 2 ? coords[1] : p.lastKnownLat;
        const pLng = coords && coords.length === 2 ? coords[0] : p.lastKnownLng;
        const dist = pLat != null && pLng != null ? haversineDistanceKm(pLat, pLng, lat, lng) : null;
        const activeCount = activeMap[p._id] || 0;
        let availabilityStatus = 'offline';
        if (p.online) availabilityStatus = activeCount >= (p.maxActiveBookings ?? 5) ? 'busy' : 'available';
        return {
          ...p,
          distanceKm: dist != null ? Math.round(dist * 10) / 10 : null,
          availabilityStatus,
          workingHoursDisplay: p.workingHoursDisplay || (p.availability?.slots?.length ? formatSlots(p.availability) : null),
        };
      })
      .sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999));

    res.json({
      providers,
      message: providers.length === 0 ? 'No providers nearby. Try increasing search radius.' : null,
      radiusKm,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

function formatSlots(availability) {
  if (!availability?.slots?.length) return null;
  const parts = availability.slots.map((s) => `${s.start} – ${s.end}`);
  return parts.join(', ');
}

router.get('/', async (req, res) => {
  try {
    const { serviceType, state, district, tehsil, village, pincode } = req.query;
    const filter = { verified: true, deletedAt: null };
    if (serviceType) filter.serviceType = serviceType;
    if (state) filter['coverageAreas.state'] = state;
    if (district) filter['coverageAreas.district'] = district;
    if (tehsil) filter['coverageAreas.tehsil'] = tehsil;
    if (village) filter['coverageAreas.village'] = village;
    if (pincode) filter['coverageAreas.pincode'] = pincode;

    const providers = await Provider.find(filter)
      .populate('userId', 'name mobile avatar')
      .select('-documents');
    res.json(providers);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

/** GET /providers/profile - Current provider's own profile (must be before /:id so "profile" is not parsed as id). */
router.get('/profile', protect, providerOnly, async (req, res) => {
  const provider = await getProviderForUser(req.user._id);
  if (!provider) return res.status(404).json({ message: 'Provider profile not found' });
  await Provider.findByIdAndUpdate(provider._id, { lastSeenAt: new Date() });
  res.json(provider);
});

/** POST /providers/profile - Create or update profile (user may not have provider doc yet). */
router.post('/profile', protect, async (req, res) => {
  try {
    const { serviceType, qualification, experience, coverageAreas, availability, clinicAddress, consultationFee, workingHoursDisplay, introVideoUrl, languagesSpoken, emergencyAvailability } = req.body;
    let provider = await getProviderForUser(req.user._id);
    const data = { serviceType, qualification, experience, coverageAreas, availability };
    if (typeof clinicAddress === 'string') data.clinicAddress = clinicAddress.slice(0, 500);
    if (typeof consultationFee === 'number' && consultationFee >= 0) data.consultationFee = consultationFee;
    if (typeof consultationFee === 'string' && consultationFee.trim() !== '') data.consultationFee = Math.max(0, parseInt(consultationFee, 10) || 0);
    if (typeof workingHoursDisplay === 'string') data.workingHoursDisplay = workingHoursDisplay.slice(0, 200);
    if (introVideoUrl !== undefined) data.introVideoUrl = introVideoUrl ? String(introVideoUrl).slice(0, 500) : null;
    if (Array.isArray(languagesSpoken)) data.languagesSpoken = languagesSpoken.map((l) => String(l).slice(0, 50));
    if (typeof emergencyAvailability === 'boolean') data.emergencyAvailability = emergencyAvailability;
    if (provider) {
      provider = await Provider.findByIdAndUpdate(provider._id, data, { new: true });
    } else {
      const roleToSet = serviceType && PROVIDER_SERVICE_ROLES.includes(serviceType) ? serviceType : 'provider';
      await User.findByIdAndUpdate(req.user._id, { role: roleToSet });
      provider = await Provider.create({ userId: req.user._id, ...data });
    }
    res.json(provider);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

/** PATCH /providers/profile - Update profile fields (providerOnly). */
router.patch('/profile', protect, providerOnly, async (req, res) => {
  const provider = await getProviderForUser(req.user._id);
  if (!provider) return res.status(404).json({ message: 'Provider profile not found' });
  const { online, emergencyAvailability, surgeAvailability, autoAccept, blockedDates, availability, consultationFee, clinicAddress, workingHoursDisplay, introVideoUrl, languagesSpoken } = req.body;
  const update = {};
  if (typeof online === 'boolean') update.online = online;
  if (typeof emergencyAvailability === 'boolean') update.emergencyAvailability = emergencyAvailability;
  if (typeof surgeAvailability === 'boolean') update.surgeAvailability = surgeAvailability;
  if (typeof autoAccept === 'boolean') update.autoAccept = autoAccept;
  if (Array.isArray(blockedDates)) update.blockedDates = blockedDates.map((d) => new Date(d));
  if (availability !== undefined) update.availability = availability;
  if (typeof consultationFee === 'number' && consultationFee >= 0) update.consultationFee = consultationFee;
  if (typeof clinicAddress === 'string') update.clinicAddress = clinicAddress.slice(0, 500);
  if (typeof workingHoursDisplay === 'string') update.workingHoursDisplay = workingHoursDisplay.slice(0, 200);
  if (introVideoUrl !== undefined) update.introVideoUrl = introVideoUrl ? String(introVideoUrl).slice(0, 500) : null;
  if (Array.isArray(languagesSpoken)) update.languagesSpoken = languagesSpoken.map((l) => String(l).slice(0, 50));
  const updated = await Provider.findByIdAndUpdate(provider._id, update, { new: true });
  if (typeof online === 'boolean') {
    try { require('../socket/socketServer').emitBroadcast('provider_status', { providerId: provider._id, online }); } catch (e) {}
  }
  res.json(updated);
});

/** GET /providers/earnings - Must be before /:id so "earnings" is not parsed as id. */
router.get('/earnings', protect, providerOnly, async (req, res) => {
  const provider = await getProviderForUser(req.user._id);
  if (!provider) return res.status(404).json({ message: 'Provider not found' });
  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const completed = await Booking.aggregate([
    { $match: { providerId: provider._id, status: { $in: ['completed', 'closed'] } } },
    { $group: { _id: null, total: { $sum: '$amount' }, commission: { $sum: '$commission' }, count: { $sum: 1 } } },
  ]);
  const daily = await Booking.aggregate([
    { $match: { providerId: provider._id, status: { $in: ['completed', 'closed'] }, completedAt: { $gte: startOfDay } } },
    { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
  ]);
  const monthly = await Booking.aggregate([
    { $match: { providerId: provider._id, status: { $in: ['completed', 'closed'] }, completedAt: { $gte: startOfMonth } } },
    { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
  ]);
  let wallet = await Wallet.findOne({ providerId: provider._id });
  if (!wallet) wallet = { balance: 0 };
  const payouts = await Payout.find({ providerId: provider._id }).sort({ createdAt: -1 }).limit(20).lean();
  const upcomingStatuses = ['accepted', 'en_route', 'in_progress'];
  const [upcomingList, upcomingCount, responseStats] = await Promise.all([
    Booking.find({ providerId: provider._id, status: { $in: upcomingStatuses } })
      .populate('userId', 'name mobile')
      .sort({ date: 1, time: 1 })
      .limit(5)
      .lean(),
    Booking.countDocuments({ providerId: provider._id, status: { $in: upcomingStatuses } }),
    Booking.aggregate([
      { $match: { providerId: provider._id, status: { $in: ['accepted', 'rejected'] } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
  ]);
  const acceptedCount = responseStats.find((r) => r._id === 'accepted')?.count ?? 0;
  const rejectedCount = responseStats.find((r) => r._id === 'rejected')?.count ?? 0;
  const responseTotal = acceptedCount + rejectedCount;
  const responseRatePercent = responseTotal > 0 ? Math.round((acceptedCount / responseTotal) * 100) : 100;
  res.json({
    totalEarnings: completed[0]?.total ?? 0,
    totalCommission: completed[0]?.commission ?? 0,
    totalCompleted: completed[0]?.count ?? 0,
    todayEarnings: daily[0]?.total ?? 0,
    todayCount: daily[0]?.count ?? 0,
    monthEarnings: monthly[0]?.total ?? 0,
    monthCount: monthly[0]?.count ?? 0,
    walletBalance: wallet.balance ?? 0,
    payouts,
    upcomingCount,
    upcomingBookings: upcomingList,
    responseRatePercent,
  });
});

/** GET /providers/heatmap - Must be before /:id so "heatmap" is not parsed as id. */
router.get('/heatmap', protect, providerOnly, async (req, res) => {
  try {
    const provider = await getProviderForUser(req.user._id).lean();
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    const days = Math.min(90, Math.max(7, parseInt(req.query.days, 10) || 30));
    const start = new Date();
    start.setDate(start.getDate() - days);
    const zones = await Booking.aggregate([
      { $match: { createdAt: { $gte: start }, status: { $nin: ['cancelled', 'rejected'] }, serviceType: provider.serviceType, 'location.district': { $exists: true, $ne: '' } } },
      { $group: { _id: { district: '$location.district', state: '$location.state' }, count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 30 },
    ]);
    res.json({ zones, days });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

/** GET /providers/:id - Public provider profile (for listing detail: photo, name, experience, rating, services, price, verified, working hours). */
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (!require('mongoose').Types.ObjectId.isValid(id)) return res.status(400).json({ message: 'Invalid provider id' });
    const provider = await Provider.findOne({ _id: id, verified: true, deletedAt: null })
      .populate('userId', 'name mobile avatar')
      .select('-documents')
      .lean();
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    const reviewAgg = await Booking.aggregate([
      { $match: { providerId: provider._id, rating: { $exists: true, $ne: null } } },
      { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
    ]);
    const activeStatuses = ['accepted', 'en_route', 'in_progress'];
    const activeCount = await Booking.countDocuments({ providerId: id, status: { $in: activeStatuses } });
    let availabilityStatus = 'offline';
    if (provider.online) availabilityStatus = activeCount >= (provider.maxActiveBookings ?? 5) ? 'busy' : 'available';
    res.json({
      ...provider,
      averageRating: reviewAgg[0]?.avg ? Math.round(reviewAgg[0].avg * 10) / 10 : provider.rating || 0,
      reviewCount: reviewAgg[0]?.count ?? 0,
      availabilityStatus,
      workingHoursDisplay: provider.workingHoursDisplay || (provider.availability?.slots?.length ? formatSlots(provider.availability) : null),
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

/** GET /providers/:id/reviews - Paginated reviews (from completed bookings with rating/feedback). */
router.get('/:id/reviews', async (req, res) => {
  try {
    const { id } = req.params;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(20, Math.max(5, parseInt(req.query.limit, 10) || 10));
    if (!require('mongoose').Types.ObjectId.isValid(id)) return res.status(400).json({ message: 'Invalid provider id' });
    const provider = await Provider.findOne({ _id: id, verified: true, deletedAt: null }).select('_id').lean();
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    const [reviews, total] = await Promise.all([
      Booking.find({ providerId: id, status: { $in: ['completed', 'closed'] }, rating: { $exists: true, $ne: null } })
        .select('rating feedback createdAt userId')
        .populate('userId', 'name')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Booking.countDocuments({ providerId: id, status: { $in: ['completed', 'closed'] }, rating: { $exists: true, $ne: null } }),
    ]);
    res.json({ reviews, total, page, limit, totalPages: Math.ceil(total / limit) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

const DoctorSlot = require('../models/DoctorSlot');

/** POST /providers/slots - Create doctor slot (providerOnly). */
router.post('/slots', protect, providerOnly, async (req, res) => {
  try {
    const provider = await getProviderForUser(req.user._id);
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    if (provider.serviceType !== 'doctor') return res.status(400).json({ message: 'Only doctors can create slots' });
    const { date, startTime, endTime, maxTokens, durationPerPatientMinutes } = req.body;
    if (!date || !startTime || !endTime) return res.status(400).json({ message: 'date, startTime, endTime required' });
    const slot = await DoctorSlot.create({
      providerId: provider._id,
      date: new Date(date),
      startTime: String(startTime).slice(0, 8),
      endTime: String(endTime).slice(0, 8),
      maxTokens: Math.min(100, Math.max(1, parseInt(maxTokens, 10) || 10)),
      durationPerPatientMinutes: Math.min(60, Math.max(5, parseInt(durationPerPatientMinutes, 10) || 15)),
    });
    res.status(201).json(slot);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

/** GET /providers/:id/slots - Day/time-wise availability for doctor. Returns slots with available token count. */
router.get('/:id/slots', async (req, res) => {
  try {
    const { id } = req.params;
    const dateStr = req.query.date; // YYYY-MM-DD
    const from = req.query.from ? new Date(req.query.from) : new Date();
    const to = req.query.to ? new Date(req.query.to) : (() => { const d = new Date(); d.setDate(d.getDate() + 14); return d; })();
    if (!require('mongoose').Types.ObjectId.isValid(id)) return res.status(400).json({ message: 'Invalid provider id' });
    const provider = await Provider.findOne({ _id: id, verified: true, deletedAt: null, serviceType: 'doctor' }).lean();
    if (!provider) return res.status(404).json({ message: 'Provider not found' });

    let slots;
    if (dateStr) {
      const startOfDay = new Date(dateStr);
      startOfDay.setHours(0, 0, 0, 0);
      const endOfDay = new Date(startOfDay);
      endOfDay.setDate(endOfDay.getDate() + 1);
      slots = await DoctorSlot.find({ providerId: id, date: { $gte: startOfDay, $lt: endOfDay } }).sort({ startTime: 1 }).lean();
    } else {
      slots = await DoctorSlot.find({ providerId: id, date: { $gte: from, $lte: to } }).sort({ date: 1, startTime: 1 }).lean();
    }

    const slotIds = slots.map((s) => s._id);
    const bookingCounts = await Booking.aggregate([
      { $match: { doctorSlotId: { $in: slotIds }, status: { $nin: ['cancelled', 'expired', 'rejected'] } } },
      { $group: { _id: '$doctorSlotId', count: { $sum: 1 } } },
    ]);
    const countMap = Object.fromEntries(bookingCounts.map((r) => [r._id.toString(), r.count]));

    const result = slots.map((s) => {
      const booked = countMap[s._id] || 0;
      const available = Math.max(0, (s.maxTokens || 10) - booked);
      return {
        ...s,
        bookedCount: booked,
        availableTokens: available,
        isFull: available <= 0,
      };
    });

    res.json({ slots: result, provider: { workingHoursDisplay: provider.workingHoursDisplay, clinicAddress: provider.clinicAddress, consultationFee: provider.consultationFee } });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/block-patient/:userId', protect, providerOnly, async (req, res) => {
  try {
    const provider = await getProviderForUser(req.user._id);
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    const blocked = await ProviderBlockedUser.findOneAndUpdate(
      { providerId: provider._id, userId: req.params.userId },
      { $setOnInsert: { providerId: provider._id, userId: req.params.userId, reason: req.body.reason || 'Blocked by provider' } },
      { upsert: true, new: true }
    );
    res.status(201).json(blocked);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.delete('/block-patient/:userId', protect, providerOnly, async (req, res) => {
  try {
    const provider = await getProviderForUser(req.user._id);
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    await ProviderBlockedUser.findOneAndDelete({ providerId: provider._id, userId: req.params.userId });
    res.json({ message: 'Unblocked' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.get('/patient-rating/:userId', protect, providerOnly, async (req, res) => {
  try {
    const provider = await getProviderForUser(req.user._id);
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    const ratings = await Booking.find({
      providerId: provider._id,
      userId: req.params.userId,
      patientRatingByProvider: { $exists: true, $ne: null },
    })
      .select('patientRatingByProvider date')
      .sort({ date: -1 })
      .limit(20)
      .lean();
    const avg = ratings.length ? ratings.reduce((s, r) => s + (r.patientRatingByProvider || 0), 0) / ratings.length : null;
    const { getUserScore } = require('../services/riskScoreService');
    const risk = await getUserScore(req.params.userId);
    res.json({ avgRating: avg ? Math.round(avg * 10) / 10 : null, count: ratings.length, recent: ratings.slice(0, 5), userRiskScore: risk.score });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/panic', protect, providerOnly, async (req, res) => {
  try {
    const provider = await getProviderForUser(req.user._id);
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    const { bookingId, description, lat, lng } = req.body;
    const incident = await IncidentReport.create({
      bookingId: bookingId || undefined,
      providerId: provider._id,
      reportedBy: 'provider',
      type: 'panic',
      description: description || 'Panic button pressed',
      location: (Number.isFinite(lat) && Number.isFinite(lng)) ? { lat, lng } : undefined,
      status: 'open',
    });
    await Provider.findByIdAndUpdate(provider._id, { panicButtonUsedAt: new Date(), lastSeenAt: new Date() });
    try {
      await createNotification({
        recipientType: 'admin',
        type: 'panic_alert',
        title: 'Panic button – provider',
        body: `${provider.userId?.name || 'Provider'} pressed panic. ${description || ''}`.trim(),
        data: { incidentId: incident._id, providerId: provider._id, bookingId: bookingId || null },
      });
    } catch (e) {}
    res.status(201).json(incident);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/documents/upload', protect, providerOnly, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'File required' });
    const provider = await getProviderForUser(req.user._id);
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    const type = req.body.type || 'license';
    const docType = String(type).slice(0, 64);
    const base = process.env.API_BASE_URL || `http://localhost:${process.env.PORT || 5001}`;
    const url = `${base}/uploads/documents/${req.file.filename}`;
    provider.documents = provider.documents || [];
    provider.documents.push({ type: docType, url, originalName: req.file.originalname, status: 'pending' });
    await provider.save();
    res.status(201).json(provider);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/documents', protect, providerOnly, async (req, res) => {
  try {
    const provider = await getProviderForUser(req.user._id);
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    const { type, url } = req.body;
    if (!type || !url) return res.status(400).json({ message: 'Document type and url required' });
    const docType = String(type).slice(0, 64);
    const docUrl = String(url).slice(0, 2048);
    provider.documents = provider.documents || [];
    provider.documents.push({ type: docType, url: docUrl, status: 'pending' });
    await provider.save();
    res.status(201).json(provider);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.delete('/documents/:index', protect, providerOnly, async (req, res) => {
  try {
    const provider = await getProviderForUser(req.user._id);
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    const idx = parseInt(req.params.index, 10);
    if (isNaN(idx) || idx < 0 || !provider.documents || idx >= provider.documents.length) {
      return res.status(400).json({ message: 'Invalid document index' });
    }
    provider.documents.splice(idx, 1);
    await provider.save();
    res.json(provider);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.patch('/location', protect, providerOnly, async (req, res) => {
  try {
    const provider = await getProviderForUser(req.user._id);
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    const lat = Number(req.body.lat);
    const lng = Number(req.body.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      const update = {
        lastKnownLat: lat,
        lastKnownLng: lng,
        lastLocationAt: new Date(),
        lastSeenAt: new Date(),
        location: { type: 'Point', coordinates: [lng, lat] },
      };
      await Provider.findByIdAndUpdate(provider._id, update);
      const activeBookings = await Booking.find({
        providerId: provider._id,
        status: { $in: ['en_route', 'in_progress'] },
      }).select('userId');
      const { emitToUser } = require('../socket/socketServer');
      for (const b of activeBookings) {
        if (b.userId) {
          try { emitToUser(b.userId.toString(), 'provider_location', { lat, lng, providerId: provider._id }); } catch (e) {}
        }
      }
    }
    const updated = await Provider.findById(provider._id).select('lastKnownLat lastKnownLng lastLocationAt location');
    res.json(updated || {});
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.patch('/availability', protect, providerOnly, async (req, res) => {
  let provider = await getProviderForUser(req.user._id);
  const { online, emergencyAvailability, blockedDates } = req.body;

  if (!provider) {
    await User.findByIdAndUpdate(req.user._id, { role: 'provider' });
    provider = await Provider.create({
      userId: req.user._id,
      serviceType: 'doctor',
      online: typeof online === 'boolean' ? online : false,
      emergencyAvailability: typeof emergencyAvailability === 'boolean' ? emergencyAvailability : false,
      blockedDates: Array.isArray(blockedDates) ? blockedDates.map((d) => new Date(d)) : [],
      lastSeenAt: new Date(),
    });
    return res.json(provider);
  }

  const update = { lastSeenAt: new Date() };
  if (typeof online === 'boolean') update.online = online;
  if (typeof emergencyAvailability === 'boolean') update.emergencyAvailability = emergencyAvailability;
  if (Array.isArray(blockedDates)) update.blockedDates = blockedDates.map((d) => new Date(d));
  const updated = await Provider.findByIdAndUpdate(provider._id, update, { new: true });
  if (typeof online === 'boolean') {
    try { require('../socket/socketServer').emitBroadcast('provider_status', { providerId: provider._id, online }); } catch (e) {}
  }
  res.json(updated);
});

router.post('/payout-request', protect, providerOnly, async (req, res) => {
  const provider = await getProviderForUser(req.user._id);
  if (!provider) return res.status(404).json({ message: 'Provider not found' });
  const Booking = require('../models/Booking');
  const disputedCount = await Booking.countDocuments({ providerId: provider._id, disputed: true, status: 'disputed' });
  if (disputedCount > 0) {
    return res.status(400).json({ message: 'Payout frozen: you have disputed bookings. Resolve them before requesting payout.' });
  }
  let wallet = await Wallet.findOne({ providerId: provider._id });
  if (!wallet) wallet = await Wallet.create({ providerId: provider._id, ownerType: 'provider', balance: 0 });
  const { amount } = req.body;
  const amt = Math.round(Number(amount) || 0);
  if (amt <= 0 || amt > wallet.balance) {
    return res.status(400).json({ message: 'Invalid amount or insufficient balance' });
  }
  const payout = await Payout.create({ providerId: provider._id, amount: amt, status: 'pending' });
  await Wallet.findByIdAndUpdate(wallet._id, { $inc: { balance: -amt }, updatedAt: new Date() });
  res.status(201).json(payout);
});

module.exports = router;
