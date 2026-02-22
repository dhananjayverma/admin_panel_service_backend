const mongoose = require('mongoose');

const providerBlockedUserSchema = new mongoose.Schema({
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  reason: String,
  blockedAt: { type: Date, default: Date.now },
}, { timestamps: true });

providerBlockedUserSchema.index({ providerId: 1, userId: 1 }, { unique: true });
module.exports = mongoose.model('ProviderBlockedUser', providerBlockedUserSchema);
