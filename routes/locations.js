const express = require('express');
const Location = require('../models/Location');

const router = express.Router();

router.get('/states', async (req, res) => {
  const states = await Location.distinct('state', { isActive: true }).sort();
  res.json(states);
});

router.get('/districts', async (req, res) => {
  const { state } = req.query;
  if (!state) return res.status(400).json({ message: 'State required' });
  const districts = await Location.distinct('district', { state, isActive: true }).sort();
  res.json(districts);
});

router.get('/tehsils', async (req, res) => {
  const { state, district } = req.query;
  if (!state || !district) return res.status(400).json({ message: 'State and district required' });
  const tehsils = await Location.distinct('tehsil', { state, district, isActive: true }).sort();
  res.json(tehsils);
});

router.get('/villages', async (req, res) => {
  const { state, district, tehsil } = req.query;
  if (!state || !district) return res.status(400).json({ message: 'State and district required' });
  const filter = { state, district, isActive: true };
  if (tehsil) filter.tehsil = tehsil;
  const villages = await Location.distinct('village', filter).sort();
  res.json(villages);
});

router.post('/', async (req, res) => {
  const loc = await Location.create(req.body);
  res.status(201).json(loc);
});

module.exports = router;
