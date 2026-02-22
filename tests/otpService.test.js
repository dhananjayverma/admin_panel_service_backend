/**
 * TC3: Wrong OTP – service should NOT start; error message.
 */
const { verifyStartOtp, verifyCompleteOtp } = require('../services/otpService');

const mockSave = jest.fn().mockResolvedValue(undefined);

jest.mock('../models/Booking', () => ({
  findById: jest.fn(),
}));

jest.mock('../models/Provider', () => ({
  findById: jest.fn().mockResolvedValue({ _id: 'provider1' }),
}));

function mockBooking(overrides = {}) {
  return {
    _id: 'booking1',
    providerId: 'provider1',
    userId: 'user1',
    status: 'in_progress',
    startOtp: '123456',
    startOtpAt: new Date(),
    completeOtp: '654321',
    completeOtpAt: new Date(),
    completeOtpVerifiedAt: null,
    save: mockSave,
    ...overrides,
  };
}

describe('otpService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const Booking = require('../models/Booking');
    Booking.findById.mockImplementation((id) => Promise.resolve(mockBooking()));
  });

  describe('verifyStartOtp (TC3: wrong OTP)', () => {
    it('returns error when OTP is wrong – service does NOT start', async () => {
      const result = await verifyStartOtp('booking1', '000000', 'user1');
      expect(result.error).toBeDefined();
      expect(result.error).toMatch(/Invalid OTP|Service will not start/);
      expect(result.success).toBeUndefined();
    });

    it('returns success when OTP is correct', async () => {
      const result = await verifyStartOtp('booking1', '123456', 'user1');
      expect(result.error).toBeUndefined();
      expect(result.success).toBe(true);
    });
  });

  describe('verifyCompleteOtp', () => {
    it('returns error when OTP is wrong', async () => {
      const result = await verifyCompleteOtp('booking1', '000000', 'user1');
      expect(result.error).toBeDefined();
      expect(result.error).toMatch(/Invalid OTP|completion/);
    });
  });
});
