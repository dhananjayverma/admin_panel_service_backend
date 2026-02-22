const mongoose = require('mongoose');

const reminderRuleSchema = new mongoose.Schema({
  name: { type: String, required: true },
  trigger: {
    type: String,
    enum: ['booking_created', 'booking_accepted', 'hours_before_visit', 'hours_after_created'],
    required: true,
  },
  triggerHours: { type: Number, default: 0 }, // for hours_before_visit, hours_after_created
  templateId: { type: mongoose.Schema.Types.ObjectId, ref: 'SmsTemplate' },
  channel: { type: String, enum: ['sms', 'whatsapp', 'email'], default: 'sms' },
  recipientTypes: [{ type: String, enum: ['user', 'provider'] }],
  active: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

reminderRuleSchema.index({ active: 1, trigger: 1 });

module.exports = mongoose.model('ReminderRule', reminderRuleSchema);
