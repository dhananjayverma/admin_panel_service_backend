const mongoose = require('mongoose');

const favoriteProviderSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider', required: true },
  createdAt: { type: Date, default: Date.now },
}, { timestamps: true });

favoriteProviderSchema.index({ userId: 1, providerId: 1 }, { unique: true });
favoriteProviderSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('FavoriteProvider', favoriteProviderSchema);
