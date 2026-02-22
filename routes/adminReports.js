const express = require('express');
const Booking = require('../models/Booking');
const Provider = require('../models/Provider');
const { requirePermission } = require('../middleware/auth');
const { PERMISSIONS } = require('../constants/permissions');

const router = express.Router();

router.get('/daily-bookings', requirePermission(PERMISSIONS.REPORTS_VIEW), async (req, res) => {
  const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 30));
  const start = new Date();
  start.setDate(start.getDate() - days);
  const daily = await Booking.aggregate([
    { $match: { createdAt: { $gte: start } } },
    { $addFields: { day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } } } },
    { $group: { _id: '$day', total: { $sum: 1 }, completed: { $sum: { $cond: [{ $in: ['$status', ['completed', 'closed']] }, 1, 0] } } } },
    { $sort: { _id: 1 } },
  ]);
  res.json({ daily, days });
});

router.get('/provider-performance', requirePermission(PERMISSIONS.REPORTS_VIEW), async (req, res) => {
  const days = Math.min(365, Math.max(1, parseInt(req.query.days, 10) || 30));
  const start = new Date();
  start.setDate(start.getDate() - days);
  const perf = await Provider.aggregate([
    { $match: { verified: true } },
    { $lookup: { from: 'bookings', localField: '_id', foreignField: 'providerId', as: 'bookings' } },
    { $addFields: { bookings: { $filter: { input: '$bookings', as: 'b', cond: { $gte: ['$$b.createdAt', start] } } } } },
    { $addFields: { completed: { $size: { $filter: { input: '$bookings', as: 'b', cond: { $in: ['$$b.status', ['completed', 'closed']] } } } } } },
    { $project: { bookings: 0 } },
    { $lookup: { from: 'users', localField: 'userId', foreignField: '_id', as: 'user' } },
    { $unwind: '$user' },
    { $project: { name: '$user.name', mobile: '$user.mobile', serviceType: 1, completed: 1, rating: 1 } },
    { $sort: { completed: -1 } },
    { $limit: 100 },
  ]);
  res.json({ perf, days });
});

router.get('/revenue-summary', requirePermission(PERMISSIONS.REPORTS_VIEW), async (req, res) => {
  const days = Math.min(365, Math.max(1, parseInt(req.query.days, 10) || 30));
  const start = new Date();
  start.setDate(start.getDate() - days);
  const byDay = await Booking.aggregate([
    { $match: { status: { $in: ['completed', 'closed'] }, completedAt: { $gte: start } } },
    { $addFields: { day: { $dateToString: { format: '%Y-%m-%d', date: '$completedAt' } } } },
    { $group: { _id: '$day', revenue: { $sum: '$amount' }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]);
  const total = byDay.reduce((s, d) => s + d.revenue, 0);
  res.json({ byDay, total, days });
});

router.get('/export', requirePermission(PERMISSIONS.REPORTS_EXPORT), async (req, res) => {
  const { type, days = 30 } = req.query;
  const d = Math.min(90, Math.max(1, parseInt(days, 10)));
  const start = new Date();
  start.setDate(start.getDate() - d);

  let header, rows;
  if (type === 'bookings') {
    const bookings = await Booking.find({ createdAt: { $gte: start } })
      .populate('userId', 'name mobile')
      .populate({ path: 'providerId', populate: { path: 'userId', select: 'name mobile' } })
      .sort({ createdAt: -1 })
      .limit(5000)
      .lean();
    header = 'Date,User,Mobile,Provider,Service,Status,Amount,District\n';
    rows = bookings.map((b) => {
      const u = b.userId || {};
      const p = b.providerId?.userId || {};
      return `"${(b.createdAt || '').toString().slice(0, 19)}","${(u.name || '').replace(/"/g, '""')}",${u.mobile || ''},"${(p.name || '').replace(/"/g, '""')}",${b.serviceType || ''},${b.status || ''},${b.amount || 0},"${(b.location?.district || '').replace(/"/g, '""')}"`;
    }).join('\n');
  } else if (type === 'providers') {
    const providers = await Provider.find()
      .populate('userId', 'name mobile')
      .sort({ createdAt: -1 })
      .limit(2000)
      .lean();
    header = 'Name,Mobile,Service,Verified,Rating,Created\n';
    rows = providers.map((p) => {
      const u = p.userId || {};
      return `"${(u.name || '').replace(/"/g, '""')}",${u.mobile || ''},${p.serviceType || ''},${p.verified ? 'Yes' : 'No'},${p.rating || ''},"${(p.createdAt || '').toString().slice(0, 19)}"`;
    }).join('\n');
  } else {
    header = 'Date,Revenue,Bookings\n';
    const byDay = await Booking.aggregate([
      { $match: { status: { $in: ['completed', 'closed'] }, completedAt: { $gte: start } } },
      { $addFields: { day: { $dateToString: { format: '%Y-%m-%d', date: '$completedAt' } } } },
      { $group: { _id: '$day', revenue: { $sum: '$amount' }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]);
    rows = byDay.map((day) => `"${day._id}",${day.revenue},${day.count}`).join('\n');
  }

  const ext = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
  res.setHeader('Content-Type', ext === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename=report-${type || 'revenue'}.${ext}`);
  res.send(header + rows);
});

module.exports = router;
