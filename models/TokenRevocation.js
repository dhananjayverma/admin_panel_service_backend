const mongoose = require('mongoose');

const tokenRevocationSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  revokedAt: { type: Date, default: Date.now },
  reason: String,
  revokedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

tokenRevocationSchema.index({ userId: 1, revokedAt: -1 });
module.exports = mongoose.model('TokenRevocation', tokenRevocationSchema);
