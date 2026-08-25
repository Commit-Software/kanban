import express from 'express';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
import { initializeDb } from './db/index.js';
import { taskRoutes } from './routes/tasks.js';
import { activityRoutes } from './routes/activities.js';
import { statsRoutes } from './routes/stats.js';
import { settingsRoutes } from './routes/settings.js';
import { agentRoutes } from './routes/agents.js';
import { authRoutes } from './routes/auth.js';
import { userRoutes } from './routes/users.js';
import { verifyAccessToken } from './services/auth.js';
import { releaseTimedOutTasks } from './services/tasks.js';

const app = express();
const httpServer = createServer(app);
const PORT = process.env.PORT || 3000;

// Socket.IO setup with CORS
export const io = new SocketIOServer(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

io.use((socket, next) => {
  const token = socket.handshake.auth.token;
  if (!token) {
    return next(new Error('Authentication required'));
  }
  const { valid, payload } = verifyAccessToken(token);
  if (!valid || !payload) {
    return next(new Error('Invalid token'));
  }
  socket.data.user = {
    id: payload.sub,
    email: payload.email,
    role: payload.role,
  };
  next();
});

io.on('connection', (socket) => {
  console.log(`🔌 Client connected: ${socket.id} (user: ${socket.data.user?.email})`);
  
  socket.on('disconnect', () => {
    console.log(`🔌 Client disconnected: ${socket.id}`);
  });
});

// Helper to emit task events
export const emitTaskEvent = (event: string, data: unknown) => {
  io.emit(event, data);
};

// Middleware
app.use(express.json());

// CORS for local dev
app.use((_req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-agent-id');
  if (_req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Production: reverse-proxy /api/* and /socket.io/* to the app itself.
// The built UI talks to /api (in dev, the Vite proxy does this same rewrite).
// We re-dispatch through the full app stack so all routes, middleware, and the
// SPA fallback are preserved exactly as if the client had hit the app directly.
// Query strings must be carried over when re-dispatching: req.url includes
// them, but rewriting to the bare path drops them (e.g. /api/tasks?status=ready
// would become /tasks and the filter would be silently lost).
const keepQuery = (path: string, req: import('express').Request): string => {
  const qIdx = req.url.indexOf('?');
  return qIdx === -1 ? path : `${path}${req.url.slice(qIdx)}`;
};
app.use(/^\/api\/(.*)/, (req, res, next) => {
  req.url = keepQuery(`/${req.params[0]}`, req);
  app(req, res, next);
});

app.use('/socket.io', (req, res, next) => {
  req.url = keepQuery(`/socket.io${req.url === '/socket.io' ? '' : req.url.slice('/socket.io'.length)}`, req);
  app(req, res, next);
});

// Health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Routes
app.use('/auth', authRoutes);
app.use('/users', userRoutes);
app.use('/tasks', taskRoutes);
app.use('/activities', activityRoutes);
app.use('/stats', statsRoutes);
app.use('/settings', settingsRoutes);
app.use('/agents', agentRoutes);

// Serve static files from /public (UI build) in production
const publicPath = path.join(__dirname, '../public');
app.use(express.static(publicPath));

// SPA fallback - serve index.html for non-API routes
app.use((req, res, next) => {
  // Skip API routes
  if (req.method !== 'GET' ||
      req.path.startsWith('/auth') || req.path.startsWith('/users') || 
      req.path.startsWith('/tasks') || req.path.startsWith('/activities') ||
      req.path.startsWith('/stats') || req.path.startsWith('/settings') ||
      req.path.startsWith('/agents') || req.path.startsWith('/health') ||
      req.path.startsWith('/socket.io')) {
    return next();
  }
  res.sendFile(path.join(publicPath, 'index.html'));
});

// Error handler
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Error:', err);
  res.status(500).json({ error: err.message });
});

// Start server
const start = async () => {
  await initializeDb();
  httpServer.listen(PORT, () => {
    console.log(`🚀 Kanban API running on http://localhost:${PORT}`);
    console.log(`🔌 WebSocket server ready`);
  });

  // Periodically release in-progress tasks that are past their timeout
  const releaseInterval = setInterval(async () => {
    try {
      const released = await releaseTimedOutTasks();
      if (released > 0) {
        console.log(`⏰ Released ${released} timed-out task(s) back to ready`);
        emitTaskEvent('tasks:released', { count: released });
      }
    } catch (err) {
      console.error('Error releasing timed-out tasks:', err);
    }
  }, 60_000);
  releaseInterval.unref();
};

start().catch(console.error);

export { app };
