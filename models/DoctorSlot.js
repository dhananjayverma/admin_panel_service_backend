const mongoose = require('mongoose');

/**
 * Doctor clinic slot for queue/token-based booking.
 * Each slot has a date, time range, and max capacity (tokens).
 */
const doctorSlotSchema = new mongoose.Schema({
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider', required: true },
  date: { type: Date, required: true },
  startTime: { type: String, required: true }, // e.g. "10:00"
  endTime: { type: String, required: true },   // e.g. "14:00"
  maxTokens: { type: Number, default: 10 },
  durationPerPatientMinutes: { type: Number, default: 15 },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

doctorSlotSchema.index({ providerId: 1, date: 1 });
doctorSlotSchema.index({ providerId: 1, date: 1, startTime: 1 }, { unique: true });

module.exports = mongoose.model('DoctorSlot', doctorSlotSchema);
