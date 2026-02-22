const mongoose = require('mongoose');

const serviceSchema = new mongoose.Schema({
  slug: { type: String, required: true, unique: true }, // doctor, nurse, massage_therapist, physiotherapist, ambulance
  name: { type: String, required: true },
  description: String,
  category: { type: String, enum: ['healthcare', 'therapy', 'wellness', 'emergency'], default: 'healthcare' },
  icon: String,
  // Pricing
  pricingType: { type: String, enum: ['fixed', 'dynamic', 'surge'], default: 'dynamic' },
  basePrice: { type: Number, default: 0 },
  perKmPrice: { type: Number, default: 0 },
  emergencySurcharge: { type: Number, default: 0 },
  surgeMultiplier: { type: Number, default: 1 },
  // Therapy/wellness
  durationMinutes: { type: Number, default: 60 }, // 30, 60, 90
  defaultDurations: [{ type: Number }], // [30, 60, 90]
  // Control
  active: { type: Boolean, default: true },
  sortOrder: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

serviceSchema.index({ active: 1, sortOrder: 1 });

module.exports = mongoose.model('Service', serviceSchema);
