const express = require('express');
const User = require('../models/User');
const Provider = require('../models/Provider');
const SmsTemplate = require('../models/SmsTemplate');
const ReminderRule = require('../models/ReminderRule');
const MessageLog = require('../models/MessageLog');
const EscalationRule = require('../models/EscalationRule');
const { requirePermission } = require('../middleware/auth');
const { logActivity } = require('../middleware/activityLog');
const { PERMISSIONS } = require('../constants/permissions');

const router = express.Router();

router.get('/sms-templates', requirePermission(PERMISSIONS.NOTIFICATIONS_VIEW), async (req, res) => {
  const { channel } = req.query;
  const filter = {};
  if (channel) filter.channel = channel;
  const templates = await SmsTemplate.find(filter).sort({ createdAt: -1 }).lean();
  res.json(templates);
});

router.post('/sms-templates', requirePermission(PERMISSIONS.NOTIFICATIONS_EDIT), logActivity('CREATE', 'sms_template'), async (req, res) => {
  const doc = await SmsTemplate.create({ ...req.body, createdBy: req.user._id });
  res.status(201).json(doc);
});

router.patch('/sms-templates/:id', requirePermission(PERMISSIONS.NOTIFICATIONS_EDIT), logActivity('UPDATE', 'sms_template'), async (req, res) => {
  const doc = await SmsTemplate.findByIdAndUpdate(req.params.id, { ...req.body, updatedAt: new Date() }, { new: true });
  if (!doc) return res.status(404).json({ message: 'Not found' });
  res.json(doc);
});

router.delete('/sms-templates/:id', requirePermission(PERMISSIONS.NOTIFICATIONS_EDIT), logActivity('DELETE', 'sms_template'), async (req, res) => {
  await SmsTemplate.findByIdAndDelete(req.params.id);
  res.json({ message: 'Deleted' });
});

router.get('/reminder-rules', requirePermission(PERMISSIONS.NOTIFICATIONS_VIEW), async (req, res) => {
  const rules = await ReminderRule.find().populate('templateId', 'name channel').sort({ createdAt: -1 }).lean();
  res.json(rules);
});

router.post('/reminder-rules', requirePermission(PERMISSIONS.NOTIFICATIONS_EDIT), logActivity('CREATE', 'reminder_rule'), async (req, res) => {
  const doc = await ReminderRule.create({ ...req.body, createdBy: req.user._id });
  res.status(201).json(doc);
});

router.patch('/reminder-rules/:id', requirePermission(PERMISSIONS.NOTIFICATIONS_EDIT), logActivity('UPDATE', 'reminder_rule'), async (req, res) => {
  const doc = await ReminderRule.findByIdAndUpdate(req.params.id, { ...req.body, updatedAt: new Date() }, { new: true });
  if (!doc) return res.status(404).json({ message: 'Not found' });
  res.json(doc);
});

router.delete('/reminder-rules/:id', requirePermission(PERMISSIONS.NOTIFICATIONS_EDIT), logActivity('DELETE', 'reminder_rule'), async (req, res) => {
  await ReminderRule.findByIdAndDelete(req.params.id);
  res.json({ message: 'Deleted' });
});

router.get('/escalation-rules', requirePermission(PERMISSIONS.NOTIFICATIONS_VIEW), async (req, res) => {
  const rules = await EscalationRule.find().populate('templateId', 'name content').sort({ createdAt: -1 }).lean();
  res.json(rules);
});

router.post('/escalation-rules', requirePermission(PERMISSIONS.NOTIFICATIONS_EDIT), logActivity('CREATE', 'escalation_rule'), async (req, res) => {
  const doc = await EscalationRule.create({ ...req.body, createdBy: req.user._id });
  res.status(201).json(doc);
});

router.patch('/escalation-rules/:id', requirePermission(PERMISSIONS.NOTIFICATIONS_EDIT), logActivity('UPDATE', 'escalation_rule'), async (req, res) => {
  const doc = await EscalationRule.findByIdAndUpdate(req.params.id, { ...req.body, updatedAt: new Date() }, { new: true });
  if (!doc) return res.status(404).json({ message: 'Not found' });
  res.json(doc);
});

router.delete('/escalation-rules/:id', requirePermission(PERMISSIONS.NOTIFICATIONS_EDIT), logActivity('DELETE', 'escalation_rule'), async (req, res) => {
  await EscalationRule.findByIdAndDelete(req.params.id);
  res.json({ message: 'Deleted' });
});

router.get('/message-logs', requirePermission(PERMISSIONS.NOTIFICATIONS_VIEW), async (req, res) => {
  const { page = 1, limit = 50, channel, status, bookingId } = req.query;
  const filter = {};
  if (channel) filter.channel = channel;
  if (status) filter.status = status;
  if (bookingId) filter.bookingId = bookingId;
  const skip = (Math.max(1, parseInt(page, 10)) - 1) * Math.min(100, parseInt(limit, 10) || 50);
  const [logs, total] = await Promise.all([
    MessageLog.find(filter).populate('templateId', 'name').populate('sentBy', 'name').sort({ createdAt: -1 }).skip(skip).limit(parseInt(limit, 10) || 50).lean(),
    MessageLog.countDocuments(filter),
  ]);
  res.json({ logs, total });
});

router.post('/send', requirePermission(PERMISSIONS.NOTIFICATIONS_EDIT), logActivity('SEND', 'notification'), async (req, res) => {
  const { recipientIds, recipientType, channel, templateId, content, subject } = req.body;
  if (!recipientIds?.length || !recipientType || !channel) {
    return res.status(400).json({ message: 'recipientIds, recipientType, channel required' });
  }
  const message = content || (templateId ? (await SmsTemplate.findById(templateId).select('content').lean())?.content : null);
  if (!message) return res.status(400).json({ message: 'content or templateId required' });

  let recipients = [];
  if (recipientType === 'user') {
    recipients = await User.find({ _id: { $in: recipientIds }, role: 'user' }).select('name mobile email').lean();
    recipients = recipients.map((u) => ({ userId: u._id, providerId: null, name: u.name, mobile: u.mobile, email: u.email }));
  } else {
    const providers = await Provider.find({ _id: { $in: recipientIds } }).populate('userId', 'name mobile email').lean();
    recipients = providers.map((p) => ({ userId: p.userId?._id, providerId: p._id, name: p.userId?.name, mobile: p.userId?.mobile, email: p.userId?.email }));
  }

  const isEmail = channel === 'email';
  const getTo = (r) => (isEmail ? (r.email || r.mobile) : (r.mobile || r.email)) || '';

  const logs = [];
  for (const r of recipients) {
    const to = getTo(r);
    if (!to) continue;
    let status = 'sent';
    let errorMessage;
    if (isEmail) {
      const { sendEmail } = require('../services/emailService');
      const result = await sendEmail(to, subject || 'Notification', message.replace(/\n/g, '<br>'));
      if (!result.ok) {
        status = 'failed';
        errorMessage = result.error;
      }
    }
    const log = await MessageLog.create({
      userId: r.userId,
      providerId: r.providerId,
      recipientType,
      channel,
      templateId: templateId || undefined,
      to,
      content: message.replace(/\{\{name\}\}/g, r.name || 'User').replace(/\{\{mobile\}\}/g, r.mobile || '').replace(/\{\{email\}\}/g, r.email || ''),
      status,
      errorMessage,
      sentBy: req.user._id,
      sentAt: new Date(),
    });
    logs.push(log);
  }
  res.json({ message: `Queued ${logs.length} messages`, count: logs.length, logs });
});

module.exports = router;
