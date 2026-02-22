const ActivityLog = require('../models/ActivityLog');

function logActivity(action, resource) {
  return (req, res, next) => {
    const run = () => {
      if (req.user?.role === 'admin' && req.user._id && res.statusCode < 400) {
        ActivityLog.create({
          adminId: req.user._id,
          action,
          resource,
          resourceId: req.params?.id || null,
          details: req.body ? { ...req.body } : null,
          ip: req.ip || req.connection?.remoteAddress,
          userAgent: req.get('user-agent'),
        }).catch(() => {});
      }
    };
    res.on('finish', run);
    next();
  };
}

module.exports = { logActivity };
