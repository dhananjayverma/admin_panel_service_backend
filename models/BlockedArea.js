const mongoose = require('mongoose');

const blockedAreaSchema = new mongoose.Schema({
  state: String,
  district: { type: String, required: true },
  tehsil: String,
  village: String,
  reason: { type: String, default: 'high_fraud' },
  blockedAt: { type: Date, default: Date.now },
  blockedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

blockedAreaSchema.index({ district: 1, state: 1 });
module.exports = mongoose.model('BlockedArea', blockedAreaSchema);
