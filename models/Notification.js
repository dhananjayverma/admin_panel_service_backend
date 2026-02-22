const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider' },
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  recipientType: { type: String, enum: ['user', 'provider', 'admin'], required: true },
  type: {
    type: String,
    enum: [
      'booking_created', 'booking_accepted', 'booking_rejected', 'booking_completed',
      'booking_cancelled', 'booking_reminder', 'provider_assigned', 'emergency_alert',
      'complaint_update', 'system', 'promo', 'sla_breach', 'panic_alert', 'risk_suspend'
    ],
    required: true,
  },
  title: { type: String, required: true },
  body: { type: String, default: '' },
  data: { type: mongoose.Schema.Types.Mixed }, // payload for deep link / bookingId etc.
  read: { type: Boolean, default: false },
  readAt: Date,
  sentPush: { type: Boolean, default: false },
  sentSms: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
}, { timestamps: true });

notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ providerId: 1, createdAt: -1 });
notificationSchema.index({ recipientType: 1, adminId: 1, createdAt: -1 });

module.exports = mongoose.model('Notification', notificationSchema);
