const express = require('express');
const User = require('../models/User');
const Provider = require('../models/Provider');
const Booking = require('../models/Booking');
const Location = require('../models/Location');
const ActivityLog = require('../models/ActivityLog');
const Complaint = require('../models/Complaint');
const IncidentReport = require('../models/IncidentReport');
const RiskScore = require('../models/RiskScore');
const DeviceBlacklist = require('../models/DeviceBlacklist');
const BlockedArea = require('../models/BlockedArea');
const DistrictLock = require('../models/DistrictLock');
const DataAccessLog = require('../models/DataAccessLog');
const ConsentRecord = require('../models/ConsentRecord');
const Payment = require('../models/Payment');
const Service = require('../models/Service');
const ServiceAddOn = require('../models/ServiceAddOn');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const MessageLog = require('../models/MessageLog');
const City = require('../models/City');
const Zone = require('../models/Zone');
const Banner = require('../models/Banner');
const FAQ = require('../models/FAQ');
const PromotionalOffer = require('../models/PromotionalOffer');
const { protect, adminOnly, requirePermission } = require('../middleware/auth');
const { getScore } = require('../services/riskScoreService');
const { logActivity } = require('../middleware/activityLog');
const { PERMISSIONS } = require('../constants/permissions');
const { emitDashboardStats } = require('../services/notificationService');
const { updateBookingStatus } = require('../services/bookingEngine');
const { sendBookingCreated } = require('../services/bookingNotificationService');

const router = express.Router();
router.use(protect);
router.use(adminOnly);

const activeBookingStatuses = ['accepted', 'pending', 'en_route', 'in_progress', 'matched', 'requested', 'broadcasting'];

// ----- Dashboard (basic stats) -----
router.get('/stats', requirePermission(PERMISSIONS.DASHBOARD_VIEW), async (req, res) => {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfWeek = new Date(now);
  startOfWeek.setDate(now.getDate() - now.getDay());
  startOfWeek.setHours(0, 0, 0, 0);
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  // Canonical provider per user (one per userId, latest by createdAt) for correct counts and ranking
  const [uniqueProviderCounts, rest] = await Promise.all([
    Provider.aggregate([
      { $sort: { userId: 1, createdAt: -1 } },
      { $group: { _id: '$userId', verified: { $first: '$verified' } } },
      { $group: { _id: null, verified: { $sum: { $cond: ['$verified', 1, 0] } }, pending: { $sum: { $cond: ['$verified', 0, 1] } } } },
    ]).then((r) => (r[0] ? { providersTotal: r[0].verified, pendingProviders: r[0].pending } : { providersTotal: 0, pendingProviders: 0 })),
    Promise.all([
      User.countDocuments({ role: 'user', blocked: { $ne: true } }),
      Booking.countDocuments(),
      Booking.countDocuments({ createdAt: { $gte: startOfToday } }),
      Booking.countDocuments({ createdAt: { $gte: startOfWeek } }),
      Booking.countDocuments({ createdAt: { $gte: startOfMonth } }),
      Booking.countDocuments({ status: { $in: activeBookingStatuses } }),
      Booking.countDocuments({ status: { $in: ['pending', 'requested', 'broadcasting', 'matched'] } }),
      Booking.countDocuments({ isEmergency: true, createdAt: { $gte: startOfToday } }),
      Booking.countDocuments({ requiresAmbulance: true, createdAt: { $gte: startOfToday } }),
      Complaint.countDocuments({ status: { $in: ['open', 'assigned', 'in_progress'] } }),
    ]),
  ]);
  const [usersTotal, bookingsTotal, bookingsToday, bookingsWeek, bookingsMonth, activeBookings, pendingBookings, emergencyToday, criticalAmbulanceToday, openComplaints] = rest;
  const { providersTotal, pendingProviders } = uniqueProviderCounts;

  const completedTotal = await Booking.countDocuments({ status: { $in: ['completed', 'closed'] } });
  const cancelledTotal = await Booking.countDocuments({ status: { $in: ['cancelled', 'rejected'] } });
  const cancellationRatio = bookingsTotal > 0 ? Math.round((cancelledTotal / bookingsTotal) * 10000) / 100 : 0;

  const revenueResult = await Booking.aggregate([
    { $match: { status: { $in: ['completed', 'closed'] } } },
    { $group: { _id: null, total: { $sum: '$amount' } } },
  ]);
  const revenueSummary = revenueResult[0]?.total ?? 0;

  const areaDemand = await Booking.aggregate([
    { $match: { createdAt: { $gte: startOfMonth }, 'location.district': { $exists: true, $ne: '' } } },
    { $group: { _id: '$location.district', count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: 10 },
  ]);

  // One row per user (canonical provider), completed count across all that user's provider docs
  const providerRanking = await Provider.aggregate([
    { $match: { verified: true } },
    { $sort: { userId: 1, createdAt: -1 } },
    { $group: { _id: '$userId', providerIds: { $push: '$_id' }, rating: { $first: '$rating' }, serviceType: { $first: '$serviceType' } } },
    {
      $lookup: {
        from: 'bookings',
        let: { ids: '$providerIds' },
        pipeline: [
          { $match: { $expr: { $in: ['$providerId', '$$ids'] }, status: { $in: ['completed', 'closed'] } } },
          { $count: 'count' },
        ],
        as: 'completed',
      },
    },
    { $addFields: { completedCount: { $let: { vars: { first: { $arrayElemAt: ['$completed', 0] } }, in: { $ifNull: ['$$first.count', 0] } } } } },
    { $sort: { completedCount: -1, rating: -1 } },
    { $limit: 10 },
    { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
    { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
    { $project: { _id: '$_id', name: '$user.name', serviceType: 1, completedCount: 1, rating: 1 } },
  ]);

  const stats = {
    users: usersTotal,
    providers: providersTotal,
    pendingProviders,
    bookings: bookingsTotal,
    bookingsToday,
    bookingsWeek,
    bookingsMonth,
    activeBookings,
    pendingBookings,
    emergencyToday,
    criticalAmbulanceToday,
    openComplaints,
    cancellationRatio,
    revenueSummary,
    areaDemand,
    providerRanking,
  };

  try { await emitDashboardStats(stats); } catch (e) {}
  res.json(stats);
});

// ----- Users -----
router.get('/admins', requirePermission(PERMISSIONS.USERS_VIEW), async (req, res) => {
  const admins = await User.find({ role: 'admin' }).select('_id name mobile').sort({ name: 1 }).lean();
  res.json(admins);
});

router.get('/users', requirePermission(PERMISSIONS.USERS_VIEW), async (req, res) => {
  const { search, village, blocked, page = 1, limit = 20 } = req.query;
  const filter = { role: 'user', deletedAt: null };
  if (blocked === 'true') filter.blocked = true;
  if (blocked === 'false') filter.$or = [{ blocked: false }, { blocked: { $exists: false } }];
  if (village) filter['location.village'] = new RegExp(village, 'i');
  if (search) {
    const mobileNorm = String(search).replace(/\D/g, '');
    if (mobileNorm.length >= 10) {
      filter.mobile = mobileNorm.slice(-10);
    } else {
      filter.$or = [
        { name: new RegExp(search, 'i') },
        { mobile: new RegExp(mobileNorm || search, 'i') },
        { 'location.village': new RegExp(search, 'i') },
      ];
    }
  }
  const skip = (Math.max(1, parseInt(page, 10)) - 1) * Math.min(50, parseInt(limit, 10) || 20);
  const [users, total] = await Promise.all([
    User.find(filter).select('-password').sort({ createdAt: -1 }).skip(skip).limit(parseInt(limit, 10) || 20).lean(),
    User.countDocuments(filter),
  ]);
  res.json({ users, total });
});

router.get('/users/export', requirePermission(PERMISSIONS.USERS_EXPORT), async (req, res) => {
  const { search, blocked } = req.query;
  const filter = { role: 'user', deletedAt: null };
  if (blocked === 'true') filter.blocked = true;
  if (blocked === 'false') filter.$or = [{ blocked: false }, { blocked: { $exists: false } }];
  if (search) {
    const mobileNorm = String(search).replace(/\D/g, '');
    if (mobileNorm.length >= 10) filter.mobile = mobileNorm.slice(-10);
    else filter.$or = [{ name: new RegExp(search, 'i') }, { mobile: new RegExp(mobileNorm || search, 'i') }, { 'location.village': new RegExp(search, 'i') }];
  }
  const users = await User.find(filter).select('name mobile email location.village location.district location.state blocked createdAt').sort({ createdAt: -1 }).limit(10000).lean();
  const header = 'Name,Mobile,Email,Village,District,State,Blocked,Created\n';
  const rows = users.map((u) => {
    const name = (u.name || '').replace(/"/g, '""');
    const village = (u.location?.village || '').replace(/"/g, '""');
    const district = (u.location?.district || '').replace(/"/g, '""');
    const state = (u.location?.state || '').replace(/"/g, '""');
    return `"${name}",${u.mobile || ''},${u.email || ''},"${village}","${district}","${state}",${u.blocked ? 'Yes' : 'No'},${u.createdAt ? new Date(u.createdAt).toISOString() : ''}`;
  }).join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename=users-export.csv');
  res.send(header + rows);
});

router.get('/users/:id/bookings', requirePermission(PERMISSIONS.USERS_VIEW), async (req, res) => {
  const bookings = await Booking.find({ userId: req.params.id })
    .populate('providerId')
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  res.json(bookings);
});

router.patch('/users/:id/block', requirePermission(PERMISSIONS.USERS_BLOCK), logActivity('BLOCK', 'user'), async (req, res) => {
  const { blocked } = req.body;
  const user = await User.findByIdAndUpdate(
    req.params.id,
    { blocked: blocked === true },
    { new: true }
  ).select('-password');
  if (!user) return res.status(404).json({ message: 'User not found' });
  res.json(user);
});

router.delete('/users/:id', requirePermission(PERMISSIONS.USERS_BLOCK), logActivity('DELETE', 'user'), async (req, res) => {
  const id = req.params.id;
  if (!id || !require('mongoose').Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: 'Invalid user ID' });
  }
  const user = await User.findById(id);
  if (!user) return res.status(404).json({ message: 'User not found' });
  if (user.role === 'admin') return res.status(403).json({ message: 'Cannot delete admin' });
  await User.findByIdAndUpdate(id, { deletedAt: new Date(), blocked: true });
  res.json({ message: 'User deleted' });
});

router.patch('/users/:id/reset', requirePermission(PERMISSIONS.USERS_EDIT), logActivity('RESET', 'user'), async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) return res.status(404).json({ message: 'User not found' });
  user.password = req.body.password || user.mobile.slice(-4);
  await user.save();
  res.json({ _id: user._id, message: 'Password reset' });
});

// ----- Providers -----
// Dedupe by userId so each user appears once (keeps most recent provider doc if duplicates exist)
router.get('/providers', requirePermission(PERMISSIONS.PROVIDERS_VIEW), async (req, res) => {
  const { verified, serviceType, page = 1, limit = 20, deleted } = req.query;
  const filter = { deletedAt: null };
  if (deleted === 'true') filter.deletedAt = { $ne: null };
  else if (!deleted) filter.deletedAt = null;
  if (verified !== undefined) filter.verified = verified === 'true';
  if (serviceType) filter.serviceType = serviceType;
  const limitNum = Math.min(50, parseInt(limit, 10) || 20);
  const skip = (Math.max(1, parseInt(page, 10)) - 1) * limitNum;
  const pipeline = [
    { $match: filter },
    { $sort: { createdAt: -1 } },
    { $group: { _id: '$userId', doc: { $first: '$$ROOT' } } },
    { $replaceRoot: { newRoot: '$doc' } },
    {
      $facet: {
        total: [{ $count: 'count' }],
        items: [
          { $skip: skip },
          { $limit: limitNum },
          { $lookup: { from: 'users', localField: 'userId', foreignField: '_id', as: 'userIdPop', pipeline: [{ $project: { _id: 1, name: 1, mobile: 1 } }] } },
          { $set: { userId: { $arrayElemAt: ['$userIdPop', 0] } } },
          { $project: { userIdPop: 0 } },
        ],
      },
    },
  ];
  const [result] = await Provider.aggregate(pipeline);
  const providers = (result && result.items) ? result.items : [];
  const total = (result && result.total && result.total[0]) ? result.total[0].count : 0;
  res.json({ providers, total });
});

// Live operations: must be before /providers/:id so "live-locations" is not parsed as id
router.get('/providers/live-locations', requirePermission(PERMISSIONS.PROVIDERS_VIEW), async (req, res) => {
  const providers = await Provider.find({
    lastKnownLat: { $exists: true, $ne: null },
    lastKnownLng: { $exists: true, $ne: null },
    verified: true,
    deletedAt: null,
  })
    .select('userId lastKnownLat lastKnownLng lastLocationAt online emergencyAvailability serviceType')
    .populate('userId', 'name mobile')
    .lean();
  res.json(providers);
});

router.get('/providers/:id', requirePermission(PERMISSIONS.PROVIDERS_VIEW), async (req, res) => {
  const provider = await Provider.findById(req.params.id).populate('userId', 'name mobile email').lean();
  if (!provider) return res.status(404).json({ message: 'Provider not found' });
  res.json(provider);
});

router.patch('/providers/:id/verify', requirePermission(PERMISSIONS.PROVIDERS_VERIFY), logActivity('VERIFY', 'provider'), async (req, res) => {
  const { verified } = req.body;
  const provider = await Provider.findByIdAndUpdate(
    req.params.id,
    { verified: verified === true },
    { new: true }
  ).populate('userId');
  if (!provider) return res.status(404).json({ message: 'Provider not found' });
  res.json(provider);
});

router.patch('/providers/:id', requirePermission(PERMISSIONS.PROVIDERS_EDIT), logActivity('UPDATE', 'provider'), async (req, res) => {
  const { serviceType, coverageAreas, verified, coverageRadiusKm, geoOverrideByAdmin, suspended, zoneIds } = req.body;
  const update = {};
  if (serviceType !== undefined) update.serviceType = serviceType;
  if (coverageAreas !== undefined) update.coverageAreas = coverageAreas;
  if (verified !== undefined) update.verified = verified;
  if (coverageRadiusKm !== undefined) update.coverageRadiusKm = Number(coverageRadiusKm) >= 0 ? Number(coverageRadiusKm) : undefined;
  if (typeof geoOverrideByAdmin === 'boolean') update.geoOverrideByAdmin = geoOverrideByAdmin;
  if (typeof suspended === 'boolean') update.suspended = suspended;
  if (Array.isArray(zoneIds)) update.zoneIds = zoneIds;
  const provider = await Provider.findByIdAndUpdate(req.params.id, update, { new: true }).populate('userId');
  if (!provider) return res.status(404).json({ message: 'Provider not found' });
  res.json(provider);
});

router.delete('/providers/:id', requirePermission(PERMISSIONS.PROVIDERS_EDIT), logActivity('DELETE', 'provider'), async (req, res) => {
  const id = req.params.id;
  if (!id || !require('mongoose').Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: 'Invalid provider ID' });
  }
  const provider = await Provider.findByIdAndUpdate(id, { deletedAt: new Date(), suspended: true }, { new: true });
  if (!provider) return res.status(404).json({ message: 'Provider not found' });
  res.json({ message: 'Provider deleted' });
});

router.patch('/providers/:id/documents/:index/verify', requirePermission(PERMISSIONS.PROVIDERS_VERIFY), logActivity('VERIFY_DOC', 'provider'), async (req, res) => {
  const provider = await Provider.findById(req.params.id);
  if (!provider) return res.status(404).json({ message: 'Provider not found' });
  const idx = parseInt(req.params.index, 10);
  if (isNaN(idx) || idx < 0 || !provider.documents || idx >= provider.documents.length) {
    return res.status(400).json({ message: 'Invalid document index' });
  }
  provider.documents[idx].status = 'verified';
  provider.documents[idx].verifiedAt = new Date();
  provider.documents[idx].rejectedReason = undefined;
  await provider.save();
  const updated = await Provider.findById(req.params.id).populate('userId');
  res.json(updated);
});

router.patch('/providers/:id/documents/:index/reject', requirePermission(PERMISSIONS.PROVIDERS_VERIFY), logActivity('REJECT_DOC', 'provider'), async (req, res) => {
  const provider = await Provider.findById(req.params.id);
  if (!provider) return res.status(404).json({ message: 'Provider not found' });
  const idx = parseInt(req.params.index, 10);
  if (isNaN(idx) || idx < 0 || !provider.documents || idx >= provider.documents.length) {
    return res.status(400).json({ message: 'Invalid document index' });
  }
  provider.documents[idx].status = 'rejected';
  provider.documents[idx].rejectedReason = req.body.reason || 'Document not genuine';
  await provider.save();
  const updated = await Provider.findById(req.params.id).populate('userId');
  res.json(updated);
});

router.get('/providers/:id/bookings', requirePermission(PERMISSIONS.PROVIDERS_VIEW), async (req, res) => {
  const bookings = await Booking.find({ providerId: req.params.id })
    .populate('userId', 'name mobile')
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  res.json(bookings);
});

// ----- Bookings -----
router.get('/bookings', requirePermission(PERMISSIONS.BOOKINGS_VIEW), async (req, res) => {
  const { status, serviceType, district, critical, ambulance, page = 1, limit = 20 } = req.query;
  const filter = {};
  if (status) filter.status = status;
  if (serviceType) filter.serviceType = serviceType;
  if (district) filter['location.district'] = new RegExp(district, 'i');
  if (critical === 'true') filter.$or = [{ isEmergency: true }, { requiresAmbulance: true }];
  if (ambulance === 'true') filter.requiresAmbulance = true;
  const skip = (Math.max(1, parseInt(page, 10)) - 1) * Math.min(50, parseInt(limit, 10) || 20);
  const [bookings, total] = await Promise.all([
    Booking.find(filter)
      .populate('userId', 'name mobile')
      .populate('providerId')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit, 10) || 20)
      .lean(),
    Booking.countDocuments(filter),
  ]);
  res.json({ bookings, total });
});

router.get('/bookings/:id', requirePermission(PERMISSIONS.BOOKINGS_VIEW), async (req, res) => {
  const booking = await Booking.findById(req.params.id)
    .populate('userId', 'name mobile location')
    .populate('providerId')
    .lean();
  if (!booking) return res.status(404).json({ message: 'Booking not found' });
  res.json(booking);
});

router.get('/bookings/:id/notification-logs', requirePermission(PERMISSIONS.NOTIFICATIONS_VIEW), async (req, res) => {
  const logs = await MessageLog.find({ bookingId: req.params.id }).sort({ createdAt: -1 }).lean();
  res.json({ logs });
});

router.patch('/bookings/:id/assign', requirePermission(PERMISSIONS.BOOKINGS_ASSIGN), logActivity('ASSIGN', 'booking'), async (req, res) => {
  const { providerId } = req.body;
  const booking = await Booking.findByIdAndUpdate(
    req.params.id,
    { providerId: providerId || null, status: providerId ? 'matched' : 'pending' },
    { new: true }
  ).populate('userId').populate({ path: 'providerId', populate: { path: 'userId', select: 'name mobile email' } });
  if (!booking) return res.status(404).json({ message: 'Booking not found' });
  if (providerId) {
    try { await sendBookingCreated(booking); } catch (e) {}
  }
  res.json(booking);
});

router.patch('/bookings/:id/status', requirePermission(PERMISSIONS.BOOKINGS_EDIT), logActivity('STATUS', 'booking'), async (req, res) => {
  const { status, geoOverride } = req.body;
  const allowed = ['pending', 'accepted', 'rejected', 'completed', 'cancelled', 'requested', 'broadcasting', 'matched', 'en_route', 'in_progress', 'expired', 'disputed', 'refunded', 'closed'];
  if (!allowed.includes(status)) return res.status(400).json({ message: 'Invalid status' });
  if (status === 'completed' && geoOverride === true) {
    const updated = await updateBookingStatus(req.params.id, 'completed', req.user._id, 'Admin geo override', { adminOverride: true });
    if (updated && updated.error) return res.status(400).json({ message: updated.error });
    const booking = await Booking.findById(req.params.id).populate('userId providerId');
    return res.json(booking);
  }
  const booking = await Booking.findByIdAndUpdate(req.params.id, { status, updatedAt: new Date() }, { new: true })
    .populate('userId providerId');
  if (!booking) return res.status(404).json({ message: 'Booking not found' });
  try {
    const { emitBookingUpdate } = require('../services/notificationService');
    await emitBookingUpdate(booking);
  } catch (e) {}
  res.json(booking);
});

router.patch('/bookings/:id/complete-override', requirePermission(PERMISSIONS.BOOKINGS_EDIT), logActivity('STATUS', 'booking'), async (req, res) => {
  const updated = await updateBookingStatus(req.params.id, 'completed', req.user._id, 'Admin geo override', { adminOverride: true });
  if (updated && updated.error) return res.status(400).json({ message: updated.error });
  const booking = await Booking.findById(req.params.id).populate('userId providerId');
  res.json(booking);
});

router.patch('/bookings/:id/ambulance-dispatched', requirePermission(PERMISSIONS.BOOKINGS_EDIT), logActivity('AMBULANCE_DISPATCHED', 'booking'), async (req, res) => {
  const booking = await Booking.findByIdAndUpdate(
    req.params.id,
    { ambulanceDispatchedAt: new Date(), ambulanceDispatchedBy: req.user._id },
    { new: true }
  ).populate('userId providerId');
  if (!booking) return res.status(404).json({ message: 'Booking not found' });
  res.json(booking);
});

// ----- Locations -----
router.get('/locations', requirePermission(PERMISSIONS.LOCATIONS_VIEW), async (req, res) => {
  const { state, district, isActive, page = 1, limit = 50 } = req.query;
  const filter = {};
  if (state) filter.state = new RegExp(state, 'i');
  if (district) filter.district = new RegExp(district, 'i');
  if (isActive !== undefined) filter.isActive = isActive === 'true';
  const skip = (Math.max(1, parseInt(page, 10)) - 1) * Math.min(100, parseInt(limit, 10) || 50);
  const [locations, total] = await Promise.all([
    Location.find(filter).sort({ state: 1, district: 1, tehsil: 1 }).skip(skip).limit(parseInt(limit, 10) || 50).lean(),
    Location.countDocuments(filter),
  ]);
  res.json({ locations, total });
});

router.patch('/locations/:id', requirePermission(PERMISSIONS.LOCATIONS_EDIT), logActivity('UPDATE', 'location'), async (req, res) => {
  const { isActive } = req.body;
  const location = await Location.findByIdAndUpdate(
    req.params.id,
    { ...(isActive !== undefined && { isActive: isActive === true }) },
    { new: true }
  );
  if (!location) return res.status(404).json({ message: 'Location not found' });
  res.json(location);
});

router.post('/locations', requirePermission(PERMISSIONS.LOCATIONS_EDIT), logActivity('CREATE', 'location'), async (req, res) => {
  const loc = await Location.create(req.body);
  res.status(201).json(loc);
});

// ----- Services (add/edit services, pricing) -----
router.get('/services', requirePermission(PERMISSIONS.SERVICES_VIEW), async (req, res) => {
  const list = await Service.find().sort({ sortOrder: 1, name: 1 }).lean();
  res.json(list);
});

router.post('/services', requirePermission(PERMISSIONS.SERVICES_EDIT), logActivity('CREATE', 'service'), async (req, res) => {
  const { slug, name, description, category, pricingType, basePrice, perKmPrice, emergencySurcharge, durationMinutes, defaultDurations, active, sortOrder } = req.body;
  if (!slug || !name) return res.status(400).json({ message: 'slug and name required' });
  const existing = await Service.findOne({ slug: String(slug).trim() });
  if (existing) return res.status(400).json({ message: 'Service slug already exists' });
  const service = await Service.create({
    slug: String(slug).trim(),
    name,
    description,
    category: category || 'healthcare',
    pricingType: pricingType || 'dynamic',
    basePrice: Number(basePrice) || 0,
    perKmPrice: Number(perKmPrice) || 0,
    emergencySurcharge: Number(emergencySurcharge) || 0,
    durationMinutes: Number(durationMinutes) || 60,
    defaultDurations: Array.isArray(defaultDurations) ? defaultDurations : [30, 60, 90],
    active: active !== false,
    sortOrder: Number(sortOrder) || 0,
  });
  res.status(201).json(service);
});

router.patch('/services/:id', requirePermission(PERMISSIONS.SERVICES_EDIT), logActivity('UPDATE', 'service'), async (req, res) => {
  const { name, description, category, pricingType, basePrice, perKmPrice, emergencySurcharge, surgeMultiplier, durationMinutes, defaultDurations, active, sortOrder } = req.body;
  const update = {};
  if (name !== undefined) update.name = name;
  if (description !== undefined) update.description = description;
  if (category !== undefined) update.category = category;
  if (pricingType !== undefined) update.pricingType = pricingType;
  if (basePrice !== undefined) update.basePrice = Number(basePrice);
  if (perKmPrice !== undefined) update.perKmPrice = Number(perKmPrice);
  if (emergencySurcharge !== undefined) update.emergencySurcharge = Number(emergencySurcharge);
  if (surgeMultiplier !== undefined) update.surgeMultiplier = Number(surgeMultiplier);
  if (durationMinutes !== undefined) update.durationMinutes = Number(durationMinutes);
  if (defaultDurations !== undefined) update.defaultDurations = Array.isArray(defaultDurations) ? defaultDurations : undefined;
  if (active !== undefined) update.active = active;
  if (sortOrder !== undefined) update.sortOrder = Number(sortOrder);
  update.updatedAt = new Date();
  const service = await Service.findByIdAndUpdate(req.params.id, update, { new: true });
  if (!service) return res.status(404).json({ message: 'Service not found' });
  res.json(service);
});

router.get('/services/:id/addons', requirePermission(PERMISSIONS.SERVICES_VIEW), async (req, res) => {
  const list = await ServiceAddOn.find({ serviceId: req.params.id }).sort({ sortOrder: 1 }).lean();
  res.json(list);
});

router.post('/services/:id/addons', requirePermission(PERMISSIONS.SERVICES_EDIT), logActivity('CREATE', 'service_addon'), async (req, res) => {
  const { name, description, price, durationMinutes, active, sortOrder } = req.body;
  if (!name) return res.status(400).json({ message: 'name required' });
  const addon = await ServiceAddOn.create({
    serviceId: req.params.id,
    name,
    description,
    price: Number(price) || 0,
    durationMinutes: Number(durationMinutes) || 0,
    active: active !== false,
    sortOrder: Number(sortOrder) || 0,
  });
  res.status(201).json(addon);
});

router.patch('/services/:serviceId/addons/:addonId', requirePermission(PERMISSIONS.SERVICES_EDIT), logActivity('UPDATE', 'service_addon'), async (req, res) => {
  const { name, description, price, durationMinutes, active, sortOrder } = req.body;
  const update = {};
  if (name !== undefined) update.name = name;
  if (description !== undefined) update.description = description;
  if (price !== undefined) update.price = Number(price);
  if (durationMinutes !== undefined) update.durationMinutes = Number(durationMinutes);
  if (active !== undefined) update.active = active;
  if (sortOrder !== undefined) update.sortOrder = Number(sortOrder);
  update.updatedAt = new Date();
  const addon = await ServiceAddOn.findOneAndUpdate(
    { _id: req.params.addonId, serviceId: req.params.serviceId },
    update,
    { new: true }
  );
  if (!addon) return res.status(404).json({ message: 'Add-on not found' });
  res.json(addon);
});

router.delete('/services/:serviceId/addons/:addonId', requirePermission(PERMISSIONS.SERVICES_EDIT), logActivity('DELETE', 'service_addon'), async (req, res) => {
  const r = await ServiceAddOn.deleteOne({ _id: req.params.addonId, serviceId: req.params.serviceId });
  if (r.deletedCount === 0) return res.status(404).json({ message: 'Add-on not found' });
  res.json({ deleted: true });
});

// ----- Incidents (panic, safety) -----
router.get('/incidents', requirePermission(PERMISSIONS.SUPPORT_VIEW), async (req, res) => {
  const { status, type, page = 1, limit = 30 } = req.query;
  const filter = {};
  if (status) filter.status = status;
  if (type) filter.type = type;
  const skip = (Math.max(1, parseInt(page, 10)) - 1) * Math.min(100, parseInt(limit, 10) || 30);
  const [incidents, total] = await Promise.all([
    IncidentReport.find(filter)
      .populate('bookingId', 'date time location serviceType')
      .populate('userId', 'name mobile')
      .populate({ path: 'providerId', populate: { path: 'userId', select: 'name mobile' } })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit, 10) || 30)
      .lean(),
    IncidentReport.countDocuments(filter),
  ]);
  res.json({ incidents, total });
});

router.patch('/incidents/:id/resolve', requirePermission(PERMISSIONS.SUPPORT_EDIT), logActivity('RESOLVE', 'incident'), async (req, res) => {
  const incident = await IncidentReport.findByIdAndUpdate(
    req.params.id,
    { status: 'resolved', resolvedAt: new Date(), resolvedBy: req.user._id },
    { new: true }
  )
    .populate('providerId')
    .populate('bookingId');
  if (!incident) return res.status(404).json({ message: 'Incident not found' });
  res.json(incident);
});

// ----- Disputes (bookings) -----
router.get('/disputes', requirePermission(PERMISSIONS.BOOKINGS_VIEW), async (req, res) => {
  const { page = 1, limit = 20 } = req.query;
  const skip = (Math.max(1, parseInt(page, 10)) - 1) * Math.min(50, parseInt(limit, 10) || 20);
  const [bookings, total] = await Promise.all([
    Booking.find({ disputed: true })
      .populate('userId', 'name mobile')
      .populate('providerId')
      .populate({ path: 'providerId', populate: { path: 'userId', select: 'name mobile' } })
      .sort({ disputeRaisedAt: -1 })
      .skip(skip)
      .limit(parseInt(limit, 10) || 20)
      .lean(),
    Booking.countDocuments({ disputed: true }),
  ]);
  res.json({ bookings, total });
});

// ----- Provider risk score -----
router.get('/providers/:id/risk', requirePermission(PERMISSIONS.PROVIDERS_VIEW), async (req, res) => {
  const scoreData = await getScore(req.params.id);
  res.json(scoreData);
});

// ----- Device blacklist -----
router.get('/device-blacklist', requirePermission(PERMISSIONS.USERS_VIEW), async (req, res) => {
  const list = await DeviceBlacklist.find().sort({ blockedAt: -1 }).lean();
  res.json(list);
});
router.post('/device-blacklist', requirePermission(PERMISSIONS.USERS_BLOCK), logActivity('BLOCK', 'device'), async (req, res) => {
  const { deviceId, reason } = req.body;
  if (!deviceId) return res.status(400).json({ message: 'deviceId required' });
  const doc = await DeviceBlacklist.findOneAndUpdate(
    { deviceId: String(deviceId).slice(0, 128) },
    { $set: { reason: reason || 'Blacklisted by admin', blockedBy: req.user._id, blockedAt: new Date() } },
    { upsert: true, new: true }
  );
  res.status(201).json(doc);
});
router.delete('/device-blacklist/:deviceId', requirePermission(PERMISSIONS.USERS_EDIT), logActivity('UNBLOCK', 'device'), async (req, res) => {
  await DeviceBlacklist.findOneAndDelete({ deviceId: req.params.deviceId });
  res.json({ message: 'Removed' });
});

// ----- Blocked areas (high-fraud) -----
router.get('/blocked-areas', requirePermission(PERMISSIONS.LOCATIONS_VIEW), async (req, res) => {
  const list = await BlockedArea.find().sort({ district: 1 }).lean();
  res.json(list);
});
router.post('/blocked-areas', requirePermission(PERMISSIONS.LOCATIONS_EDIT), logActivity('CREATE', 'blocked_area'), async (req, res) => {
  const doc = await BlockedArea.create({ ...req.body, blockedBy: req.user._id });
  res.status(201).json(doc);
});
router.delete('/blocked-areas/:id', requirePermission(PERMISSIONS.LOCATIONS_EDIT), logActivity('DELETE', 'blocked_area'), async (req, res) => {
  await BlockedArea.findByIdAndDelete(req.params.id);
  res.json({ message: 'Removed' });
});

// ----- District lock -----
router.get('/district-locks', requirePermission(PERMISSIONS.LOCATIONS_VIEW), async (req, res) => {
  const list = await DistrictLock.find().sort({ district: 1 }).lean();
  res.json(list);
});
router.post('/district-locks', requirePermission(PERMISSIONS.LOCATIONS_EDIT), logActivity('CREATE', 'district_lock'), async (req, res) => {
  const doc = await DistrictLock.create({ ...req.body, lockedBy: req.user._id });
  res.status(201).json(doc);
});
router.patch('/district-locks/:id', requirePermission(PERMISSIONS.LOCATIONS_EDIT), logActivity('UPDATE', 'district_lock'), async (req, res) => {
  const doc = await DistrictLock.findByIdAndUpdate(req.params.id, req.body, { new: true });
  if (!doc) return res.status(404).json({ message: 'Not found' });
  res.json(doc);
});
router.delete('/district-locks/:id', requirePermission(PERMISSIONS.LOCATIONS_EDIT), logActivity('DELETE', 'district_lock'), async (req, res) => {
  await DistrictLock.findByIdAndDelete(req.params.id);
  res.json({ message: 'Removed' });
});

// ----- Force logout -----
router.post('/users/:id/force-logout', requirePermission(PERMISSIONS.USERS_BLOCK), logActivity('FORCE_LOGOUT', 'user'), async (req, res) => {
  const user = await User.findByIdAndUpdate(req.params.id, { tokenRevokedBefore: new Date() }, { new: true }).select('-password');
  if (!user) return res.status(404).json({ message: 'User not found' });
  res.json({ message: 'User must log in again', user });
});

// ----- Heatmap (coverage gaps: demand per area vs providers) -----
router.get('/heatmap/coverage-gaps', requirePermission(PERMISSIONS.DASHBOARD_VIEW), async (req, res) => {
  const days = Math.min(30, Math.max(7, parseInt(req.query.days, 10) || 14));
  const start = new Date();
  start.setDate(start.getDate() - days);
  const demand = await Booking.aggregate([
    { $match: { createdAt: { $gte: start }, 'location.district': { $exists: true, $ne: '' } } },
    { $group: { _id: { district: '$location.district', state: '$location.state' }, bookings: { $sum: 1 } } },
    { $sort: { bookings: -1 } },
  ]);
  const providerCount = await Provider.aggregate([
    { $match: { verified: true } },
    { $unwind: '$coverageAreas' },
    { $group: { _id: { district: '$coverageAreas.district', state: '$coverageAreas.state' }, providers: { $sum: 1 } } },
  ]);
  const providerMap = {};
  providerCount.forEach((p) => { providerMap[p._id.district + '|' + (p._id.state || '')] = p.providers; });
  const gaps = demand.map((d) => ({
    district: d._id.district,
    state: d._id.state,
    demand: d.bookings,
    providers: providerMap[d._id.district + '|' + (d._id.state || '')] || 0,
    gap: d.bookings - (providerMap[d._id.district + '|' + (d._id.state || '')] || 0) * 10,
  }));
  res.json({ gaps, days });
});

// ----- Peak analytics -----
router.get('/analytics/peak-hours', requirePermission(PERMISSIONS.REPORTS_VIEW), async (req, res) => {
  const days = Math.min(90, Math.max(7, parseInt(req.query.days, 10) || 30));
  const start = new Date();
  start.setDate(start.getDate() - days);
  const byHour = await Booking.aggregate([
    { $match: { createdAt: { $gte: start }, time: { $exists: true, $ne: '' } } },
    { $addFields: { hour: { $convert: { input: { $arrayElemAt: [{ $split: ['$time', ':'] }, 0] }, to: 'int', onError: 0 } } } },
    { $group: { _id: '$hour', count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]);
  res.json({ byHour, days });
});

// ----- Revenue breakdown (city-wise, provider-wise) -----
router.get('/analytics/revenue-breakdown', requirePermission(PERMISSIONS.REPORTS_VIEW), async (req, res) => {
  const days = Math.min(365, Math.max(1, parseInt(req.query.days, 10) || 30));
  const start = new Date();
  start.setDate(start.getDate() - days);
  const [byDistrict, byProvider, total] = await Promise.all([
    Booking.aggregate([
      { $match: { status: { $in: ['completed', 'closed'] }, createdAt: { $gte: start }, 'location.district': { $exists: true, $ne: '' } } },
      { $group: { _id: '$location.district', revenue: { $sum: '$amount' }, count: { $sum: 1 } } },
      { $sort: { revenue: -1 } },
    ]),
    Booking.aggregate([
      { $match: { status: { $in: ['completed', 'closed'] }, createdAt: { $gte: start }, providerId: { $exists: true, $ne: null } } },
      { $group: { _id: '$providerId', revenue: { $sum: '$amount' }, count: { $sum: 1 } } },
      { $sort: { revenue: -1 } },
      { $limit: 50 },
      { $lookup: { from: 'providers', localField: '_id', foreignField: '_id', as: 'provider' } },
      { $unwind: { path: '$provider', preserveNullAndEmptyArrays: true } },
      { $lookup: { from: 'users', localField: 'provider.userId', foreignField: '_id', as: 'user' } },
      { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
      { $project: { _id: 1, revenue: 1, count: 1, providerName: '$user.name', serviceType: '$provider.serviceType' } },
    ]),
    Booking.aggregate([
      { $match: { status: { $in: ['completed', 'closed'] }, createdAt: { $gte: start } } },
      { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]),
  ]);
  res.json({ byDistrict, byProvider, total: total[0] || { total: 0, count: 0 }, days });
});

// ----- Emergency bookings (monitoring) -----
router.get('/emergency-bookings', requirePermission(PERMISSIONS.BOOKINGS_VIEW), async (req, res) => {
  const { status, limit = 50 } = req.query;
  const filter = { isEmergency: true };
  if (status) filter.status = status;
  const list = await Booking.find(filter)
    .populate('userId', 'name mobile')
    .populate({ path: 'providerId', populate: { path: 'userId', select: 'name mobile' } })
    .sort({ createdAt: -1 })
    .limit(Math.min(100, parseInt(limit, 10) || 50))
    .lean();
  res.json({ bookings: list });
});

// ----- Subscription plans (admin) -----
router.get('/subscription-plans', requirePermission(PERMISSIONS.SERVICES_VIEW), async (req, res) => {
  try {
    const plans = await SubscriptionPlan.find({}).sort({ createdAt: -1 }).lean();
    res.json(plans);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

router.post('/subscription-plans', requirePermission(PERMISSIONS.SERVICES_EDIT), async (req, res) => {
  try {
    const { name, slug, description, type, visitsPerMonth, serviceTypes, priceMonthly, active } = req.body;
    if (!name || priceMonthly == null) return res.status(400).json({ message: 'name and priceMonthly required' });
    const plan = await SubscriptionPlan.create({
      name,
      slug: slug || name.toLowerCase().replace(/\s+/g, '_'),
      description: description || '',
      type: type || 'monthly_visit',
      visitsPerMonth: visitsPerMonth ?? 4,
      serviceTypes: Array.isArray(serviceTypes) ? serviceTypes : [],
      priceMonthly: Number(priceMonthly),
      active: active !== false,
    });
    res.status(201).json(plan);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

router.patch('/subscription-plans/:id', requirePermission(PERMISSIONS.SERVICES_EDIT), async (req, res) => {
  try {
    const { name, slug, description, type, visitsPerMonth, serviceTypes, priceMonthly, active } = req.body;
    const update = {};
    if (name !== undefined) update.name = name;
    if (slug !== undefined) update.slug = slug;
    if (description !== undefined) update.description = description;
    if (type !== undefined) update.type = type;
    if (visitsPerMonth !== undefined) update.visitsPerMonth = visitsPerMonth;
    if (serviceTypes !== undefined) update.serviceTypes = Array.isArray(serviceTypes) ? serviceTypes : [];
    if (priceMonthly !== undefined) update.priceMonthly = Number(priceMonthly);
    if (active !== undefined) update.active = !!active;
    const plan = await SubscriptionPlan.findByIdAndUpdate(req.params.id, update, { new: true });
    if (!plan) return res.status(404).json({ message: 'Plan not found' });
    res.json(plan);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

// ----- Shortage alerts -----
router.get('/alerts/shortage', requirePermission(PERMISSIONS.DASHBOARD_VIEW), async (req, res) => {
  const start = new Date();
  start.setDate(start.getDate() - 7);
  const demand = await Booking.aggregate([
    { $match: { createdAt: { $gte: start }, status: { $nin: ['cancelled', 'rejected'] }, 'location.district': { $exists: true, $ne: '' } } },
    { $group: { _id: '$location.district', count: { $sum: 1 } } },
  ]);
  const providers = await Provider.aggregate([
    { $match: { verified: true } },
    { $unwind: '$coverageAreas' },
    { $group: { _id: '$coverageAreas.district', count: { $sum: 1 } } },
  ]);
  const provMap = Object.fromEntries(providers.map((p) => [p._id, p.count]));
  const shortages = demand.filter((d) => (provMap[d._id] || 0) < 2 && d.count > 5).map((d) => ({ district: d._id, demand: d.count, providers: provMap[d._id] || 0 }));
  res.json(shortages);
});

// ----- Data access logs -----
router.get('/data-access-logs', requirePermission(PERMISSIONS.AUDIT_VIEW), async (req, res) => {
  const { page = 1, limit = 50, resource, actorId } = req.query;
  const filter = {};
  if (resource) filter.resource = resource;
  if (actorId) filter.actorId = actorId;
  const skip = (Math.max(1, parseInt(page, 10)) - 1) * Math.min(100, parseInt(limit, 10) || 50);
  const [logs, total] = await Promise.all([
    DataAccessLog.find(filter).populate('actorId', 'name role').sort({ createdAt: -1 }).skip(skip).limit(parseInt(limit, 10) || 50).lean(),
    DataAccessLog.countDocuments(filter),
  ]);
  res.json({ logs, total });
});

// ----- Consent tracking -----
router.get('/consents', requirePermission(PERMISSIONS.COMPLIANCE_VIEW), async (req, res) => {
  const { page = 1, limit = 50, userId, type } = req.query;
  const filter = {};
  if (userId) filter.userId = userId;
  if (type) filter.type = type;
  const skip = (Math.max(1, parseInt(page, 10)) - 1) * Math.min(100, parseInt(limit, 10) || 50);
  const [records, total] = await Promise.all([
    ConsentRecord.find(filter).populate('userId', 'name mobile').sort({ acceptedAt: -1 }).skip(skip).limit(parseInt(limit, 10) || 50).lean(),
    ConsentRecord.countDocuments(filter),
  ]);
  res.json({ records, total });
});

// ----- Payments (Razorpay) -----
router.get('/payments', requirePermission(PERMISSIONS.PAYMENTS_VIEW), async (req, res) => {
  const { page = 1, limit = 30, status, bookingId } = req.query;
  const filter = {};
  if (status) filter.status = status;
  if (bookingId) filter.bookingId = bookingId;
  const skip = (Math.max(1, parseInt(page, 10)) - 1) * Math.min(100, parseInt(limit, 10) || 30);
  const [payments, total] = await Promise.all([
    Payment.find(filter)
      .populate('bookingId', 'status amount serviceType date')
      .populate('userId', 'name mobile')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit, 10) || 30)
      .lean(),
    Payment.countDocuments(filter),
  ]);
  res.json({ payments, total });
});

// ----- Cities & Zones (Area Management) -----
router.get('/cities', requirePermission(PERMISSIONS.LOCATIONS_VIEW), async (req, res) => {
  const list = await City.find().sort({ name: 1 }).lean();
  res.json(list);
});
router.post('/cities', requirePermission(PERMISSIONS.LOCATIONS_EDIT), logActivity('CREATE', 'city'), async (req, res) => {
  const doc = await City.create({ name: req.body.name, state: req.body.state, isActive: true });
  res.status(201).json(doc);
});
router.patch('/cities/:id', requirePermission(PERMISSIONS.LOCATIONS_EDIT), logActivity('UPDATE', 'city'), async (req, res) => {
  const doc = await City.findByIdAndUpdate(req.params.id, { ...req.body, updatedAt: new Date() }, { new: true });
  if (!doc) return res.status(404).json({ message: 'City not found' });
  res.json(doc);
});
router.get('/zones', requirePermission(PERMISSIONS.LOCATIONS_VIEW), async (req, res) => {
  const { cityId } = req.query;
  const filter = cityId ? { cityId } : {};
  const list = await Zone.find(filter).populate('cityId', 'name state').sort({ name: 1 }).lean();
  res.json(list);
});
router.post('/zones', requirePermission(PERMISSIONS.LOCATIONS_EDIT), logActivity('CREATE', 'zone'), async (req, res) => {
  const doc = await Zone.create({ name: req.body.name, cityId: req.body.cityId, state: req.body.state, district: req.body.district, isActive: true });
  res.status(201).json(doc);
});
router.patch('/zones/:id', requirePermission(PERMISSIONS.LOCATIONS_EDIT), logActivity('UPDATE', 'zone'), async (req, res) => {
  const doc = await Zone.findByIdAndUpdate(req.params.id, { ...req.body, updatedAt: new Date() }, { new: true });
  if (!doc) return res.status(404).json({ message: 'Zone not found' });
  res.json(doc);
});

// ----- Content: Banners, FAQs, Promotional Offers -----
router.get('/banners', requirePermission(PERMISSIONS.SETTINGS_VIEW), async (req, res) => {
  const list = await Banner.find().sort({ sortOrder: 1, createdAt: -1 }).lean();
  res.json(list);
});
router.post('/banners', requirePermission(PERMISSIONS.SETTINGS_EDIT), logActivity('CREATE', 'banner'), async (req, res) => {
  const doc = await Banner.create({ ...req.body, updatedAt: new Date() });
  res.status(201).json(doc);
});
router.patch('/banners/:id', requirePermission(PERMISSIONS.SETTINGS_EDIT), logActivity('UPDATE', 'banner'), async (req, res) => {
  const doc = await Banner.findByIdAndUpdate(req.params.id, { ...req.body, updatedAt: new Date() }, { new: true });
  if (!doc) return res.status(404).json({ message: 'Banner not found' });
  res.json(doc);
});
router.delete('/banners/:id', requirePermission(PERMISSIONS.SETTINGS_EDIT), logActivity('DELETE', 'banner'), async (req, res) => {
  await Banner.findByIdAndDelete(req.params.id);
  res.json({ message: 'Deleted' });
});
router.get('/faqs', requirePermission(PERMISSIONS.SETTINGS_VIEW), async (req, res) => {
  const list = await FAQ.find().sort({ sortOrder: 1, createdAt: -1 }).lean();
  res.json(list);
});
router.post('/faqs', requirePermission(PERMISSIONS.SETTINGS_EDIT), logActivity('CREATE', 'faq'), async (req, res) => {
  const doc = await FAQ.create({ question: req.body.question, answer: req.body.answer, category: req.body.category, sortOrder: req.body.sortOrder ?? 0, active: req.body.active !== false, updatedAt: new Date() });
  res.status(201).json(doc);
});
router.patch('/faqs/:id', requirePermission(PERMISSIONS.SETTINGS_EDIT), logActivity('UPDATE', 'faq'), async (req, res) => {
  const doc = await FAQ.findByIdAndUpdate(req.params.id, { ...req.body, updatedAt: new Date() }, { new: true });
  if (!doc) return res.status(404).json({ message: 'FAQ not found' });
  res.json(doc);
});
router.delete('/faqs/:id', requirePermission(PERMISSIONS.SETTINGS_EDIT), logActivity('DELETE', 'faq'), async (req, res) => {
  await FAQ.findByIdAndDelete(req.params.id);
  res.json({ message: 'Deleted' });
});
router.get('/offers', requirePermission(PERMISSIONS.SETTINGS_VIEW), async (req, res) => {
  const list = await PromotionalOffer.find().sort({ createdAt: -1 }).lean();
  res.json(list);
});
router.post('/offers', requirePermission(PERMISSIONS.SETTINGS_EDIT), logActivity('CREATE', 'promotional_offer'), async (req, res) => {
  const doc = await PromotionalOffer.create({ ...req.body, updatedAt: new Date() });
  res.status(201).json(doc);
});
router.patch('/offers/:id', requirePermission(PERMISSIONS.SETTINGS_EDIT), logActivity('UPDATE', 'promotional_offer'), async (req, res) => {
  const doc = await PromotionalOffer.findByIdAndUpdate(req.params.id, { ...req.body, updatedAt: new Date() }, { new: true });
  if (!doc) return res.status(404).json({ message: 'Offer not found' });
  res.json(doc);
});
router.delete('/offers/:id', requirePermission(PERMISSIONS.SETTINGS_EDIT), logActivity('DELETE', 'promotional_offer'), async (req, res) => {
  await PromotionalOffer.findByIdAndDelete(req.params.id);
  res.json({ message: 'Deleted' });
});

// ----- Audit -----
router.get('/audit', requirePermission(PERMISSIONS.AUDIT_VIEW), async (req, res) => {
  const { page = 1, limit = 50, adminId, resource } = req.query;
  const filter = {};
  if (adminId) filter.adminId = adminId;
  if (resource) filter.resource = resource;
  const skip = (Math.max(1, parseInt(page, 10)) - 1) * Math.min(100, parseInt(limit, 10) || 50);
  const [logs, total] = await Promise.all([
    ActivityLog.find(filter).populate('adminId', 'name mobile adminRole').sort({ createdAt: -1 }).skip(skip).limit(parseInt(limit, 10) || 50).lean(),
    ActivityLog.countDocuments(filter),
  ]);
  res.json({ logs, total });
});

// ----- Create admin (super_admin only) -----
router.post('/create-admin', requirePermission(PERMISSIONS.ADMINS_MANAGE), logActivity('CREATE', 'admin'), async (req, res) => {
  const { name, mobile, email, password, adminRole } = req.body;
  const mobileNorm = String(mobile || '').replace(/\D/g, '').slice(-10);
  if (mobileNorm.length !== 10) return res.status(400).json({ message: 'Valid 10-digit mobile required' });
  const admin = await User.create({
    name: name || 'Admin',
    mobile: mobileNorm,
    email: email || undefined,
    password: password || 'admin123',
    role: 'admin',
    adminRole: ['super_admin', 'ops_admin', 'support_admin', 'regional_admin', 'finance_admin', 'compliance_admin'].includes(adminRole) ? adminRole : 'ops_admin',
  });
  res.status(201).json({
    _id: admin._id,
    name: admin.name,
    mobile: admin.mobile,
    email: admin.email,
    adminRole: admin.adminRole,
  });
});

module.exports = router;
