/**
 * Booking Service — Entry Point
 *
 * The heart of the IRCTC system. Handles:
 * - Seat availability checking (Redis cache)
 * - Concurrent booking with two-phase locking
 * - Event publishing for payment processing
 * - Event subscription for payment results
 */
const express = require('express');
const cors = require('cors');
const { pool, initDB } = require('./db');
const { redis, initRedis } = require('./redis');
const bookingRoutes = require('./routes/booking');
const { startEventSubscriber } = require('./services/eventSubscriber');

const app = express();
const PORT = process.env.PORT || 3002;

// Middleware
app.use(cors());
app.use(express.json());

// Health check
app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    await redis.ping();
    res.json({ status: 'ok', service: 'booking-service', timestamp: new Date().toISOString() });
  } catch (err) {
    res.status(503).json({ status: 'degraded', error: err.message });
  }
});

// Routes
app.use('/api/bookings', bookingRoutes);

// Error handler
app.use((err, req, res, next) => {
  console.error(`[BOOKING ERROR] ${err.message}`, err.stack);
  res.status(err.statusCode || 500).json({
    error: err.message || 'Internal server error',
  });
});

// Start server
async function start() {
  try {
    await initDB();
    console.log('[BOOKING] Database initialized');

    await initRedis();
    console.log('[BOOKING] Redis initialized');

    // Start listening for payment result events
    startEventSubscriber();
    console.log('[BOOKING] Event subscriber started');

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`[BOOKING] Service running on port ${PORT}`);
    });
  } catch (err) {
    console.error('[BOOKING] Failed to start:', err);
    process.exit(1);
  }
}

start();

module.exports = app;
