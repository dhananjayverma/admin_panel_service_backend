const mongoose = require('mongoose');

const messageLogSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider' },
  recipientType: { type: String, enum: ['user', 'provider'] },
  channel: { type: String, enum: ['sms', 'whatsapp', 'email'], required: true },
  templateId: { type: mongoose.Schema.Types.ObjectId, ref: 'SmsTemplate' },
  to: { type: String, required: true }, // phone or email
  content: { type: String, required: true },
  status: { type: String, enum: ['pending', 'sent', 'failed', 'delivered'], default: 'pending' },
  externalId: String, // provider message id
  errorMessage: String,
  sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  sentAt: { type: Date },
  bookingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking' },
  eventType: { type: String }, // e.g. 'booking_created', 'booking_assigned', 'booking_reminder'
  createdAt: { type: Date, default: Date.now },
}, { timestamps: true });

messageLogSchema.index({ userId: 1, createdAt: -1 });
messageLogSchema.index({ providerId: 1, createdAt: -1 });
messageLogSchema.index({ bookingId: 1 });
messageLogSchema.index({ sentAt: -1 });
messageLogSchema.index({ status: 1 });

module.exports = mongoose.model('MessageLog', messageLogSchema);
