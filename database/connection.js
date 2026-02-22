const mongoose = require('mongoose');
const { MONGODB_URI } = require('../config');

function connectDB() {
  return mongoose.connect(MONGODB_URI).then(async () => {
    console.log('MongoDB connected');
    const Provider = require('../models/Provider');
    await Provider.syncIndexes();
    console.log('Provider indexes synced (2dsphere on location)');
  });
}

module.exports = { connectDB };
