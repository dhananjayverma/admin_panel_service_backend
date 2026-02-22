const mongoose = require('mongoose');

const walletSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider' },
  ownerType: { type: String, enum: ['user', 'provider'], required: true },
  balance: { type: Number, default: 0 },
  currency: { type: String, default: 'INR' },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

walletSchema.index({ userId: 1 }, { sparse: true });
walletSchema.index({ providerId: 1 }, { sparse: true });

module.exports = mongoose.model('Wallet', walletSchema);
