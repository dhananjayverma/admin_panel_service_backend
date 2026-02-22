const express = require('express');
const Complaint = require('../models/Complaint');
const { protect, adminOnly, requirePermission } = require('../middleware/auth');
const { PERMISSIONS } = require('../constants/permissions');

const router = express.Router();

// User submits complaint
router.post('/', protect, async (req, res) => {
  const { bookingId, type, subject, description } = req.body;
  if (!subject || !description) return res.status(400).json({ message: 'Subject and description required' });
  const complaint = await Complaint.create({
    userId: req.user._id,
    bookingId: bookingId || undefined,
    type: type || 'booking',
    subject,
    description,
    status: 'open',
  });
  res.status(201).json(complaint);
});

router.get('/my', protect, async (req, res) => {
  const list = await Complaint.find({ userId: req.user._id }).sort({ createdAt: -1 }).lean();
  res.json(list);
});

// Admin: complaint dashboard
router.get('/admin', protect, adminOnly, requirePermission(PERMISSIONS.SUPPORT_VIEW), async (req, res) => {
  const { status, page = 1, limit = 20 } = req.query;
  const filter = {};
  if (status) filter.status = status;
  const skip = (Math.max(1, parseInt(page, 10)) - 1) * Math.min(50, parseInt(limit, 10) || 20);
  const [complaints, total] = await Promise.all([
    Complaint.find(filter).populate('userId', 'name mobile').populate('assignedTo', 'name').sort({ createdAt: -1 }).skip(skip).limit(parseInt(limit, 10) || 20).lean(),
    Complaint.countDocuments(filter),
  ]);
  res.json({ complaints, total });
});

router.get('/admin/:id', protect, adminOnly, requirePermission(PERMISSIONS.SUPPORT_VIEW), async (req, res) => {
  const c = await Complaint.findById(req.params.id).populate('userId', 'name mobile').populate('assignedTo resolvedBy', 'name mobile').lean();
  if (!c) return res.status(404).json({ message: 'Complaint not found' });
  res.json(c);
});

router.patch('/admin/:id/assign', protect, adminOnly, requirePermission(PERMISSIONS.SUPPORT_EDIT), async (req, res) => {
  const { assignedTo } = req.body;
  const c = await Complaint.findByIdAndUpdate(req.params.id, { assignedTo: assignedTo || null, status: assignedTo ? 'assigned' : 'open' }, { new: true });
  if (!c) return res.status(404).json({ message: 'Not found' });
  res.json(c);
});

router.patch('/admin/:id/status', protect, adminOnly, requirePermission(PERMISSIONS.SUPPORT_EDIT), async (req, res) => {
  const { status, resolution } = req.body;
  const update = { status };
  if (status === 'resolved' || status === 'closed') {
    update.resolution = resolution;
    update.resolvedAt = new Date();
    update.resolvedBy = req.user._id;
  }
  const c = await Complaint.findByIdAndUpdate(req.params.id, update, { new: true });
  if (!c) return res.status(404).json({ message: 'Not found' });
  res.json(c);
});

module.exports = router;
