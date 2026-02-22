const mongoose = require('mongoose');

const providerSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  serviceType: { 
    type: String, 
    enum: ['doctor', 'nurse', 'compounder', 'massage_therapist', 'physiotherapist', 'ambulance'],
    required: true 
  },
  specialization: [String], // e.g. Deep tissue, Thai, Sports for massage; Pain relief for physio
  gender: { type: String, enum: ['male', 'female', 'any'], default: 'any' },
  qualification: String,
  experience: String,
  documents: [{
    type: { type: String },
    url: String,
    originalName: String,
    status: { type: String, enum: ['pending', 'verified', 'rejected'], default: 'pending' },
    verifiedAt: Date,
    rejectedReason: String,
  }],
  verified: { type: Boolean, default: false },
  coverageAreas: [{
    state: String,
    district: String,
    tehsil: String,
    village: String,
    pincode: String
  }],
  zoneIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Zone' }],
  availability: {
    days: [Number], // 0=Sunday, 1=Monday, etc.
    slots: [{
      start: String,
      end: String
    }]
  },
  rating: { type: Number, default: 0 },
  totalBookings: { type: Number, default: 0 },
  online: { type: Boolean, default: false },
  lastSeenAt: { type: Date },
  autoAccept: { type: Boolean, default: false },
  emergencyAvailability: { type: Boolean, default: false },
  surgeAvailability: { type: Boolean, default: false },
  blockedDates: [{ type: Date }],
  suspended: { type: Boolean, default: false },
  trustScore: { type: Number, default: 100 },
  responseTimeAvgMs: { type: Number },
  grade: { type: String, enum: ['A', 'B', 'C'], default: 'B' },
  coverageRadiusKm: { type: Number, default: 25 },
  lastKnownLat: { type: Number },
  lastKnownLng: { type: Number },
  lastLocationAt: { type: Date },
  // GeoJSON for geospatial queries (synced from lastKnownLat/Lng). No default so new providers don't get invalid 2dsphere doc.
  location: {
    type: { type: String, enum: ['Point'] },
    coordinates: { type: [Number] }, // [lng, lat]
  },
  geoOverrideByAdmin: { type: Boolean, default: false },
  maxActiveBookings: { type: Number, default: 5 },
  maxBookingsPerDay: { type: Number, default: 20 },
  panicButtonUsedAt: { type: Date },
  completionRate: { type: Number },
  cancellationRate: { type: Number },
  introVideoUrl: { type: String },
  languagesSpoken: [String],
  // Doctor/clinic specific
  consultationFee: { type: Number, default: 0 },
  clinicAddress: { type: String },
  workingHoursDisplay: { type: String }, // e.g. "24/7" or "Mon–Fri 10 AM – 6 PM"
  createdAt: { type: Date, default: Date.now },
  deletedAt: { type: Date, default: null },
}, { timestamps: true });

providerSchema.index({ online: 1, verified: 1, serviceType: 1 });
// Prefer one provider per user; unique index would prevent duplicates but fails if duplicates already exist
providerSchema.index({ userId: 1 });
providerSchema.index({ location: '2dsphere' }, { sparse: true });
providerSchema.index({ serviceType: 1, verified: 1, suspended: 1, deletedAt: 1 });

module.exports = mongoose.model('Provider', providerSchema);
