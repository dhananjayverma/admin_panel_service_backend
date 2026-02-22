const mongoose = require('mongoose');

const systemConfigSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  value: { type: mongoose.Schema.Types.Mixed, required: true },
  description: String,
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

// Default keys: booking_timeout_mins, emergency_priority_enabled, cancellation_policy,
// max_radius_km, notification_templates, commission_rate, surge_pricing_rules, etc.
module.exports = mongoose.model('SystemConfig', systemConfigSchema);
