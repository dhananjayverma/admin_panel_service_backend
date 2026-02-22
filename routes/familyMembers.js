const express = require('express');
const FamilyMember = require('../models/FamilyMember');
const { protect } = require('../middleware/auth');

const router = express.Router();

router.use(protect);

router.get('/', async (req, res) => {
  try {
    const list = await FamilyMember.find({ userId: req.user._id }).sort({ isDefault: -1, createdAt: 1 }).lean();
    res.json(list);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

router.post('/', async (req, res) => {
  try {
    const { name, relation, mobile, dateOfBirth, gender, bloodGroup, allergies, chronicConditions, isDefault } = req.body;
    if (!name) return res.status(400).json({ message: 'Name required' });
    if (isDefault) {
      await FamilyMember.updateMany({ userId: req.user._id }, { $set: { isDefault: false } });
    }
    const member = await FamilyMember.create({
      userId: req.user._id,
      name,
      relation: relation || 'other',
      mobile: mobile || undefined,
      dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : undefined,
      gender: gender || undefined,
      bloodGroup: bloodGroup || undefined,
      allergies: Array.isArray(allergies) ? allergies : undefined,
      chronicConditions: Array.isArray(chronicConditions) ? chronicConditions : undefined,
      isDefault: !!isDefault,
    });
    res.status(201).json(member);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const member = await FamilyMember.findOne({ _id: req.params.id, userId: req.user._id }).lean();
    if (!member) return res.status(404).json({ message: 'Family member not found' });
    res.json(member);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

router.patch('/:id', async (req, res) => {
  try {
    const { name, relation, mobile, dateOfBirth, gender, bloodGroup, allergies, chronicConditions, isDefault } = req.body;
    const member = await FamilyMember.findOne({ _id: req.params.id, userId: req.user._id });
    if (!member) return res.status(404).json({ message: 'Family member not found' });
    if (name !== undefined) member.name = name;
    if (relation !== undefined) member.relation = relation;
    if (mobile !== undefined) member.mobile = mobile;
    if (dateOfBirth !== undefined) member.dateOfBirth = dateOfBirth ? new Date(dateOfBirth) : undefined;
    if (gender !== undefined) member.gender = gender;
    if (bloodGroup !== undefined) member.bloodGroup = bloodGroup;
    if (allergies !== undefined) member.allergies = Array.isArray(allergies) ? allergies : member.allergies;
    if (chronicConditions !== undefined) member.chronicConditions = Array.isArray(chronicConditions) ? chronicConditions : member.chronicConditions;
    if (isDefault === true) {
      await FamilyMember.updateMany({ userId: req.user._id }, { $set: { isDefault: false } });
      member.isDefault = true;
    } else if (isDefault === false) member.isDefault = false;
    await member.save();
    res.json(member);
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const result = await FamilyMember.findOneAndDelete({ _id: req.params.id, userId: req.user._id });
    if (!result) return res.status(404).json({ message: 'Family member not found' });
    res.json({ message: 'Deleted' });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

module.exports = router;
