const http = require('http');
const path = require('path');
const express = require('express');
const cors = require('cors');

const { PORT } = require('./config');
const { connectDB } = require('./database/connection');
const { initSocket } = require('./socket/socketServer');

const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const providerRoutes = require('./routes/providers');
const bookingRoutes = require('./routes/bookings');
const locationRoutes = require('./routes/locations');
const adminRoutes = require('./routes/admin');
const adminNotificationsRoutes = require('./routes/adminNotifications');
const adminReportsRoutes = require('./routes/adminReports');
const googleRoutes = require('./routes/google');
const notificationRoutes = require('./routes/notifications');
const complaintRoutes = require('./routes/complaints');
const configRoutes = require('./routes/config');
const servicesRoutes = require('./routes/services');
const financeRoutes = require('./routes/finance');
const paymentRoutes = require('./routes/payments');
const aiRoutes = require('./routes/ai');
const familyMembersRoutes = require('./routes/familyMembers');
const subscriptionsRoutes = require('./routes/subscriptions');
const { startWorkers, isQueueAvailable } = require('./queue/queues');

const { protect, adminOnly } = require('./middleware/auth');
const { apiLimiter, authLimiter, bookingCreateLimiter } = require('./middleware/rateLimit');
const { deviceFingerprint } = require('./middleware/deviceFingerprint');
const { checkDeviceBlacklist } = require('./middleware/deviceBlacklist');

const app = express();
const server = http.createServer(app);

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(cors());
app.use(deviceFingerprint);
app.use('/api', apiLimiter);
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use('/api/auth', authLimiter);
app.use('/api/bookings', checkDeviceBlacklist);
app.use('/api/auth', checkDeviceBlacklist);

app.set('io', initSocket(server));

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/providers', providerRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/locations', locationRoutes);
app.use('/api/admin/notifications', protect, adminOnly, adminNotificationsRoutes);
app.use('/api/admin/reports', protect, adminOnly, adminReportsRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/google', googleRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/complaints', complaintRoutes);
app.use('/api/config', configRoutes);
app.use('/api/services', servicesRoutes);
app.use('/api/finance', financeRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/family-members', familyMembersRoutes);
app.use('/api/subscriptions', subscriptionsRoutes);

app.get('/api/health', (req, res) => {
  const data = { status: 'OK', message: 'Health Booking API is running' };
  if (req.query.q === 'queue') data.queue = isQueueAvailable();
  res.json(data);
});

function startListening(port) {
  server.listen(port, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${port}`);
    console.log(`Socket.io path: /api/socket.io`);
  });
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${err.port} is already in use. Free it with: netstat -ano | findstr :${err.port} then taskkill /F /PID <PID>`);
    console.error('Or set PORT=5002 (or another port) in .env to use a different port.');
  } else {
    console.error('Server error:', err.message);
  }
});

connectDB()
  .then(() => {
    if (isQueueAvailable()) {
      startWorkers();
      console.log('BullMQ workers started');
    }
    startListening(PORT);
  })
  .catch((err) => {
    console.error('MongoDB connection failed:', err.message);
    process.exit(1);
  });
