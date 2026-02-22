const { getRedis } = require('../queue/redis');

const GEO_CACHE_TTL = 5 * 60;

async function getCachedProviderIdsForKey(key) {
  const client = getRedis();
  if (!client) return null;
  try {
    const data = await client.get(key);
    if (!data) return null;
    return JSON.parse(data);
  } catch (e) {
    return null;
  }
}

async function setCachedProviderIdsForKey(key, providerIds) {
  const client = getRedis();
  if (!client) return;
  try {
    await client.setex(key, GEO_CACHE_TTL, JSON.stringify(providerIds));
  } catch (e) {}
}

function districtCacheKey(district, state, serviceType, isEmergency) {
  return `geo:providers:${(district || '').toLowerCase()}:${(state || '').toLowerCase()}:${serviceType}:${!!isEmergency}`;
}

module.exports = {
  getCachedProviderIdsForKey,
  setCachedProviderIdsForKey,
  districtCacheKey,
};
