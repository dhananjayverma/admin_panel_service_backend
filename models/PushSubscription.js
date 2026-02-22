const mongoose = require('mongoose');

const pushSubscriptionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider' },
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  subscriberType: { type: String, enum: ['user', 'provider', 'admin'], required: true },
  endpoint: { type: String, required: true },
  keys: {
    p256dh: { type: String, required: true },
    auth: { type: String, required: true },
  },
  device: { type: String, default: 'web' }, // web, android, ios
  userAgent: String,
  createdAt: { type: Date, default: Date.now },
  lastUsed: { type: Date, default: Date.now },
}, { timestamps: true });

pushSubscriptionSchema.index({ userId: 1 });
pushSubscriptionSchema.index({ providerId: 1 });
pushSubscriptionSchema.index({ adminId: 1 });
pushSubscriptionSchema.index({ endpoint: 1 }, { unique: true });

module.exports = mongoose.model('PushSubscription', pushSubscriptionSchema);
