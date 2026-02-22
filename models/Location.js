const mongoose = require('mongoose');

const locationSchema = new mongoose.Schema({
  state: { type: String, required: true },
  district: { type: String, required: true },
  tehsil: String,
  village: String,
  pincode: String,
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

// Compound index for area lookup
locationSchema.index({ state: 1, district: 1, tehsil: 1 });

module.exports = mongoose.model('Location', locationSchema);
