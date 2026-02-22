const express = require('express');
const User = require('../models/User');
const ConsentRecord = require('../models/ConsentRecord');
const SavedAddress = require('../models/SavedAddress');
const FavoriteProvider = require('../models/FavoriteProvider');
const Provider = require('../models/Provider');
const { protect } = require('../middleware/auth');

const router = express.Router();

/** GET /users/favorites - List user's favorite providers */
router.get('/favorites', protect, async (req, res) => {
  try {
    const favs = await FavoriteProvider.find({ userId: req.user._id })
      .populate({ path: 'providerId', populate: { path: 'userId', select: 'name mobile avatar' } })
      .sort({ createdAt: -1 })
      .lean();
    const providers = (favs || []).map((f) => f.providerId).filter(Boolean);
    res.json(providers);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

/** POST /users/favorites/:providerId - Save favorite provider */
router.post('/favorites/:providerId', protect, async (req, res) => {
  try {
    const provider = await Provider.findById(req.params.providerId);
    if (!provider) return res.status(404).json({ message: 'Provider not found' });
    const existing = await FavoriteProvider.findOne({ userId: req.user._id, providerId: provider._id });
    if (existing) return res.status(201).json(existing);
    const fav = await FavoriteProvider.create({ userId: req.user._id, providerId: provider._id });
    res.status(201).json(fav);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

/** DELETE /users/favorites/:providerId - Remove favorite */
router.delete('/favorites/:providerId', protect, async (req, res) => {
  try {
    await FavoriteProvider.findOneAndDelete({ userId: req.user._id, providerId: req.params.providerId });
    res.json({ message: 'Removed' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.get('/addresses', protect, async (req, res) => {
  try {
    const addresses = await SavedAddress.find({ userId: req.user._id }).sort({ isDefault: -1, createdAt: -1 });
    res.json(addresses);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/addresses', protect, async (req, res) => {
  try {
    const { label, address, village, district, state, pincode, lat, lng, isDefault } = req.body;
    if (!address && !village && !district) return res.status(400).json({ message: 'Address required' });
    if (isDefault) await SavedAddress.updateMany({ userId: req.user._id }, { isDefault: false });
    const addr = await SavedAddress.create({
      userId: req.user._id,
      label: label || 'Home',
      address,
      village,
      district,
      state,
      pincode,
      lat: Number(lat) || undefined,
      lng: Number(lng) || undefined,
      isDefault: !!isDefault,
    });
    res.status(201).json(addr);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.delete('/addresses/:id', protect, async (req, res) => {
  try {
    const addr = await SavedAddress.findOne({ _id: req.params.id, userId: req.user._id });
    if (!addr) return res.status(404).json({ message: 'Address not found' });
    await SavedAddress.findByIdAndDelete(addr._id);
    res.json({ message: 'Deleted' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/consent', protect, async (req, res) => {
  try {
    const { type, version } = req.body;
    if (!type) return res.status(400).json({ message: 'Consent type required' });
    const record = await ConsentRecord.create({
      userId: req.user._id,
      type: String(type).slice(0, 64),
      version: version ? String(version).slice(0, 32) : undefined,
      ip: req.ip || req.connection?.remoteAddress,
      userAgent: req.get('user-agent'),
    });
    res.status(201).json(record);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.put('/profile', protect, async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(
      req.user._id,
      { $set: req.body },
      { new: true }
    ).select('-password');
    res.json(user);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.get('/profile', protect, async (req, res) => {
  res.json(req.user);
});

module.exports = router;
