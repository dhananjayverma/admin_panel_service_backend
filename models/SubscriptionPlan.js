const mongoose = require('mongoose');

const subscriptionPlanSchema = new mongoose.Schema({
  name: { type: String, required: true },
  slug: { type: String, unique: true },
  description: String,
  type: { type: String, enum: ['elderly_care', 'monthly_visit', 'custom'], default: 'monthly_visit' },
  visitsPerMonth: { type: Number, default: 4 },
  serviceTypes: [{ type: String }],
  priceMonthly: { type: Number, required: true },
  active: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

module.exports = mongoose.model('SubscriptionPlan', subscriptionPlanSchema);
