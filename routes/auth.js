const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Provider = require('../models/Provider');
const { protect } = require('../middleware/auth');
const { getPermissionsForRole } = require('../constants/permissions');
const { isProviderRole } = require('../constants/roles');
const { sendOtp, verifyOtp } = require('../services/otpService');

function buildAuthPayload(user, ProviderProfile) {
  // Show service selection only when user has not chosen yet. Once they have a provider role or profile, go straight to portal.
  const showRoleSelection = user.role === 'user' && !ProviderProfile;
  const payload = {
    _id: user._id,
    name: user.name,
    mobile: user.mobile,
    role: user.role,
    providerProfile: ProviderProfile || null,
    token: generateToken(user._id),
    showRoleSelection,
  };
  if (ProviderProfile) {
    const blocked = !!(user.blocked || user.status === 'blocked' || ProviderProfile.suspended || ProviderProfile.deletedAt);
    payload.providerStatus = blocked ? 'blocked' : (ProviderProfile.verified ? 'active' : 'pending');
  } else if (isProviderRole(user.role)) {
    payload.providerStatus = 'pending';
  }
  if (user.role === 'admin') {
    payload.adminRole = user.adminRole || 'ops_admin';
    payload.permissions = getPermissionsForRole(user.adminRole || 'ops_admin');
  }
  return payload;
}

const router = express.Router();

const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET || 'default-secret', {
    expiresIn: '30d'
  });
};

const normalizeMobile = (mobile) => {
  return String(mobile).replace(/\D/g, '').slice(-10);
};

router.post('/register', async (req, res) => {
  try {
    const { name, mobile, password, role } = req.body;
    if (!name || !mobile) {
      return res.status(400).json({ message: 'Name and mobile required' });
    }
    const mobileNorm = normalizeMobile(mobile);
    if (mobileNorm.length !== 10) {
      return res.status(400).json({ message: 'Enter valid 10-digit mobile number' });
    }
    const exists = await User.findOne({ mobile: mobileNorm });
    if (exists) {
      return res.status(400).json({ message: 'Mobile already registered' });
    }
    const user = await User.create({
      name,
      mobile: mobileNorm,
      password: password || mobileNorm.slice(-4),
      role: role || 'user'
    });
    const ProviderProfile = await Provider.findOne({ userId: user._id }).sort({ createdAt: -1 });
    const payload = buildAuthPayload(user, ProviderProfile);
    res.status(201).json(payload);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { mobile, email, password } = req.body;
    const loginId = email || mobile;
    if (!loginId) {
      return res.status(400).json({ message: 'Mobile or email required' });
    }
    const isEmail = String(loginId).includes('@');
    const user = isEmail
      ? await User.findOne({ email: String(loginId).trim().toLowerCase() })
      : await User.findOne({ mobile: normalizeMobile(loginId) });
    if (!user) {
      return res.status(400).json({ message: 'Invalid credentials' });
    }
    const passToCheck = password || (user.mobile ? user.mobile.slice(-4) : '');
    if (user.password) {
      const match = await bcrypt.compare(passToCheck, user.password);
      if (!match) {
        return res.status(400).json({ message: 'Invalid mobile or password' });
      }
    }
    const ProviderProfile = await Provider.findOne({ userId: user._id }).sort({ createdAt: -1 });
    const payload = buildAuthPayload(user, ProviderProfile);
    res.json(payload);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

/** POST /auth/select-provider-role - First-time role selection (Doctor, Nurse, etc.). Only when role === 'user'. */
router.post('/select-provider-role', protect, async (req, res) => {
  let step = '';
  try {
    const { role } = req.body;
    const { PROVIDER_SERVICE_ROLES } = require('../constants/roles');
    if (!role || !PROVIDER_SERVICE_ROLES.includes(role)) {
      return res.status(400).json({ message: 'Valid role required: doctor, nurse, compounder, massage_therapist, physiotherapist, ambulance' });
    }
    step = 'findUser';
    const user = await User.findById(req.user._id).lean();
    if (!user) return res.status(401).json({ message: 'Not authorized' });
    if (user.role !== 'user') {
      return res.status(400).json({ message: 'Role already selected. Contact admin to change provider type.' });
    }
    step = 'findExisting';
    const existing = await Provider.findOne({ userId: user._id }).sort({ createdAt: -1 });
    if (existing) {
      return res.status(400).json({ message: 'Provider profile already exists. Contact admin to change.' });
    }
    step = 'createProvider';
    const providerDoc = await Provider.create({
      userId: user._id,
      serviceType: role,
      verified: false,
    });
    step = 'updateUser';
    await User.findByIdAndUpdate(user._id, { $set: { role } });
    step = 'buildPayload';
    const userForPayload = { _id: user._id, name: user.name, mobile: user.mobile, role, blocked: user.blocked, status: user.status };
    const providerPlain = providerDoc ? {
      _id: providerDoc._id,
      userId: providerDoc.userId,
      serviceType: providerDoc.serviceType,
      verified: !!providerDoc.verified,
      suspended: !!providerDoc.suspended,
      deletedAt: providerDoc.deletedAt || null,
    } : null;
    const payload = buildAuthPayload(userForPayload, providerPlain);
    step = 'send';
    res.status(201).json(payload);
  } catch (error) {
    console.error('select-provider-role error at', step, error);
    if (error && error.code === 11000) {
      return res.status(400).json({ message: 'Provider profile already exists. Contact admin to change.' });
    }
    const message = (error && error.message) ? String(error.message) : 'Server error';
    try {
      res.status(500).json({ message: step ? `[${step}] ${message}` : message });
    } catch (e) {
      res.status(500).send(step ? `[${step}] ${message}` : message);
    }
  }
});

router.post('/send-otp', async (req, res) => {
  try {
    const { mobile } = req.body;
    const mobileNorm = String(mobile || '').replace(/\D/g, '').slice(-10);
    if (mobileNorm.length !== 10) return res.status(400).json({ message: 'Enter valid 10-digit mobile number' });
    const result = await sendOtp(mobileNorm);
    res.json({ success: true, message: 'OTP sent', devOtp: result.devOtp });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/verify-otp', async (req, res) => {
  try {
    const { mobile, otp } = req.body;
    const mobileNorm = String(mobile || '').replace(/\D/g, '').slice(-10);
    if (mobileNorm.length !== 10 || !otp) return res.status(400).json({ message: 'Mobile and OTP required' });
    const valid = verifyOtp(mobileNorm, otp);
    if (!valid) return res.status(400).json({ message: 'Invalid or expired OTP' });
    let user = await User.findOne({ mobile: mobileNorm });
    if (!user) {
      user = await User.create({ name: 'User', mobile: mobileNorm, role: 'user' });
    }
    const ProviderProfile = await Provider.findOne({ userId: user._id }).sort({ createdAt: -1 });
    const payload = buildAuthPayload(user, ProviderProfile);
    res.json(payload);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.get('/me', protect, async (req, res) => {
  const providerProfile = isProviderRole(req.user.role)
    ? await Provider.findOne({ userId: req.user._id }).sort({ createdAt: -1 })
    : null;
  const me = { ...req.user.toObject(), providerProfile };
  me.showRoleSelection = req.user.role === 'user' && !providerProfile;
  if (providerProfile) {
    const blocked = !!(req.user.blocked || req.user.status === 'blocked' || providerProfile.suspended || providerProfile.deletedAt);
    me.providerStatus = blocked ? 'blocked' : (providerProfile.verified ? 'active' : 'pending');
  }
  if (req.user.role === 'admin') {
    me.permissions = req.user.permissions || getPermissionsForRole(req.user.adminRole || 'ops_admin');
  }
  res.json(me);
});

module.exports = router;
