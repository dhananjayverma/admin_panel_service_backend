const mongoose = require('mongoose');

const savedAddressSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  label: { type: String, default: 'Home' },
  address: String,
  village: String,
  district: String,
  state: String,
  pincode: String,
  lat: Number,
  lng: Number,
  isDefault: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
}, { timestamps: true });

savedAddressSchema.index({ userId: 1 });
module.exports = mongoose.model('SavedAddress', savedAddressSchema);
