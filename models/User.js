const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  mobile: { type: String, required: true, unique: true },
  password: { type: String, required: false },
  role: {
    type: String,
    enum: ['user', 'admin', 'provider', 'doctor', 'nurse', 'compounder', 'massage_therapist', 'physiotherapist', 'ambulance'],
    default: 'user',
  },
  status: { type: String, enum: ['active', 'pending', 'blocked'], default: 'active' },
  email: { type: String, sparse: true },
  adminRole: {
    type: String,
    enum: ['super_admin', 'ops_admin', 'support_admin', 'regional_admin', 'finance_admin', 'compliance_admin'],
    default: 'ops_admin',
  },
  fraudFlagged: { type: Boolean, default: false },
  blacklisted: { type: Boolean, default: false },
  blocked: { type: Boolean, default: false },
  deletedAt: { type: Date, default: null },
  location: {
    state: String,
    district: String,
    tehsil: String,
    village: String,
    pincode: String
  },
  avatar: { type: String }, // profile photo URL
  tokenRevokedBefore: { type: Date },
  emergencyContact: String,
  createdAt: { type: Date, default: Date.now }
}, { timestamps: true });

userSchema.pre('save', async function(next) {
  if (this.isModified('password') && this.password) {
    this.password = await bcrypt.hash(this.password, 10);
  }
  next();
});

module.exports = mongoose.model('User', userSchema);
