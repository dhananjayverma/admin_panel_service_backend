const { getRedis } = require('../queue/redis');

const LOCK_TTL_SEC = 30;

async function withAcceptLock(bookingId, fn) {
  const client = getRedis();
  const key = `booking:accepting:${bookingId}`;
  if (!client) return fn();
  const acquired = await client.set(key, '1', 'EX', LOCK_TTL_SEC, 'NX');
  if (!acquired) return { booking: null, error: 'Someone is already accepting this booking. Please refresh.' };
  try {
    return await fn();
  } finally {
    await client.del(key).catch(() => {});
  }
}

/** Prevent double booking for same doctor slot */
async function withSlotLock(providerId, date, startTime, fn) {
  const client = getRedis();
  const dateStr = typeof date === 'string' ? date : (date instanceof Date ? date.toISOString().slice(0, 10) : String(date));
  const key = `slot:book:${providerId}:${dateStr}:${startTime}`;
  if (!client) return fn();
  const acquired = await client.set(key, '1', 'EX', 15, 'NX');
  if (!acquired) return { error: 'This slot is being booked. Please try again or choose another slot.' };
  try {
    return await fn();
  } finally {
    await client.del(key).catch(() => {});
  }
}

module.exports = { withAcceptLock, withSlotLock };
