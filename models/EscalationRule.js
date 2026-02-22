const mongoose = require('mongoose');

const escalationRuleSchema = new mongoose.Schema({
  name: { type: String, required: true },
  trigger: {
    type: String,
    enum: ['sla_breach', 'unassigned_timeout', 'complaint_unresolved', 'incident_created', 'panic_alert'],
    required: true,
  },
  triggerMinutes: { type: Number, default: 0 },
  notifyRoles: [{ type: String }], // admin roles to notify
  notifyChannels: [{ type: String, enum: ['push', 'sms', 'whatsapp'] }],
  templateId: { type: mongoose.Schema.Types.ObjectId, ref: 'SmsTemplate' },
  active: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

escalationRuleSchema.index({ active: 1 });

module.exports = mongoose.model('EscalationRule', escalationRuleSchema);
