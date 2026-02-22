const express = require('express');
const Service = require('../models/Service');
const ServiceAddOn = require('../models/ServiceAddOn');

const router = express.Router();

// Public: list active services (for Book app & Provider app)
router.get('/public', async (req, res) => {
  try {
    const list = await Service.find({ active: true }).sort({ sortOrder: 1, name: 1 }).lean();
    res.json(list);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

// Public: get add-ons for a service (by slug)
router.get('/public/:slug/addons', async (req, res) => {
  try {
    const service = await Service.findOne({ slug: req.params.slug, active: true }).lean();
    if (!service) return res.status(404).json({ message: 'Service not found' });
    const addons = await ServiceAddOn.find({ serviceId: service._id, active: true }).sort({ sortOrder: 1 }).lean();
    res.json(addons);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

module.exports = router;
