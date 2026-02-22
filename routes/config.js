const express = require('express');
const SystemConfig = require('../models/SystemConfig');
const Banner = require('../models/Banner');
const FAQ = require('../models/FAQ');
const PromotionalOffer = require('../models/PromotionalOffer');
const { protect, adminOnly, requirePermission } = require('../middleware/auth');
const { PERMISSIONS } = require('../constants/permissions');

const router = express.Router();

const PUBLIC_KEYS = ['booking_timeout_mins', 'max_radius_km', 'emergency_priority_enabled', 'cancellation_policy', 'base_booking_amount', 'emergency_surcharge', 'per_km_price', 'commission_rate', 'platform_commission_percent', 'max_bookings_per_user_per_day'];

// Public config (for app – no auth or limited)
router.get('/public', async (req, res) => {
  const configs = await SystemConfig.find({ key: { $in: PUBLIC_KEYS } }).lean();
  const map = {};
  configs.forEach((c) => { map[c.key] = c.value; });
  res.json(map);
});

// Public content (active only)
router.get('/banners', async (req, res) => {
  const list = await Banner.find({ active: true }).sort({ sortOrder: 1 }).lean();
  res.json(list);
});
router.get('/faqs', async (req, res) => {
  const list = await FAQ.find({ active: true }).sort({ sortOrder: 1 }).lean();
  res.json(list);
});
router.get('/offers', async (req, res) => {
  const now = new Date();
  const list = await PromotionalOffer.find({
    active: true,
    $or: [
      { validFrom: { $exists: false }, validTo: { $exists: false } },
      { validFrom: { $lte: now }, validTo: { $gte: now } },
      { validFrom: null, validTo: null },
    ],
  }).sort({ createdAt: -1 }).lean();
  res.json(list);
});

// Admin: get all config
router.get('/', protect, adminOnly, requirePermission(PERMISSIONS.SETTINGS_VIEW), async (req, res) => {
  const list = await SystemConfig.find().sort({ key: 1 }).lean();
  res.json(list);
});

router.get('/:key', protect, adminOnly, requirePermission(PERMISSIONS.SETTINGS_VIEW), async (req, res) => {
  const c = await SystemConfig.findOne({ key: req.params.key }).lean();
  if (!c) return res.status(404).json({ message: 'Config not found' });
  res.json(c);
});

router.put('/:key', protect, adminOnly, requirePermission(PERMISSIONS.SETTINGS_EDIT), async (req, res) => {
  const { value, description } = req.body;
  const c = await SystemConfig.findOneAndUpdate(
    { key: req.params.key },
    { value: value !== undefined ? value : req.body, description, updatedBy: req.user._id, updatedAt: new Date() },
    { upsert: true, new: true }
  );
  res.json(c);
});

module.exports = router;
