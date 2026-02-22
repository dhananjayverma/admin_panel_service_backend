const express = require('express');
const Notification = require('../models/Notification');
const PushSubscription = require('../models/PushSubscription');
const Provider = require('../models/Provider');
const { protect, adminOnly, requirePermission } = require('../middleware/auth');
const { PERMISSIONS } = require('../constants/permissions');
const { isProviderRole } = require('../constants/roles');

const router = express.Router();

// ----- Push subscription (user or provider registers for web push) -----
router.post('/push/subscribe', protect, async (req, res) => {
  const { endpoint, keys, device } = req.body;
  if (!endpoint || !keys?.p256dh || !keys?.auth) {
    return res.status(400).json({ message: 'endpoint and keys (p256dh, auth) required' });
  }
  const subscriberType = isProviderRole(req.user.role) ? 'provider' : req.user.role === 'admin' ? 'admin' : 'user';
  let providerId;
  if (isProviderRole(req.user.role)) {
    const p = await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 }).select('_id').lean();
    providerId = p?._id;
  }
  const adminId = req.user.role === 'admin' ? req.user._id : undefined;
  const userId = req.user.role === 'user' ? req.user._id : undefined;

  await PushSubscription.findOneAndUpdate(
    { endpoint },
    {
      userId,
      providerId,
      adminId,
      subscriberType,
      keys,
      device: device || 'web',
      userAgent: req.headers['user-agent'],
      lastUsed: new Date(),
    },
    { upsert: true, new: true }
  );
  res.json({ success: true });
});

router.post('/push/unsubscribe', protect, async (req, res) => {
  const { endpoint } = req.body;
  if (endpoint) await PushSubscription.deleteOne({ endpoint });
  res.json({ success: true });
});

// ----- List notifications (for current user/provider/admin) -----
router.get('/', protect, async (req, res) => {
  const { page = 1, limit = 20, unreadOnly } = req.query;
  const filter = {};
  if (req.user.role === 'admin') {
    filter.recipientType = 'admin';
    filter.adminId = req.user._id;
  } else if (isProviderRole(req.user.role)) {
    const p = await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 }).select('_id').lean();
    if (p) {
      filter.recipientType = 'provider';
      filter.providerId = p._id;
    }
  }
  if (!filter.recipientType) {
    filter.recipientType = 'user';
    filter.userId = req.user._id;
  }
  if (unreadOnly === 'true') filter.read = false;
  const skip = (Math.max(1, parseInt(page, 10)) - 1) * Math.min(50, parseInt(limit, 10) || 20);
  const [notifications, total] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(parseInt(limit, 10) || 20).lean(),
    Notification.countDocuments(filter),
  ]);
  res.json({ notifications, total });
});

router.patch('/:id/read', protect, async (req, res) => {
  const orConditions = [{ userId: req.user._id }, { adminId: req.user._id }];
  if (isProviderRole(req.user.role)) {
    const p = await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 }).select('_id').lean();
    if (p) orConditions.push({ providerId: p._id });
  }
  const n = await Notification.findOneAndUpdate(
    { _id: req.params.id, $or: orConditions },
    { read: true, readAt: new Date() },
    { new: true }
  );
  if (!n) return res.status(404).json({ message: 'Not found' });
  res.json(n);
});

// ----- Clear all notifications for current user/provider/admin -----
router.delete('/clear', protect, async (req, res) => {
  const filter = {};
  if (req.user.role === 'admin') {
    filter.recipientType = 'admin';
    filter.adminId = req.user._id;
  } else if (isProviderRole(req.user.role)) {
    const p = await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 }).select('_id').lean();
    if (p) {
      filter.recipientType = 'provider';
      filter.providerId = p._id;
    }
  }
  if (!filter.recipientType) {
    filter.recipientType = 'user';
    filter.userId = req.user._id;
  }
  const result = await Notification.deleteMany(filter);
  return res.json({ deleted: result.deletedCount });
});

// ----- Admin: list all / send (for support) -----
router.get('/admin', protect, adminOnly, requirePermission(PERMISSIONS.NOTIFICATIONS_VIEW), async (req, res) => {
  const { page = 1, limit = 50, recipientType } = req.query;
  const filter = {};
  if (recipientType) filter.recipientType = recipientType;
  const skip = (Math.max(1, parseInt(page, 10)) - 1) * Math.min(100, parseInt(limit, 10) || 50);
  const [notifications, total] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(parseInt(limit, 10) || 50).lean(),
    Notification.countDocuments(filter),
  ]);
  res.json({ notifications, total });
});

module.exports = router;
