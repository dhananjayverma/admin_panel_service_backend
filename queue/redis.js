let redis = null;

function getRedis() {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  if (redis) return redis;
  try {
    const Redis = require('ioredis');
    redis = new Redis(url, { maxRetriesPerRequest: null }); // required for BullMQ workers
    redis.on('error', (err) => console.warn('Redis error:', err.message));
    return redis;
  } catch (e) {
    console.warn('Redis not available:', e.message);
    return null;
  }
}

function isQueueAvailable() {
  return !!process.env.REDIS_URL && !!getRedis();
}

module.exports = { getRedis, isQueueAvailable };
