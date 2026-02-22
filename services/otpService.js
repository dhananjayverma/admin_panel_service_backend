// OTP service – uses SMS gateway when configured, else mock for dev
// Configure TWILIO_* or MSG91_* in .env for production SMS

const OTP_EXPIRY_SECONDS = 300; // 5 mins
const otpStore = new Map(); // in-memory for dev; use Redis in production

function generateOtp() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function getMockOtp(mobile) {
  // In dev, use fixed OTP from env or 123456
  const devOtp = process.env.OTP_DEV_CODE || '123456';
  return devOtp;
}

async function sendOtpViaSms(mobile, otp) {
  // Twilio
  if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) {
    const client = require('twilio')(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
    await client.messages.create({
      body: `Your Health Booking OTP is ${otp}. Valid for 5 minutes.`,
      from: process.env.TWILIO_PHONE_NUMBER,
      to: `+91${mobile}`,
    });
    return true;
  }
  // MSG91
  if (process.env.MSG91_AUTH_KEY) {
    const res = await fetch('https://api.msg91.com/api/v5/otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        template_id: process.env.MSG91_OTP_TEMPLATE || 'health_otp',
        mobile: `91${mobile}`,
        otp,
        authkey: process.env.MSG91_AUTH_KEY,
      }),
    });
    if (res.ok) return true;
  }
  return false;
}

async function sendOtp(mobile) {
  const mobileNorm = String(mobile).replace(/\D/g, '').slice(-10);
  const otp = process.env.OTP_DEV_CODE || generateOtp();
  const sent = await sendOtpViaSms(mobileNorm, otp);
  otpStore.set(mobileNorm, { otp, expiresAt: Date.now() + OTP_EXPIRY_SECONDS * 1000 });
  return { success: true, devOtp: !sent ? otp : undefined };
}

function verifyOtp(mobile, code) {
  const mobileNorm = String(mobile).replace(/\D/g, '').slice(-10);
  const stored = otpStore.get(mobileNorm);
  if (!stored) return false;
  if (Date.now() > stored.expiresAt) {
    otpStore.delete(mobileNorm);
    return false;
  }
  const ok = stored.otp === String(code).trim();
  if (ok) otpStore.delete(mobileNorm);
  return ok;
}

const OTP_BOOKING_EXPIRY_SECONDS = 300;

async function generateStartOtp(bookingId, providerId) {
  const Booking = require('../models/Booking');
  const Provider = require('../models/Provider');
  const booking = await Booking.findById(bookingId);
  if (!booking) return { error: 'Booking not found' };
  const provider = await Provider.findById(providerId);
  if (!provider) return { error: 'Provider not found' };
  if (booking.providerId?.toString() !== providerId.toString()) return { error: 'Not your booking' };
  if (!['accepted', 'en_route'].includes(booking.status)) return { error: 'Invalid status for start OTP' };
  const otp = process.env.OTP_DEV_CODE || generateOtp();
  booking.startOtp = otp;
  booking.startOtpAt = new Date();
  booking.updatedAt = new Date();
  await booking.save();
  return { otp: process.env.NODE_ENV === 'production' ? undefined : otp, expiresIn: OTP_BOOKING_EXPIRY_SECONDS };
}

async function verifyStartOtp(bookingId, code, userId) {
  const Booking = require('../models/Booking');
  const booking = await Booking.findById(bookingId);
  if (!booking) return { error: 'Booking not found' };
  if (booking.userId?.toString() !== userId?.toString()) return { error: 'Not your booking' };
  if (!booking.startOtp) return { error: 'Start OTP not generated yet' };
  const expiresAt = booking.startOtpAt ? new Date(booking.startOtpAt).getTime() + OTP_BOOKING_EXPIRY_SECONDS * 1000 : 0;
  if (Date.now() > expiresAt) {
    booking.startOtp = undefined;
    booking.startOtpAt = undefined;
    await booking.save();
    return { error: 'OTP expired' };
  }
  if (String(code).trim() !== String(booking.startOtp).trim()) {
    return { error: 'Invalid OTP. Service will not start.' };
  }
  booking.startOtp = undefined;
  booking.startOtpAt = undefined;
  booking.updatedAt = new Date();
  await booking.save();
  return { success: true };
}

async function generateCompleteOtp(bookingId, providerId) {
  const Booking = require('../models/Booking');
  const Provider = require('../models/Provider');
  const booking = await Booking.findById(bookingId);
  if (!booking) return { error: 'Booking not found' };
  const provider = await Provider.findById(providerId);
  if (!provider) return { error: 'Provider not found' };
  if (booking.providerId?.toString() !== providerId.toString()) return { error: 'Not your booking' };
  if (booking.status !== 'in_progress') return { error: 'Invalid status for complete OTP' };
  const otp = process.env.OTP_DEV_CODE || generateOtp();
  booking.completeOtp = otp;
  booking.completeOtpAt = new Date();
  booking.completeOtpVerifiedAt = undefined;
  booking.updatedAt = new Date();
  await booking.save();
  return { otp: process.env.NODE_ENV === 'production' ? undefined : otp, expiresIn: OTP_BOOKING_EXPIRY_SECONDS };
}

async function verifyCompleteOtp(bookingId, code, userId) {
  const Booking = require('../models/Booking');
  const booking = await Booking.findById(bookingId);
  if (!booking) return { error: 'Booking not found' };
  if (booking.userId?.toString() !== userId?.toString()) return { error: 'Not your booking' };
  if (!booking.completeOtp) return { error: 'Complete OTP not generated yet' };
  const expiresAt = booking.completeOtpAt ? new Date(booking.completeOtpAt).getTime() + OTP_BOOKING_EXPIRY_SECONDS * 1000 : 0;
  if (Date.now() > expiresAt) {
    booking.completeOtp = undefined;
    booking.completeOtpAt = undefined;
    await booking.save();
    return { error: 'OTP expired' };
  }
  if (String(code).trim() !== String(booking.completeOtp).trim()) {
    return { error: 'Invalid OTP. Service completion will not be confirmed.' };
  }
  booking.completeOtp = undefined;
  booking.completeOtpAt = undefined;
  booking.completeOtpVerifiedAt = new Date();
  booking.updatedAt = new Date();
  await booking.save();
  return { success: true };
}

module.exports = {
  sendOtp,
  verifyOtp,
  getMockOtp,
  generateStartOtp,
  verifyStartOtp,
  generateCompleteOtp,
  verifyCompleteOtp,
};
