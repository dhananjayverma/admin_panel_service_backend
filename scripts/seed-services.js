require('dotenv').config();
const mongoose = require('mongoose');
const Service = require('../models/Service');
const ServiceAddOn = require('../models/ServiceAddOn');

const DEFAULT_SERVICES = [
  { slug: 'doctor', name: 'Home Doctor Visit', category: 'healthcare', basePrice: 500, perKmPrice: 5, emergencySurcharge: 200, durationMinutes: 60, sortOrder: 1 },
  { slug: 'nurse', name: 'Nursing Care', category: 'healthcare', basePrice: 400, perKmPrice: 4, emergencySurcharge: 150, durationMinutes: 60, sortOrder: 2 },
  { slug: 'compounder', name: 'Compounder', category: 'healthcare', basePrice: 300, perKmPrice: 3, emergencySurcharge: 100, durationMinutes: 45, sortOrder: 3 },
  { slug: 'massage_therapist', name: 'Massage Therapy', category: 'wellness', basePrice: 800, perKmPrice: 6, emergencySurcharge: 0, durationMinutes: 60, defaultDurations: [30, 60, 90], sortOrder: 4 },
  { slug: 'physiotherapist', name: 'Physiotherapy', category: 'therapy', basePrice: 700, perKmPrice: 6, emergencySurcharge: 0, durationMinutes: 60, defaultDurations: [30, 60, 90], sortOrder: 5 },
  { slug: 'ambulance', name: 'Ambulance', category: 'emergency', basePrice: 1500, perKmPrice: 15, emergencySurcharge: 500, durationMinutes: 0, sortOrder: 6 },
];

async function seed() {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/health-booking');

  const count = await Service.countDocuments();
  if (count > 0) {
    console.log('Services already exist. Skipping seed.');
    process.exit(0);
  }

  for (const s of DEFAULT_SERVICES) {
    await Service.create(s);
    console.log('Created service:', s.slug);
  }

  // Add sample add-ons for massage
  const massage = await Service.findOne({ slug: 'massage_therapist' });
  if (massage) {
    await ServiceAddOn.insertMany([
      { serviceId: massage._id, name: 'Oil therapy', price: 100, sortOrder: 1 },
      { serviceId: massage._id, name: 'Hot stone', price: 150, sortOrder: 2 },
      { serviceId: massage._id, name: 'Aromatherapy', price: 80, sortOrder: 3 },
    ]);
    console.log('Added massage add-ons');
  }

  const physio = await Service.findOne({ slug: 'physiotherapist' });
  if (physio) {
    await ServiceAddOn.insertMany([
      { serviceId: physio._id, name: 'Equipment (TENS etc.)', price: 100, sortOrder: 1 },
      { serviceId: physio._id, name: 'Dry needling', price: 200, sortOrder: 2 },
    ]);
    console.log('Added physio add-ons');
  }

  console.log('Seed services done.');
  process.exit(0);
}
seed().catch((e) => { console.error(e); process.exit(1); });
