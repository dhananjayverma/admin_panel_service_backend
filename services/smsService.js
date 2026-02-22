/**
 * Generic SMS sending (Twilio / MSG91). Use for booking confirmations, alerts, etc.
 * OTP continues to use otpService.
 */

async function sendSms(mobile, message) {
  const mobileNorm = String(mobile || '').replace(/\D/g, '').slice(-10);
  if (mobileNorm.length !== 10) return { ok: false, error: 'Invalid mobile' };

  // Twilio
  if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) {
    try {
      const client = require('twilio')(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
      const tw = await client.messages.create({
        body: message,
        from: process.env.TWILIO_PHONE_NUMBER,
        to: `+91${mobileNorm}`,
      });
      return { ok: true, externalId: tw.sid };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  // MSG91 (transactional – use same auth; template may differ per use case)
  if (process.env.MSG91_AUTH_KEY) {
    try {
      const res = await fetch('https://api.msg91.com/api/v2/sendsms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sender: process.env.MSG91_SENDER_ID || 'BOOKNG',
          route: '4',
          country: '91',
          sms: [{ message, to: [`91${mobileNorm}`] }],
          authkey: process.env.MSG91_AUTH_KEY,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && (data.type === 'success' || data.request_id)) {
        return { ok: true, externalId: data.request_id };
      }
      return { ok: false, error: data.message || data.description || res.statusText };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  return { ok: false, error: 'SMS not configured (set TWILIO_* or MSG91_AUTH_KEY)' };
}

module.exports = { sendSms };
