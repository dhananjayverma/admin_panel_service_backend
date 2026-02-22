/**
 * Geo-fencing and distance utilities for real-world operational control.
 * Uses Haversine formula for distance in km.
 */

const EARTH_RADIUS_KM = 6371;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  if (lat1 == null || lng1 == null || lat2 == null || lng2 == null) return null;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

function isLocationInDistrict(lat, lng, district, state) {
  if (!district && !state) return true;
  return true;
}

function isProviderWithinRadius(providerLat, providerLng, bookingLat, bookingLng, radiusKm) {
  if (bookingLat == null || bookingLng == null) return true;
  if (providerLat == null || providerLng == null) return false;
  const dist = haversineDistanceKm(providerLat, providerLng, bookingLat, bookingLng);
  return dist !== null && dist <= (radiusKm || 25);
}

function isProviderInCoverageArea(provider, bookingLocation) {
  if (!bookingLocation) return true;
  const district = (bookingLocation.district || '').toLowerCase();
  const state = (bookingLocation.state || '').toLowerCase();
  const village = (bookingLocation.village || '').toLowerCase();
  if (!district && !state && !village) return true;
  const areas = provider.coverageAreas || [];
  for (const a of areas) {
    const matchDistrict = !district || (a.district || '').toLowerCase() === district;
    const matchState = !state || (a.state || '').toLowerCase() === state;
    const matchVillage = !village || (a.village || '').toLowerCase().includes(village) || (a.district || '').toLowerCase().includes(district);
    if (matchDistrict || matchState || matchVillage) return true;
  }
  return areas.length === 0;
}

function validateProviderCanAccept(provider, booking, providerLat, providerLng, adminOverride = false) {
  if (adminOverride || (provider.geoOverrideByAdmin === true)) {
    return { allowed: true, reason: 'admin_override' };
  }
  const bookingLat = booking.location?.lat;
  const bookingLng = booking.location?.lng;
  const radiusKm = provider.coverageRadiusKm ?? 25;
  if (!isProviderInCoverageArea(provider, booking.location)) {
    return { allowed: false, reason: 'provider_not_in_coverage_area' };
  }
  if (bookingLat != null && bookingLng != null) {
    if (providerLat == null || providerLng == null) {
      return { allowed: false, reason: 'gps_required' };
    }
    if (!isProviderWithinRadius(providerLat, providerLng, bookingLat, bookingLng, radiusKm)) {
      const dist = haversineDistanceKm(providerLat, providerLng, bookingLat, bookingLng);
      return { allowed: false, reason: 'outside_radius', distanceKm: dist?.toFixed(2) };
    }
  }
  return { allowed: true };
}

function validateProviderCanComplete(provider, booking, providerLat, providerLng, adminOverride = false) {
  if (adminOverride || (provider.geoOverrideByAdmin === true)) {
    return { allowed: true, reason: 'admin_override' };
  }
  const bookingLat = booking.location?.lat;
  const bookingLng = booking.location?.lng;
  if (bookingLat == null || bookingLng == null) return { allowed: true };
  if (providerLat == null || providerLng == null) {
    return { allowed: false, reason: 'gps_required_to_complete' };
  }
  const radiusKm = Math.max((provider.coverageRadiusKm ?? 25) * 1.5, 2);
  if (!isProviderWithinRadius(providerLat, providerLng, bookingLat, bookingLng, radiusKm)) {
    return { allowed: false, reason: 'outside_geo_fence_at_complete' };
  }
  return { allowed: true };
}

function estimateTravelTimeMinutes(distanceKm) {
  if (distanceKm == null || distanceKm < 0) return null;
  const avgSpeedKmh = 30;
  return Math.ceil((distanceKm / avgSpeedKmh) * 60);
}

// Bounds for location validation (reduce fake GPS / invalid coords). Default: India.
const DEFAULT_BOUNDS = { minLat: 8, maxLat: 37, minLng: 68, maxLng: 97 };

function validateUserLocation(lat, lng, bounds = DEFAULT_BOUNDS) {
  if (lat == null || lng == null) return { valid: false, reason: 'location_required' };
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) return { valid: false, reason: 'invalid_coordinates' };
  if (numLat === 0 && numLng === 0) return { valid: false, reason: 'invalid_coordinates' };
  if (numLat < bounds.minLat || numLat > bounds.maxLat || numLng < bounds.minLng || numLng > bounds.maxLng) {
    return { valid: false, reason: 'location_out_of_service_area', message: 'Location appears outside service area. Please enable GPS and try again.' };
  }
  return { valid: true };
}

module.exports = {
  haversineDistanceKm,
  estimateTravelTimeMinutes,
  isProviderWithinRadius,
  isProviderInCoverageArea,
  validateProviderCanAccept,
  validateProviderCanComplete,
  validateUserLocation,
  DEFAULT_BOUNDS,
};
