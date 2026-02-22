const mongoose = require('mongoose');

const incidentSchema = new mongoose.Schema({
  bookingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking' },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider' },
  reportedBy: { type: String, enum: ['user', 'provider', 'admin'], required: true },
  type: { type: String, enum: ['panic', 'safety', 'unsafe_location', 'dispute', 'fraud', 'no_show', 'delay', 'safety_concern', 'ambulance_requested', 'other'], required: true },
  description: String,
  location: { lat: Number, lng: Number },
  status: { type: String, enum: ['open', 'acknowledged', 'resolved'], default: 'open' },
  resolvedAt: Date,
  resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  createdAt: { type: Date, default: Date.now },
}, { timestamps: true });

incidentSchema.index({ status: 1, createdAt: -1 });
incidentSchema.index({ bookingId: 1 });

module.exports = mongoose.model('IncidentReport', incidentSchema);
