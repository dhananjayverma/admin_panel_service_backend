const { Queue, Worker } = require('bullmq');
const { getRedis } = require('./redis');
const Booking = require('../models/Booking');
const SystemConfig = require('../models/SystemConfig');
const { createNotification } = require('../services/notificationService');
const { emitBookingUpdate } = require('../services/notificationService');

const redisOpt = getRedis();

function createQueue(name, defaultJobOptions = {}) {
  if (!redisOpt) return null;
  return new Queue(name, {
    connection: redisOpt,
    defaultJobOptions: { removeOnComplete: 500, attempts: 2, ...defaultJobOptions },
  });
}

const bookingTimeoutQueue = createQueue('booking-timeout', { delay: 1000 });
const notificationQueue = createQueue('notifications');
const payoutQueue = createQueue('payouts');
const slaQueue = createQueue('sla-escalation');

function addBookingTimeout(bookingId, delayMs) {
  if (!bookingTimeoutQueue) return null;
  try {
    return bookingTimeoutQueue.add('expire', { bookingId }, { delay: delayMs, jobId: `booking-${bookingId}` });
  } catch (e) {
    return null;
  }
}

function addNotificationJob(payload) {
  if (!notificationQueue) return null;
  return notificationQueue.add('send', payload);
}

function addPayoutJob(payoutId) {
  if (!payoutQueue) return null;
  return payoutQueue.add('process', { payoutId });
}

// Worker: booking timeout
function startBookingTimeoutWorker() {
  if (!redisOpt) return;
  const worker = new Worker(
    'booking-timeout',
    async (job) => {
      const { bookingId } = job.data;
      const booking = await Booking.findById(bookingId);
      if (!booking) return;
      if (!['pending', 'requested', 'broadcasting', 'matched'].includes(booking.status)) return;
      booking.status = 'expired';
      booking.updatedAt = new Date();
      await booking.save();
      try {
        await emitBookingUpdate(await Booking.findById(bookingId).populate('userId providerId'));
        await createNotification({
          recipientType: 'user',
          userId: booking.userId,
          type: 'booking_cancelled',
          title: 'Booking expired',
          body: 'No provider accepted in time. You can create a new booking.',
          data: { bookingId: booking._id },
        });
      } catch (e) {}
    },
    { connection: redisOpt, concurrency: 5 }
  );
  worker.on('error', (err) => console.warn('BookingTimeout worker error:', err.message));
}

// Worker: notifications (e.g. send push/SMS in future)
function startNotificationWorker() {
  if (!redisOpt) return;
  const worker = new Worker(
    'notifications',
    async (job) => {
      // Placeholder: in future send via web-push / SMS
      return job.data;
    },
    { connection: redisOpt, concurrency: 10 }
  );
  worker.on('error', (err) => console.warn('Notification worker error:', err.message));
}

// SLA escalation: accepted but no en_route within X minutes → escalate + notify admin
const SLA_EN_ROUTE_MINS = 15;
function startSlaEscalationWorker() {
  if (!redisOpt) return;
  const worker = new Worker(
    'sla-escalation',
    async (job) => {
      const c = await SystemConfig.findOne({ key: 'sla_en_route_mins' }).lean();
      const mins = (c?.value != null ? Number(c.value) : SLA_EN_ROUTE_MINS) || SLA_EN_ROUTE_MINS;
      const cutoff = new Date(Date.now() - mins * 60 * 1000);
      const bookings = await Booking.find({
        status: 'accepted',
        acceptedAt: { $lt: cutoff },
        escalatedAt: null,
      })
        .populate('userId', 'name mobile')
        .populate('providerId')
        .lean();
      for (const b of bookings) {
        await Booking.findByIdAndUpdate(b._id, { escalatedAt: new Date(), updatedAt: new Date() });
        try {
          await createNotification({
            recipientType: 'admin',
            type: 'sla_breach',
            title: 'SLA breach: No en route',
            body: `Booking ${b._id} accepted ${mins}+ min ago but provider has not marked en route. Consider reassigning.`,
            data: { bookingId: b._id, providerId: b.providerId?._id, acceptedAt: b.acceptedAt },
          });
        } catch (e) {}
      }
    },
    { connection: redisOpt, concurrency: 1 }
  );
  worker.on('error', (err) => console.warn('SLA escalation worker error:', err.message));
}

function addSlaRepeatableJob() {
  if (!slaQueue) return;
  try {
    slaQueue.add('check', {}, { repeat: { every: 60 * 1000 }, jobId: 'sla-check' });
  } catch (e) {}
}

function startWorkers() {
  startBookingTimeoutWorker();
  startNotificationWorker();
  startSlaEscalationWorker();
  addSlaRepeatableJob();
}

module.exports = {
  addBookingTimeout,
  addNotificationJob,
  addPayoutJob,
  bookingTimeoutQueue,
  notificationQueue,
  payoutQueue,
  slaQueue,
  startWorkers,
  isQueueAvailable: require('./redis').isQueueAvailable,
};
