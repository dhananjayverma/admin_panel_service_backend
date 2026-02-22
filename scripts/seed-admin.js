require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const User = require('../models/User');
const Location = require('../models/Location');

// From env or CLI: node scripts/seed-admin.js [mobile] [password]
const customMobile = process.env.SEED_ADMIN_MOBILE || process.argv[2];
const customPassword = process.env.SEED_ADMIN_PASSWORD || process.argv[3];

async function seed() {
  const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/health-booking';
  await mongoose.connect(mongoUri);

  if (customMobile && customPassword) {
    const mobileNorm = String(customMobile).replace(/\D/g, '').slice(-10);
    if (mobileNorm.length !== 10) {
      console.error('SEED_ADMIN_MOBILE must be 10 digits');
      process.exit(1);
    }
    let user = await User.findOne({ mobile: mobileNorm });
    if (user) {
      user.role = 'admin';
      user.adminRole = 'super_admin';
      user.password = customPassword;
      await user.save();
      console.log('Admin updated:', user.mobile);
    } else {
      user = await User.create({
        name: 'Admin',
        mobile: mobileNorm,
        password: customPassword,
        role: 'admin',
        adminRole: 'super_admin',
      });
      console.log('Admin created:', user.mobile);
    }
    console.log('Login with mobile:', mobileNorm, 'and your chosen password.');
    process.exit(0);
  }

  const adminExists = await User.findOne({ role: 'admin' });
  if (adminExists) {
    console.log('Admin already exists:', adminExists.mobile, '| Run with SEED_ADMIN_MOBILE=xxx SEED_ADMIN_PASSWORD=yyy to add another');
    process.exit(0);
  }

  const admin = await User.create({
    name: 'Admin',
    mobile: '9999999999',
    password: 'admin123',
    role: 'admin',
    adminRole: 'super_admin',
  });
  console.log('Admin created:', admin.mobile, '| Password: admin123');

  // Sample locations
  const locCount = await Location.countDocuments();
  if (locCount === 0) {
    await Location.insertMany([
      { state: 'Bihar', district: 'Patna', tehsil: 'Patna Sadar', village: 'Phulwari Sharif', pincode: '801505' },
      { state: 'Bihar', district: 'Patna', tehsil: 'Patna Sadar', village: 'Danapur', pincode: '801503' },
      { state: 'Uttar Pradesh', district: 'Lucknow', tehsil: 'Lucknow', village: 'Gomti Nagar', pincode: '226010' },
    ]);
    console.log('Sample locations added');
  }
  process.exit(0);
}
seed().catch((e) => { console.error(e); process.exit(1); });
