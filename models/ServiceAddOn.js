const mongoose = require('mongoose');

const serviceAddOnSchema = new mongoose.Schema({
  serviceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Service', required: true },
  name: { type: String, required: true },
  description: String,
  price: { type: Number, default: 0 },
  durationMinutes: { type: Number, default: 0 },
  active: { type: Boolean, default: true },
  sortOrder: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

serviceAddOnSchema.index({ serviceId: 1, active: 1 });

module.exports = mongoose.model('ServiceAddOn', serviceAddOnSchema);
