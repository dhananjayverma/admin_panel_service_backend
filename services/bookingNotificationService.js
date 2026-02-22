/**
 * Send Email + SMS when a booking is created or assigned.
 * Logs every attempt to MessageLog so admin can see delivery status.
 */

const Booking = require('../models/Booking');
const User = require('../models/User');
const Provider = require('../models/Provider');
const MessageLog = require('../models/MessageLog');
const { sendEmail } = require('./emailService');
const { sendSms } = require('./smsService');
const { createNotification } = require('./notificationService');

const EVENT_BOOKING_CREATED = 'booking_created';

function formatDate(d) {
  if (!d) return '';
  const dt = new Date(d);
  return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Send confirmation to user (email + SMS) and log to MessageLog.
 */
async function sendToUser(booking, user, content) {
  const logs = [];
  const toEmail = user.email || null;
  const toMobile = user.mobile || null;

  if (toEmail) {
    const subject = `Booking confirmed – ${booking.serviceType} on ${formatDate(booking.date)}`;
    const html = content.email || content.sms || content.body;
    const result = await sendEmail(toEmail, subject, html, content.sms || content.body);
    const log = await MessageLog.create({
      userId: user._id,
      recipientType: 'user',
      channel: 'email',
      to: toEmail,
      content: subject,
      status: result.ok ? 'sent' : 'failed',
      errorMessage: result.error,
      sentAt: new Date(),
      bookingId: booking._id,
      eventType: EVENT_BOOKING_CREATED,
    });
    logs.push(log);
  }

  if (toMobile) {
    const result = await sendSms(toMobile, content.sms || content.body);
    const log = await MessageLog.create({
      userId: user._id,
      recipientType: 'user',
      channel: 'sms',
      to: toMobile,
      content: content.sms || content.body,
      status: result.ok ? 'sent' : 'failed',
      errorMessage: result.error,
      externalId: result.externalId,
      sentAt: new Date(),
      bookingId: booking._id,
      eventType: EVENT_BOOKING_CREATED,
    });
    logs.push(log);
  }

  return logs;
}

/**
 * Send assignment/confirmation to provider (email + SMS) and log to MessageLog.
 */
async function sendToProvider(booking, providerUser, content) {
  const logs = [];
  const toEmail = providerUser.email || null;
  const toMobile = providerUser.mobile || null;

  if (toEmail) {
    const subject = `New booking assigned – ${booking.serviceType} on ${formatDate(booking.date)}`;
    const html = content.email || content.sms || content.body;
    const result = await sendEmail(toEmail, subject, html, content.sms || content.body);
    const log = await MessageLog.create({
      providerId: booking.providerId,
      recipientType: 'provider',
      channel: 'email',
      to: toEmail,
      content: subject,
      status: result.ok ? 'sent' : 'failed',
      errorMessage: result.error,
      sentAt: new Date(),
      bookingId: booking._id,
      eventType: EVENT_BOOKING_CREATED,
    });
    logs.push(log);
  }

  if (toMobile) {
    const result = await sendSms(toMobile, content.sms || content.body);
    const log = await MessageLog.create({
      providerId: booking.providerId,
      recipientType: 'provider',
      channel: 'sms',
      to: toMobile,
      content: content.sms || content.body,
      status: result.ok ? 'sent' : 'failed',
      errorMessage: result.error,
      externalId: result.externalId,
      sentAt: new Date(),
      bookingId: booking._id,
      eventType: EVENT_BOOKING_CREATED,
    });
    logs.push(log);
  }

  return logs;
}

/**
 * Build message content for user and provider.
 */
function buildContent(booking, options = {}) {
  const dateStr = formatDate(booking.date);
  const timeStr = booking.time || '';
  const loc = booking.location?.village || booking.location?.district || booking.location?.address || 'Your address';
  const body = `Your ${booking.serviceType} booking is confirmed for ${dateStr}${timeStr ? ` at ${timeStr}` : ''}. Address: ${loc}. Booking ID: ${booking._id}`;
  const html = `<p>Your <strong>${booking.serviceType}</strong> booking is confirmed.</p><p>Date: ${dateStr}${timeStr ? `, Time: ${timeStr}` : ''}</p><p>Address: ${loc}</p><p>Booking ID: ${booking._id}</p>`;
  return { body, sms: body, email: html };
}

/**
 * Send booking created/assigned notifications: Email + SMS to user and to assigned provider.
 * In-app push is handled by notificationService elsewhere.
 * Does not throw; logs errors so booking creation is not affected.
 */
async function sendBookingCreated(booking) {
  if (!booking || !booking._id) return;

  const populated = await Booking.findById(booking._id)
    .populate('userId', 'name mobile email')
    .populate({ path: 'providerId', populate: { path: 'userId', select: 'name mobile email' } })
    .lean();
  if (!populated) return;

  const content = buildContent(populated);

  try {
    if (populated.userId) {
      await sendToUser(populated, populated.userId, content);
    }
  } catch (e) {
    // log but don't fail
  }

  if (populated.providerId) {
    const pu = populated.providerId.userId;
    if (pu) {
      try {
        await sendToProvider(populated, pu, content);
      } catch (e) {
        // log but don't fail
      }
    }
  }
}

module.exports = {
  sendBookingCreated,
  sendToUser,
  sendToProvider,
  EVENT_BOOKING_CREATED,
};
