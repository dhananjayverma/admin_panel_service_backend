const mongoose = require('mongoose');

const riskScoreSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider' },
  entityType: { type: String, enum: ['user', 'provider'], required: true },
  score: { type: Number, default: 0 },
  factors: [{
    code: String,
    description: String,
    impact: Number,
    at: { type: Date, default: Date.now },
  }],
  deviceIds: [String],
  lastIp: String,
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

riskScoreSchema.index({ userId: 1 }, { sparse: true });
riskScoreSchema.index({ providerId: 1 }, { sparse: true });

module.exports = mongoose.model('RiskScore', riskScoreSchema);
