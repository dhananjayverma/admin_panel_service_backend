const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { isProviderRole } = require('../constants/roles');

let io = null;

function initSocket(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: '*' },
    path: '/api/socket.io',
  });

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token || socket.handshake.query?.token;
    if (!token) {
      return next(new Error('Authentication required'));
    }
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'default-secret');
      const user = await User.findById(decoded.id).select('_id name role adminRole');
      if (!user) return next(new Error('User not found'));
      socket.user = user;
      next();
    } catch (err) {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', (socket) => {
    const room = socket.user.role === 'admin' ? 'admin' : isProviderRole(socket.user.role) ? `provider:${socket.user._id}` : `user:${socket.user._id}`;
    socket.join(room);
    socket.join('broadcast'); // for global announcements

    socket.on('disconnect', () => {});
  });

  return io;
}

function getIO() {
  if (!io) throw new Error('Socket.io not initialized');
  return io;
}

function emitToAdmin(event, data) {
  if (io) io.to('admin').emit(event, data);
}

function emitToUser(userId, event, data) {
  if (io) io.to(`user:${userId}`).emit(event, data);
}

async function emitToProvider(providerId, event, data) {
  if (!io || providerId == null) return;
  const Provider = require('../models/Provider');
  let id = providerId;
  if (typeof providerId === 'object' && providerId !== null && providerId._id != null) id = providerId._id;
  if (typeof id === 'object' && id && typeof id.toString === 'function') id = id.toString();
  if (typeof id !== 'string' || !/^[a-fA-F0-9]{24}$/.test(id)) return;
  const doc = await Provider.findById(id).select('userId').lean();
  const userId = doc?.userId?.toString();
  if (userId) io.to(`provider:${userId}`).emit(event, data);
}

function emitBroadcast(event, data) {
  if (io) io.to('broadcast').emit(event, data);
}

module.exports = {
  initSocket,
  getIO,
  emitToAdmin,
  emitToUser,
  emitToProvider,
  emitBroadcast,
};
