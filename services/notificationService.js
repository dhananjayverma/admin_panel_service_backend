const Notification = require('../models/Notification');
const PushSubscription = require('../models/PushSubscription');
const { emitToAdmin, emitToUser, emitToProvider, emitBroadcast } = require('../socket/socketServer');

function toId(value) {
  if (!value) return null;
  if (typeof value === 'string' && /^[a-fA-F0-9]{24}$/.test(value)) return value;
  const id = value._id != null ? value._id : value;
  return id && typeof id.toString === 'function' ? id.toString() : null;
}

async function createNotification(payload) {
  const notif = await Notification.create(payload);
  try {
    if (payload.recipientType === 'admin') {
      emitToAdmin('notification', { _id: notif._id, type: notif.type, title: notif.title, body: notif.body, data: notif.data, createdAt: notif.createdAt });
    } else if (payload.recipientType === 'user' && payload.userId) {
      const uid = toId(payload.userId);
      if (uid) emitToUser(uid, 'notification', { _id: notif._id, type: notif.type, title: notif.title, body: notif.body, data: notif.data, createdAt: notif.createdAt });
    } else if (payload.recipientType === 'provider' && payload.providerId) {
      const pid = toId(payload.providerId);
      if (pid) emitToProvider(pid, 'notification', { _id: notif._id, type: notif.type, title: notif.title, body: notif.body, data: notif.data, createdAt: notif.createdAt });
    }
  } catch (e) {
    // socket might not be ready
  }
  return notif;
}

async function emitDashboardStats(stats) {
  try {
    emitToAdmin('dashboard_stats', stats);
  } catch (e) {}
}

async function emitBookingUpdate(booking) {
  try {
    emitToAdmin('booking_updated', booking);
    const uid = toId(booking.userId);
    if (uid) emitToUser(uid, 'booking_updated', booking);
    const pid = toId(booking.providerId);
    if (pid) emitToProvider(pid, 'booking_updated', booking);
  } catch (e) {}
}

module.exports = {
  createNotification,
  emitDashboardStats,
  emitBookingUpdate,
};
