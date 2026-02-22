const mongoose = require('mongoose');

const bannerSchema = new mongoose.Schema({
  title: String,
  imageUrl: { type: String, required: true },
  linkUrl: String,
  sortOrder: { type: Number, default: 0 },
  active: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

bannerSchema.index({ active: 1, sortOrder: 1 });

module.exports = mongoose.model('Banner', bannerSchema);
