const mongoose = require('mongoose');

const BOOKING_STATUSES = [
  'requested', 'broadcasting', 'matched', 'accepted', 'en_route', 'in_progress',
  'completed', 'cancelled', 'expired', 'disputed', 'refunded', 'closed',
  // legacy
  'pending', 'rejected',
];

const bookingSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  bookForMemberId: { type: mongoose.Schema.Types.ObjectId, ref: 'FamilyMember' },
  preferredProviderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider' },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider' },
  serviceType: {
    type: String,
    enum: ['doctor', 'nurse', 'compounder', 'ambulance', 'massage_therapist', 'physiotherapist'],
    required: true,
  },
  providerGenderPreference: { type: String, enum: ['male', 'female', 'any'], default: 'any' },
  durationMinutes: { type: Number, default: 60 },
  addOns: [{
    addOnId: { type: mongoose.Schema.Types.ObjectId, ref: 'ServiceAddOn' },
    name: String,
    price: { type: Number, default: 0 },
  }],
  location: {
    address: String,
    state: String,
    district: String,
    tehsil: String,
    village: String,
    pincode: String,
    lat: { type: Number },
    lng: { type: Number },
  },
  // For ambulance: destination hospital
  destination: {
    name: String,
    address: String,
    state: String,
    district: String,
    village: String,
    pincode: String,
    lat: { type: Number },
    lng: { type: Number },
  },
  providerLatLngAtAccept: { lat: Number, lng: Number },
  providerLatLngAtArrival: { lat: Number, lng: Number },
  providerLatLngAtComplete: { lat: Number, lng: Number },
  arrivedAt: { type: Date },
  deviceId: { type: String },
  slaResponseDueAt: { type: Date },
  escalatedAt: { type: Date },
  geoOverrideAtComplete: { type: Boolean, default: false },
  disputed: { type: Boolean, default: false },
  disputeReason: String,
  disputeEvidenceUrls: [String],
  disputeRaisedAt: Date,
  disputeRaisedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  date: Date,
  time: String,
  // Doctor queue/token
  doctorSlotId: { type: mongoose.Schema.Types.ObjectId, ref: 'DoctorSlot' },
  tokenNumber: { type: Number },
  queuePosition: { type: Number },
  estimatedWaitMinutes: { type: Number },
  status: {
    type: String,
    enum: BOOKING_STATUSES,
    default: 'pending',
  },
  isEmergency: { type: Boolean, default: false },
  requiresAmbulance: { type: Boolean, default: false },
  criticalPatientNotes: String,
  ambulanceDispatchedAt: Date,
  ambulanceDispatchedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  notes: String,
  reportUrls: [String],
  photoUrls: [String],
  visitNotes: String, // provider visit notes
  prescriptionUrl: String,
  treatmentPhotoUrls: [String],
  signatureUrl: String,
  followUpDate: Date,
  startOtp: String,
  startOtpAt: Date,
  completeOtp: String,
  completeOtpAt: Date,
  completeOtpVerifiedAt: Date,
  patientRatingByProvider: { type: Number, min: 1, max: 5 },
  timeline: [{
    status: String,
    at: { type: Date, default: Date.now },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    note: String,
  }],
  acceptedAt: Date,
  completedAt: Date,
  cancelledAt: Date,
  cancellationReason: String,
  rejectionReason: String, // provider rejected request
  rating: Number,
  feedback: String,
  amount: { type: Number, default: 0 },
  commission: { type: Number, default: 0 },
  paymentStatus: { type: String, enum: ['pending', 'paid', 'failed', 'refunded', 'cash'], default: 'pending' },
  razorpayOrderId: { type: String },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

bookingSchema.index({ userId: 1, createdAt: -1 });
bookingSchema.index({ providerId: 1, createdAt: -1 });
bookingSchema.index({ status: 1, createdAt: -1 });
bookingSchema.index({ date: 1, status: 1 });

module.exports = mongoose.model('Booking', bookingSchema);
module.exports.BOOKING_STATUSES = BOOKING_STATUSES;
