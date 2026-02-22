const mongoose = require('mongoose');

const deviceBlacklistSchema = new mongoose.Schema({
  deviceId: { type: String, required: true, unique: true },
  reason: String,
  blockedAt: { type: Date, default: Date.now },
  blockedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

module.exports = mongoose.model('DeviceBlacklist', deviceBlacklistSchema);
