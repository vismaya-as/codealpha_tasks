require('dotenv').config();
const path = require('path');
const http = require('http');
const express = require('express');
const session = require('express-session');
const cors = require('cors');
const { Server } = require('socket.io');

const { initializeDatabase, testConnection } = require('./database/db');
const { registerSocketHandlers } = require('./src/sockets/socketHandler');

const authRoutes = require('./src/routes/authRoutes');
const userRoutes = require('./src/routes/userRoutes');
const projectRoutes = require('./src/routes/projectRoutes');
const taskRoutes = require('./src/routes/taskRoutes');
const commentRoutes = require('./src/routes/commentRoutes');
const notificationRoutes = require('./src/routes/notificationRoutes');

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const app = express();
const server = http.createServer(app);

if (IS_PROD) {
  app.set('trust proxy', 1);
}

app.use(
  cors({
    origin: true,
    credentials: true,
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

const sessionMiddleware = session({
  name: 'flowboard.sid',
  secret: process.env.SESSION_SECRET || 'flowboard-dev-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: IS_PROD,
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  },
});

app.use(sessionMiddleware);

const io = new Server(server, {
  cors: {
    origin: true,
    credentials: true,
  },
});

io.engine.use(sessionMiddleware);
registerSocketHandlers(io);
app.set('io', io);

// Health check
app.get('/api/health', async (_req, res) => {
  try {
    await testConnection();
    res.json({ status: 'ok', database: 'connected' });
  } catch (err) {
    res.status(503).json({ status: 'error', database: 'disconnected', message: err.message });
  }
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/tasks', commentRoutes);
app.use('/api/notifications', notificationRoutes);

// Static Frontend
app.use(express.static(path.join(__dirname, 'public')));

// API 404 handler
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Global error handler
app.use((err, req, res, _next) => {
  console.error(`[Server Error] ${req.method} ${req.originalUrl}:`, err);
  if (req.path.startsWith('/api')) {
    return res.status(err.status || 500).json({
      error: err.message || 'Internal server error.',
    });
  }
  return res.status(500).send('Internal Server Error');
});

async function startServer() {
  try {
    await initializeDatabase();
    await testConnection();
    server.listen(PORT, () => {
      console.log(`[FlowBoard] Server listening on http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('[FlowBoard] Failed to start server:', err.message);
    console.error('Make sure MySQL is running and credentials in .env are valid.');
    process.exit(1);
  }
}

if (require.main === module) {
  startServer();
}

module.exports = { app, server, io };
