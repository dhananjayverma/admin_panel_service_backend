const mongoose = require('mongoose');

const consentRecordSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, required: true },
  version: String,
  acceptedAt: { type: Date, default: Date.now },
  ip: String,
  userAgent: String,
}, { timestamps: true });

consentRecordSchema.index({ userId: 1, type: 1 });
module.exports = mongoose.model('ConsentRecord', consentRecordSchema);
