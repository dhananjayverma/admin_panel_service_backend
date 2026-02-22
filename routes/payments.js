const express = require('express');
const Razorpay = require('razorpay');
const crypto = require('crypto');
const Booking = require('../models/Booking');
const Payment = require('../models/Payment');
const { protect } = require('../middleware/auth');

const router = express.Router();

function getRazorpay() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) return null;
  return new Razorpay({ key_id: keyId, key_secret: keySecret });
}

router.post('/create-order', protect, async (req, res) => {
  try {
    const { bookingId } = req.body;
    if (!bookingId) return res.status(400).json({ message: 'bookingId required' });

    const booking = await Booking.findById(bookingId);
    if (!booking) return res.status(404).json({ message: 'Booking not found' });
    if (booking.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Not your booking' });
    }
    if (booking.paymentStatus === 'paid') {
      return res.status(400).json({ message: 'Already paid' });
    }

    const amount = Math.round(Number(booking.amount) || 0);
    if (amount <= 0) {
      await Booking.findByIdAndUpdate(bookingId, { paymentStatus: 'cash' });
      return res.json({ alreadyPaid: true, message: 'No payment required' });
    }

    const razorpay = getRazorpay();
    if (!razorpay) return res.status(503).json({ message: 'Payment gateway not configured' });

    const existingPayment = await Payment.findOne({
      bookingId,
      status: { $in: ['created', 'pending', 'captured'] },
    });
    if (existingPayment?.razorpayOrderId) {
      return res.json({
        orderId: existingPayment.razorpayOrderId,
        amount: amount * 100,
        key: process.env.RAZORPAY_KEY_ID,
        bookingId,
      });
    }

    const order = await razorpay.orders.create({
      amount: amount * 100,
      currency: 'INR',
      receipt: `booking_${bookingId}`,
      notes: { bookingId: bookingId.toString() },
    });

    await Payment.create({
      bookingId,
      userId: req.user._id,
      amount,
      razorpayOrderId: order.id,
      status: 'created',
    });
    await Booking.findByIdAndUpdate(bookingId, { razorpayOrderId: order.id });

    res.json({
      orderId: order.id,
      amount: order.amount,
      key: process.env.RAZORPAY_KEY_ID,
      bookingId,
    });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to create order' });
  }
});

router.post('/verify', protect, async (req, res) => {
  try {
    const { razorpay_payment_id, razorpay_order_id, razorpay_signature, bookingId } = req.body;
    if (!razorpay_payment_id || !razorpay_order_id || !razorpay_signature || !bookingId) {
      return res.status(400).json({ message: 'Missing payment verification data' });
    }

    const booking = await Booking.findById(bookingId);
    if (!booking) return res.status(404).json({ message: 'Booking not found' });
    if (booking.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Not your booking' });
    }
    if (booking.paymentStatus === 'paid') {
      return res.json({ success: true, message: 'Already verified', booking });
    }

    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keySecret) return res.status(503).json({ message: 'Payment gateway not configured' });

    const body = razorpay_order_id + '|' + razorpay_payment_id;
    const expected = crypto.createHmac('sha256', keySecret).update(body).digest('hex');
    if (expected !== razorpay_signature) {
      await Payment.findOneAndUpdate(
        { bookingId, razorpayOrderId: razorpay_order_id },
        { status: 'failed', notes: 'Signature verification failed' }
      );
      return res.status(400).json({ message: 'Payment verification failed' });
    }

    const payment = await Payment.findOneAndUpdate(
      { bookingId, razorpayOrderId: razorpay_order_id },
      {
        razorpayPaymentId: razorpay_payment_id,
        razorpaySignature: razorpay_signature,
        status: 'captured',
        capturedAt: new Date(),
      },
      { new: true }
    );
    if (!payment) {
      return res.status(400).json({ message: 'Payment record not found' });
    }

    await Booking.findByIdAndUpdate(bookingId, {
      paymentStatus: 'paid',
      razorpayOrderId: razorpay_order_id,
    });

    const updated = await Booking.findById(bookingId).populate('providerId userId');
    res.json({ success: true, message: 'Payment verified', booking: updated });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Verification failed' });
  }
});

router.get('/checkout-config', protect, async (req, res) => {
  const key = process.env.RAZORPAY_KEY_ID;
  if (!key) return res.status(503).json({ message: 'Payment gateway not configured' });
  res.json({ key });
});

module.exports = router;
