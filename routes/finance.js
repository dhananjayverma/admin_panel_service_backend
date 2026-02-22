const express = require('express');
const PDFDocument = require('pdfkit');
const Booking = require('../models/Booking');
const Payout = require('../models/Payout');
const Provider = require('../models/Provider');
const { protect, adminOnly, requirePermission } = require('../middleware/auth');
const { PERMISSIONS } = require('../constants/permissions');
const { isProviderRole } = require('../constants/roles');

const router = express.Router();

router.get('/invoice/:bookingId', protect, async (req, res) => {
  const booking = await Booking.findById(req.params.bookingId)
    .populate('userId', 'name mobile')
    .populate('providerId');
  if (!booking) return res.status(404).json({ message: 'Booking not found' });
  const isUser = booking.userId && booking.userId._id.toString() === req.user._id.toString();
  let isProvider = false;
  if (isProviderRole(req.user.role)) {
    const prov = await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 });
    isProvider = prov && booking.providerId && (booking.providerId._id?.toString?.() || booking.providerId.toString()) === prov._id.toString();
  }
  if (!isUser && !isProvider && req.user.role !== 'admin') return res.status(403).json({ message: 'Forbidden' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename=invoice-${booking._id}.pdf`);
  const doc = new PDFDocument({ margin: 50 });
  doc.pipe(res);
  doc.fontSize(20).text('Health Booking - Invoice', { align: 'center' });
  doc.moveDown();
  doc.fontSize(10).text(`Booking ID: ${booking._id}`, { align: 'left' });
  doc.text(`Date: ${(booking.date || booking.createdAt).toLocaleString?.() || booking.createdAt}`);
  doc.text(`Patient: ${booking.userId?.name || '—'} (${booking.userId?.mobile || '—'})`);
  doc.text(`Service: ${booking.serviceType}`);
  doc.text(`Status: ${booking.status}`);
  doc.moveDown();
  doc.text(`Amount: ₹${(booking.amount || 0).toFixed(2)}`);
  if (booking.commission != null) doc.text(`Commission: ₹${(booking.commission || 0).toFixed(2)}`);
  doc.end();
});

router.get('/payouts', protect, async (req, res) => {
  if (req.user.role === 'admin') {
    const { status, page = 1, limit = 20 } = req.query;
    const filter = {};
    if (status) filter.status = status;
    const skip = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10) || 0;
    const [payouts, total] = await Promise.all([
      Payout.find(filter).populate('providerId').sort({ createdAt: -1 }).skip(skip).limit(parseInt(limit, 10) || 20).lean(),
      Payout.countDocuments(filter),
    ]);
    return res.json({ payouts, total });
  }
  const provider = await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 });
  if (!provider) return res.json({ payouts: [], total: 0 });
  const payouts = await Payout.find({ providerId: provider._id }).sort({ createdAt: -1 }).lean();
  res.json({ payouts, total: payouts.length });
});

router.patch('/payouts/:id/status', protect, adminOnly, requirePermission(PERMISSIONS.PAYMENTS_EDIT), async (req, res) => {
  const { status } = req.body;
  if (!['paid', 'failed', 'processing'].includes(status)) return res.status(400).json({ message: 'Invalid status' });
  const payout = await Payout.findByIdAndUpdate(
    req.params.id,
    status === 'paid' ? { status, paidAt: new Date(), processedBy: req.user._id } : { status },
    { new: true }
  );
  if (!payout) return res.status(404).json({ message: 'Payout not found' });
  res.json(payout);
});

module.exports = router;
