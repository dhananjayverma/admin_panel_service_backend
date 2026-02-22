const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { getPermissionsForRole } = require('../constants/permissions');
const { isProviderRole } = require('../constants/roles');

exports.protect = async (req, res, next) => {
  let token;
  if (req.headers.authorization?.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  }
  if (!token) {
    return res.status(401).json({ message: 'Not authorized' });
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'default-secret');
    req.user = await User.findById(decoded.id).select('-password');
    if (!req.user) return res.status(401).json({ message: 'User not found' });
    if (req.user.tokenRevokedBefore && decoded.iat * 1000 < new Date(req.user.tokenRevokedBefore).getTime()) {
      return res.status(401).json({ message: 'Session revoked. Please log in again.' });
    }
    if (req.user.role === 'admin' && req.user.adminRole) {
      req.user.permissions = getPermissionsForRole(req.user.adminRole);
    }
    next();
  } catch (error) {
    res.status(401).json({ message: 'Not authorized' });
  }
};

exports.adminOnly = (req, res, next) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ message: 'Admin access required' });
  }
  if (!req.user.permissions) {
    req.user.permissions = getPermissionsForRole(req.user.adminRole || 'ops_admin');
  }
  next();
};

exports.requirePermission = (permission) => (req, res, next) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ message: 'Admin access required' });
  }
  const perms = req.user.permissions || getPermissionsForRole(req.user.adminRole || 'ops_admin');
  if (!perms.includes(permission) && !perms.includes('*')) {
    return res.status(403).json({ message: 'Permission denied' });
  }
  next();
};

exports.providerOnly = (req, res, next) => {
  if (!req.user || !isProviderRole(req.user.role)) {
    return res.status(403).json({ message: 'Provider access required' });
  }
  next();
};
