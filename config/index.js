const path = require('path');
// Always load backend/.env even when server is started from project root
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const PORT = process.env.PORT;
const MONGODB_URI = process.env.MONGODB_URI;

if (!MONGODB_URI) {
  throw new Error('MONGODB_URI is required in .env');
}

module.exports = {
  PORT: PORT || 5000,
  MONGODB_URI,
};
