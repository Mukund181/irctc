/**
 * Auth Service — Entry Point
 *
 * Handles user registration, login, JWT token management.
 * Stateless JWT auth — any service can verify tokens independently.
 */
const express = require('express');
const cors = require('cors');
const { pool, initDB } = require('./db');
const authRoutes = require('./routes/auth');

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'auth-service', timestamp: new Date().toISOString() });
});

// Routes
app.use('/api/auth', authRoutes);

// Error handler
app.use((err, req, res, next) => {
  console.error(`[AUTH ERROR] ${err.message}`, err.stack);
  res.status(err.statusCode || 500).json({
    error: err.message || 'Internal server error',
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
  });
});

// Start server
async function start() {
  try {
    await initDB();
    console.log('[AUTH] Database initialized');

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`[AUTH] Service running on port ${PORT}`);
    });
  } catch (err) {
    console.error('[AUTH] Failed to start:', err);
    process.exit(1);
  }
}

start();

module.exports = app;
