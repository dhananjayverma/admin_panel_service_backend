const RiskScore = require('../models/RiskScore');
const Provider = require('../models/Provider');
const { createNotification } = require('./notificationService');

const AUTO_SUSPEND_THRESHOLD = 70;
const FACTOR_IMPACTS = {
  provider_cancel: 15,
  dispute_raised: 20,
  geo_override_used: 25,
  repeated_cancel: 25,
  fake_gps: 40,
};

async function addRiskFactor(providerId, code, description, impact = FACTOR_IMPACTS[code]) {
  if (!providerId) return null;
  const doc = await RiskScore.findOneAndUpdate(
    { providerId },
    {
      $push: { factors: { code, description, impact, at: new Date() } },
      $set: { entityType: 'provider', updatedAt: new Date() },
    },
    { upsert: true, new: true }
  );
  const total = (doc.factors || []).reduce((s, f) => s + (f.impact || 0), 0);
  await RiskScore.findByIdAndUpdate(doc._id, { score: Math.min(100, total), updatedAt: new Date() });
  return doc;
}

async function getScore(providerId) {
  const doc = await RiskScore.findOne({ providerId }).lean();
  if (!doc) return { score: 0, factors: [] };
  const total = (doc.factors || []).reduce((s, f) => s + (f.impact || 0), 0);
  return { score: Math.min(100, total), factors: doc.factors || [] };
}

const USER_FACTOR_IMPACTS = { user_cancel: 10, dispute_raised_by_user: 15, repeat_booking_abuse: 20 };

async function addUserRiskFactor(userId, code, description, impact = USER_FACTOR_IMPACTS[code]) {
  if (!userId) return null;
  const doc = await RiskScore.findOneAndUpdate(
    { userId },
    {
      $push: { factors: { code, description, impact, at: new Date() } },
      $set: { entityType: 'user', updatedAt: new Date() },
    },
    { upsert: true, new: true }
  );
  const total = (doc.factors || []).reduce((s, f) => s + (f.impact || 0), 0);
  await RiskScore.findByIdAndUpdate(doc._id, { score: Math.min(100, total), updatedAt: new Date() });
  return doc;
}

async function getUserScore(userId) {
  const doc = await RiskScore.findOne({ userId, entityType: 'user' }).lean();
  if (!doc) return { score: 0, factors: [] };
  const total = (doc.factors || []).reduce((s, f) => s + (f.impact || 0), 0);
  return { score: Math.min(100, total), factors: doc.factors || [] };
}

async function recalcAndMaybeSuspend(providerId) {
  const doc = await RiskScore.findOne({ providerId }).lean();
  if (!doc) return null;
  const score = (doc.factors || []).reduce((s, f) => s + (f.impact || 0), 0);
  const capped = Math.min(100, score);
  await RiskScore.findByIdAndUpdate(doc._id, { score: capped, updatedAt: new Date() });
  if (capped >= AUTO_SUSPEND_THRESHOLD) {
    const provider = await Provider.findById(providerId);
    if (provider && !provider.suspended) {
      await Provider.findByIdAndUpdate(providerId, { suspended: true, updatedAt: new Date() });
      try {
        await createNotification({
          recipientType: 'provider',
          providerId,
          type: 'risk_suspend',
          title: 'Account suspended',
          body: 'Your account was auto-suspended due to risk score. Contact support.',
          data: { providerId },
        });
        await createNotification({
          recipientType: 'admin',
          type: 'risk_suspend',
          title: 'Provider auto-suspended',
          body: `Provider ${providerId} suspended (risk score ${capped}).`,
          data: { providerId, score: capped },
        });
      } catch (e) {}
    }
  }
  return { score: capped, suspended: capped >= AUTO_SUSPEND_THRESHOLD };
}

module.exports = {
  addRiskFactor,
  getScore,
  addUserRiskFactor,
  getUserScore,
  recalcAndMaybeSuspend,
  FACTOR_IMPACTS,
  USER_FACTOR_IMPACTS,
  AUTO_SUSPEND_THRESHOLD,
};
