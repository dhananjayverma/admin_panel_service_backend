/**
 * TC10: Complete without OTP – block action; security flag.
 * TC2: No provider available – covered by TEST_CASES.md + manual/API test.
 */
const { updateBookingStatus } = require('../services/bookingEngine');

const mockAddRiskFactor = jest.fn().mockResolvedValue(undefined);
jest.mock('../services/riskScoreService', () => ({
  addRiskFactor: (...args) => mockAddRiskFactor(...args),
  addUserRiskFactor: jest.fn(),
  recalcAndMaybeSuspend: jest.fn(),
}));

const mockSave = jest.fn().mockResolvedValue(undefined);

jest.mock('../models/Booking', () => ({
  findById: jest.fn(),
  findByIdAndUpdate: jest.fn().mockResolvedValue({}),
}));

jest.mock('../models/Provider', () => ({
  findById: jest.fn(),
  findByIdAndUpdate: jest.fn().mockResolvedValue({}),
}));

jest.mock('../models/Wallet', () => ({
  findOneAndUpdate: jest.fn().mockResolvedValue({}),
}));

jest.mock('../services/notificationService', () => ({
  emitBookingUpdate: jest.fn().mockResolvedValue(undefined),
}));

describe('bookingEngine.updateBookingStatus (TC10: complete without OTP)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const Booking = require('../models/Booking');
    const Provider = require('../models/Provider');
    Booking.findById.mockResolvedValue({
      _id: 'b1',
      providerId: 'p1',
      userId: 'u1',
      status: 'in_progress',
      completeOtpVerifiedAt: null,
      location: { lat: 28.6, lng: 77.2 },
      amount: 1000,
      commission: 200,
      timeline: [],
      save: mockSave,
    });
    Provider.findById.mockResolvedValue({
      _id: 'p1',
      lastKnownLat: 28.61,
      lastKnownLng: 77.21,
      coverageRadiusKm: 25,
      geoOverrideByAdmin: false,
    });
  });

  it('blocks completion when completeOtpVerifiedAt is not set and returns error', async () => {
    const result = await updateBookingStatus('b1', 'completed', 'providerUserId', '', {
      providerLat: 28.61,
      providerLng: 77.21,
    });
    expect(result).toEqual({ error: expect.stringContaining('Customer OTP must be verified') });
    expect(mockAddRiskFactor).toHaveBeenCalledWith(
      'p1',
      'complete_without_otp_attempt',
      expect.stringContaining('without customer OTP')
    );
  });

  it('allows completion when adminOverride is true even without OTP', async () => {
    const Booking = require('../models/Booking');
    Booking.findById.mockResolvedValue({
      _id: 'b1',
      providerId: 'p1',
      userId: 'u1',
      status: 'in_progress',
      completeOtpVerifiedAt: null,
      location: { lat: 28.6, lng: 77.2 },
      amount: 1000,
      commission: 200,
      timeline: [],
      save: mockSave,
    });
    const result = await updateBookingStatus('b1', 'completed', 'providerUserId', '', {
      providerLat: 28.61,
      providerLng: 77.21,
      adminOverride: true,
    });
    expect(result && result.error).toBeUndefined();
    expect(result).toBeTruthy();
  });
});
