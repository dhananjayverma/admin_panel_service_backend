const mongoose = require('mongoose');

const zoneSchema = new mongoose.Schema({
  name: { type: String, required: true },
  cityId: { type: mongoose.Schema.Types.ObjectId, ref: 'City' },
  state: String,
  district: String,
  isActive: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

zoneSchema.index({ cityId: 1 });
zoneSchema.index({ isActive: 1 });

module.exports = mongoose.model('Zone', zoneSchema);
