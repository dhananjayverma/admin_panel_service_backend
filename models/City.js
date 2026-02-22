const mongoose = require('mongoose');

const citySchema = new mongoose.Schema({
  name: { type: String, required: true },
  state: String,
  isActive: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

citySchema.index({ name: 1, state: 1 });
citySchema.index({ isActive: 1 });

module.exports = mongoose.model('City', citySchema);
