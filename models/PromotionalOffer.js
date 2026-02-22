const mongoose = require('mongoose');

const promotionalOfferSchema = new mongoose.Schema({
  title: { type: String, required: true },
  description: String,
  code: { type: String, trim: true },
  discountType: { type: String, enum: ['percent', 'fixed'], default: 'percent' },
  discountValue: { type: Number, default: 0 },
  minBookingAmount: { type: Number, default: 0 },
  validFrom: { type: Date },
  validTo: { type: Date },
  active: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

promotionalOfferSchema.index({ active: 1, validFrom: 1, validTo: 1 });

module.exports = mongoose.model('PromotionalOffer', promotionalOfferSchema);
