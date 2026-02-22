/**
 * TC7: Geo-fencing – provider outside radius cannot accept.
 */
const {
  haversineDistanceKm,
  isProviderWithinRadius,
  validateProviderCanAccept,
} = require('../services/geoService');

describe('geoService', () => {
  describe('haversineDistanceKm', () => {
    it('returns null when any coordinate is missing', () => {
      expect(haversineDistanceKm(1, 2, 3, null)).toBeNull();
      expect(haversineDistanceKm(null, 2, 3, 4)).toBeNull();
    });

    it('returns 0 for same point', () => {
      expect(haversineDistanceKm(28.5, 77.1, 28.5, 77.1)).toBe(0);
    });

    it('returns positive distance for two different points', () => {
      const d = haversineDistanceKm(28.6139, 77.209, 28.7041, 77.1025);
      expect(d).toBeGreaterThan(0);
      expect(d).toBeLessThan(50);
    });
  });

  describe('isProviderWithinRadius', () => {
    it('allows when provider within 10 km', () => {
      const bookingLat = 28.6139, bookingLng = 77.209;
      const providerLat = 28.62, providerLng = 77.21;
      expect(isProviderWithinRadius(providerLat, providerLng, bookingLat, bookingLng, 10)).toBe(true);
    });

    it('rejects when provider outside 10 km (TC7)', () => {
      const bookingLat = 28.6139, bookingLng = 77.209;
      const providerLat = 28.8, providerLng = 77.5;
      expect(isProviderWithinRadius(providerLat, providerLng, bookingLat, bookingLng, 10)).toBe(false);
    });

    it('returns false when provider coords missing', () => {
      expect(isProviderWithinRadius(null, 77, 28.6, 77.2, 25)).toBe(false);
    });
  });

  describe('validateProviderCanAccept (TC7: outside service area)', () => {
    it('returns outside_radius when provider beyond coverageRadiusKm', () => {
      const provider = { coverageRadiusKm: 10, coverageAreas: [{ district: 'delhi', state: 'delhi' }] };
      const booking = { location: { lat: 28.6139, lng: 77.209, district: 'delhi', state: 'delhi' } };
      const providerLat = 28.75, providerLng = 77.6;
      const result = validateProviderCanAccept(provider, booking, providerLat, providerLng);
      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('outside_radius');
      expect(result.distanceKm).toBeDefined();
    });

    it('allows when provider within radius', () => {
      const provider = { coverageRadiusKm: 50, coverageAreas: [] };
      const booking = { location: { lat: 28.6139, lng: 77.209 } };
      const result = validateProviderCanAccept(provider, booking, 28.62, 77.21);
      expect(result.allowed).toBe(true);
    });

    it('returns gps_required when provider location missing', () => {
      const provider = { coverageRadiusKm: 10, coverageAreas: [] };
      const booking = { location: { lat: 28.6139, lng: 77.209 } };
      const result = validateProviderCanAccept(provider, booking, null, null);
      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('gps_required');
    });
  });
});
