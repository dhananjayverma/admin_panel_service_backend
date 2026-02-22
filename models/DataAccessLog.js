const mongoose = require('mongoose');

const dataAccessLogSchema = new mongoose.Schema({
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  actorRole: String,
  resource: { type: String, required: true },
  resourceId: mongoose.Schema.Types.Mixed,
  action: { type: String, required: true },
  ip: String,
  userAgent: String,
  createdAt: { type: Date, default: Date.now },
}, { timestamps: true });

dataAccessLogSchema.index({ resource: 1, resourceId: 1, createdAt: -1 });
dataAccessLogSchema.index({ actorId: 1, createdAt: -1 });
module.exports = mongoose.model('DataAccessLog', dataAccessLogSchema);
