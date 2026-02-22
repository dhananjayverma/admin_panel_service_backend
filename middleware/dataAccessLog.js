const DataAccessLog = require('../models/DataAccessLog');

function logDataAccess(resource, resourceIdKey = 'id') {
  return (req, res, next) => {
    const originalJson = res.json.bind(res);
    res.json = function (body) {
      if (res.statusCode < 400 && req.user) {
        const resourceId = req.params[resourceIdKey] || req.params.id;
        DataAccessLog.create({
          actorId: req.user._id,
          actorRole: req.user.role,
          resource,
          resourceId: resourceId || body?._id,
          action: req.method + ' ' + req.path,
          ip: req.ip || req.connection?.remoteAddress,
          userAgent: req.get('user-agent'),
        }).catch(() => {});
      }
      return originalJson(body);
    };
    next();
  };
}

module.exports = { logDataAccess };
