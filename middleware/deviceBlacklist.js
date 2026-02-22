const DeviceBlacklist = require('../models/DeviceBlacklist');

async function checkDeviceBlacklist(req, res, next) {
  const deviceId = req.deviceId || req.headers['x-device-id'] || req.body?.deviceId;
  if (!deviceId) return next();
  try {
    const blocked = await DeviceBlacklist.findOne({ deviceId: String(deviceId).slice(0, 128) });
    if (blocked) {
      return res.status(403).json({ message: 'Access denied. Device is not allowed.' });
    }
  } catch (e) {}
  next();
}

module.exports = { checkDeviceBlacklist };
