/**
 * Payment Service — Entry Point
 *
 * Subscribes to booking.created events, processes payments (simulated),
 * and publishes payment.completed/payment.failed events.
 */
const express = require('express');
const cors = require('cors');
const { pool, initDB } = require('./db');
const { redis, redisSub, initRedis } = require('./redis');
const { startPaymentSubscriber } = require('./services/eventSubscriber');
const paymentRoutes = require('./routes/payment');

const app = express();
const PORT = process.env.PORT || 3003;

app.use(cors());
app.use(express.json());

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'payment-service', timestamp: new Date().toISOString() });
});

// Routes
app.use('/api/payments', paymentRoutes);

// Error handler
app.use((err, req, res, next) => {
  console.error(`[PAYMENT ERROR] ${err.message}`);
  res.status(500).json({ error: err.message });
});

async function start() {
  try {
    await initDB();
    console.log('[PAYMENT] Database initialized');

    await initRedis();
    console.log('[PAYMENT] Redis initialized');

    startPaymentSubscriber();
    console.log('[PAYMENT] Event subscriber started');

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`[PAYMENT] Service running on port ${PORT}`);
    });
  } catch (err) {
    console.error('[PAYMENT] Failed to start:', err);
    process.exit(1);
  }
}

start();

module.exports = app;
