const mongoose = require('mongoose');

const payoutSchema = new mongoose.Schema({
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider', required: true },
  amount: { type: Number, required: true },
  currency: { type: String, default: 'INR' },
  status: { type: String, enum: ['pending', 'processing', 'paid', 'failed'], default: 'pending' },
  method: { type: String, default: 'bank_transfer' },
  bankDetails: { type: mongoose.Schema.Types.Mixed },
  reference: String,
  paidAt: Date,
  processedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  note: String,
  createdAt: { type: Date, default: Date.now },
}, { timestamps: true });

payoutSchema.index({ providerId: 1, createdAt: -1 });
payoutSchema.index({ status: 1 });

module.exports = mongoose.model('Payout', payoutSchema);
