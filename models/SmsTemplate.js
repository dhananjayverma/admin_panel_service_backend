const mongoose = require('mongoose');

const smsTemplateSchema = new mongoose.Schema({
  name: { type: String, required: true },
  channel: { type: String, enum: ['sms', 'whatsapp', 'email'], default: 'sms' },
  content: { type: String, required: true },
  variables: [{ type: String }], // e.g. {{name}}, {{bookingId}}
  active: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

smsTemplateSchema.index({ channel: 1, active: 1 });

module.exports = mongoose.model('SmsTemplate', smsTemplateSchema);
