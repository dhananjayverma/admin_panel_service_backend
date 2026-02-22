const mongoose = require('mongoose');

const districtLockSchema = new mongoose.Schema({
  state: String,
  district: { type: String, required: true },
  lockNewBookings: { type: Boolean, default: true },
  lockProviderAccept: { type: Boolean, default: false },
  reason: String,
  lockedAt: { type: Date, default: Date.now },
  lockedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

districtLockSchema.index({ district: 1, state: 1 });
module.exports = mongoose.model('DistrictLock', districtLockSchema);
