const Booking = require('../models/Booking');
const BlockedArea = require('../models/BlockedArea');
const DistrictLock = require('../models/DistrictLock');
const RiskScore = require('../models/RiskScore');
const SystemConfig = require('../models/SystemConfig');
const { validateUserLocation } = require('./geoService');

const DUPLICATE_WINDOW_MS = 60 * 60 * 1000;
const MAX_USER_RISK_FOR_BOOKING = 60;
/** Only block same-slot if created in last 30 sec (double-submit) or booking is actively in progress */
const SAME_SLOT_RECENT_MS = 30 * 1000;
const ACTIVE_BOOKING_STATUSES = ['accepted', 'en_route', 'in_progress'];

function startOfDayUTC(d) {
  const t = new Date(d);
  t.setUTCHours(0, 0, 0, 0);
  return t;
}

function normalizeTime(timeStr) {
  if (!timeStr) return null;
  const parts = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!parts) return null;
  const h = parseInt(parts[1], 10);
  const m = parseInt(parts[2], 10);
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

async function checkDuplicateBooking(userId, deviceId, date, time) {
  const dayStart = startOfDayUTC(date);
  const dayEnd = new Date(dayStart);
  dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);
  const recent = await Booking.find({
    $or: [{ userId }, ...(deviceId ? [{ deviceId }] : [])],
    date: { $gte: dayStart, $lt: dayEnd },
    status: { $nin: ['cancelled', 'expired', 'rejected'] },
  }).limit(5);
  if (recent.length >= 2) {
    return { allowed: false, error: 'You already have an active booking for this date. Complete or cancel it first.' };
  }
  const timeNorm = time ? normalizeTime(time) : null;
  const sameSlotQuery = {
    userId,
    date: { $gte: dayStart, $lt: dayEnd },
    status: { $nin: ['cancelled', 'expired', 'rejected'] },
  };
  if (timeNorm) {
    const alt = timeNorm.startsWith('0') ? timeNorm.replace(/^0(?=\d:)/, '') : null;
    sameSlotQuery.time = alt ? { $in: [timeNorm, alt] } : timeNorm;
  } else {
    sameSlotQuery.$or = [{ time: { $exists: false } }, { time: '' }];
  }

  const sameSlot = await Booking.findOne(sameSlotQuery);
  if (!sameSlot) return { allowed: true };

  const createdRecently = sameSlot.createdAt && (Date.now() - new Date(sameSlot.createdAt).getTime() < SAME_SLOT_RECENT_MS);
  const isActive = sameSlot.status && ACTIVE_BOOKING_STATUSES.includes(sameSlot.status);
  if (createdRecently || isActive) {
    return { allowed: false, error: 'Duplicate booking for same date and time. Please wait or choose a different slot.' };
  }
  return { allowed: true };
}

async function checkBlockedArea(location) {
  if (!location?.district) return { allowed: true };
  const blocked = await BlockedArea.findOne({
    $or: [
      { district: new RegExp(location.district, 'i'), state: location.state ? new RegExp(location.state, 'i') : { $in: [null, ''] } },
      { district: new RegExp(location.district, 'i'), state: { $exists: false } },
    ],
  });
  if (blocked) return { allowed: false, error: 'Bookings are temporarily not available in this area.' };
  return { allowed: true };
}

async function checkDistrictLock(location) {
  if (!location?.district) return { allowed: true };
  const lock = await DistrictLock.findOne({
    district: new RegExp(location.district, 'i'),
    lockNewBookings: true,
  });
  if (lock) return { allowed: false, error: 'New bookings are locked in this district.' };
  return { allowed: true };
}

async function checkUserRisk(userId) {
  const doc = await RiskScore.findOne({ userId, entityType: 'user' }).lean();
  if (!doc) return { allowed: true };
  const score = (doc.factors || []).reduce((s, f) => s + (f.impact || 0), 0);
  if (score >= MAX_USER_RISK_FOR_BOOKING) {
    return { allowed: false, error: 'Booking not allowed. Contact support.' };
  }
  return { allowed: true };
}

function parseTimeToHours(timeStr) {
  if (!timeStr) return null;
  const parts = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!parts) return null;
  return parseInt(parts[1], 10) + parseInt(parts[2], 10) / 60;
}

async function checkNightRestriction(time, district) {
  const c = await SystemConfig.findOne({ key: 'night_booking_allowed' }).lean();
  if (c?.value !== false && c?.value !== 'false') return { allowed: true };
  const hours = parseTimeToHours(time);
  if (hours == null) return { allowed: true };
  if (hours >= 22 || hours < 6) {
    return { allowed: false, error: 'Night bookings (10 PM – 6 AM) are not allowed.' };
  }
  return { allowed: true };
}

async function validateCreateBooking(userId, payload, deviceId) {
  const { location, date, time, serviceType, destination } = payload;
  if (serviceType === 'ambulance' && (!destination || (!destination.address && !destination.name))) {
    return { allowed: false, error: 'Hospital destination required for ambulance booking.' };
  }
  if (location?.lat != null && location?.lng != null) {
    const locCheck = validateUserLocation(location.lat, location.lng);
    if (!locCheck.valid) return { allowed: false, error: locCheck.message || 'Invalid location.' };
  }
  const dup = await checkDuplicateBooking(userId, deviceId, date, time);
  if (!dup.allowed) return dup;
  const area = await checkBlockedArea(location);
  if (!area.allowed) return area;
  const lock = await checkDistrictLock(location);
  if (!lock.allowed) return lock;
  const risk = await checkUserRisk(userId);
  if (!risk.allowed) return risk;
  const night = await checkNightRestriction(time, location?.district);
  if (!night.allowed) return night;
  const maxPerDay = await SystemConfig.findOne({ key: 'max_bookings_per_user_per_day' }).lean();
  const limit = maxPerDay?.value != null ? Number(maxPerDay.value) : 10;
  if (limit > 0 && date) {
    const startOfDay = new Date(new Date(date).setHours(0, 0, 0, 0));
    const endOfDay = new Date(startOfDay);
    endOfDay.setDate(endOfDay.getDate() + 1);
    const count = await Booking.countDocuments({
      userId,
      date: { $gte: startOfDay, $lt: endOfDay },
      status: { $nin: ['cancelled', 'expired', 'rejected'] },
    });
    if (count >= limit) {
      return { allowed: false, error: `Maximum ${limit} booking(s) per day allowed. You have reached the limit for this date.` };
    }
  }
  return { allowed: true };
}

module.exports = {
  checkDuplicateBooking,
  checkBlockedArea,
  checkDistrictLock,
  checkUserRisk,
  checkNightRestriction,
  validateCreateBooking,
};
