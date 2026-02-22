const express = require('express');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const UserSubscription = require('../models/UserSubscription');
const { protect } = require('../middleware/auth');

const router = express.Router();

router.get('/plans', async (req, res) => {
  try {
    const plans = await SubscriptionPlan.find({ active: true }).lean();
    res.json(plans);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

router.get('/my', protect, async (req, res) => {
  try {
    const subs = await UserSubscription.find({ userId: req.user._id })
      .populate('planId')
      .sort({ createdAt: -1 })
      .lean();
    res.json(subs);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

router.post('/subscribe', protect, async (req, res) => {
  try {
    const { planId } = req.body;
    if (!planId) return res.status(400).json({ message: 'planId required' });
    const plan = await SubscriptionPlan.findById(planId).lean();
    if (!plan || !plan.active) return res.status(400).json({ message: 'Plan not found or inactive' });
    const now = new Date();
    const endDate = new Date(now);
    endDate.setMonth(endDate.getMonth() + 1);
    const sub = await UserSubscription.create({
      userId: req.user._id,
      planId: plan._id,
      status: 'active',
      startDate: now,
      endDate,
      cycleStart: now,
    });
    const populated = await UserSubscription.findById(sub._id).populate('planId').lean();
    res.status(201).json(populated);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

router.post('/cancel/:id', protect, async (req, res) => {
  try {
    const sub = await UserSubscription.findOne({ _id: req.params.id, userId: req.user._id });
    if (!sub) return res.status(404).json({ message: 'Subscription not found' });
    sub.status = 'cancelled';
    await sub.save();
    res.json(sub);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

module.exports = router;
