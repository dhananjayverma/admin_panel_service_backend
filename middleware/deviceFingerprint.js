function deviceFingerprint(req, res, next) {
  const fingerprint = req.headers['x-device-id'] || req.headers['x-fingerprint'] || req.body?.deviceId;
  if (fingerprint) req.deviceId = String(fingerprint).slice(0, 128);
  next();
}

module.exports = { deviceFingerprint };
