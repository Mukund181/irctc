/**
 * Notification Service — Entry Point
 *
 * Subscribes to booking lifecycle events and logs simulated notifications.
 * This is the lightest microservice — stateless, no DB.
 * Ideal candidate for Render deployment.
 */
const express = require('express');
const cors = require('cors');
const Redis = require('ioredis');
const { NotificationLogger } = require('./notifier');

const app = express();
const PORT = process.env.PORT || 3004;

app.use(cors());
app.use(express.json());

// Notification logger
const logger = new NotificationLogger();

// Redis subscriber
const redisSub = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: 3,
  lazyConnect: true,
  retryStrategy(times) {
    const delay = Math.min(times * 500, 5000);
    console.log(`[NOTIF] Redis reconnecting in ${delay}ms...`);
    return delay;
  }
});

redisSub.on('error', (err) => console.error('[NOTIF REDIS] Error:', err.message));

// Health check
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'notification-service',
    timestamp: new Date().toISOString(),
    stats: logger.getStats(),
  });
});

// GET /api/notifications — View recent notifications (for debug)
app.get('/api/notifications', (req, res) => {
  const limit = parseInt(req.query.limit) || 50;
  res.json({
    notifications: logger.getRecent(limit),
    stats: logger.getStats(),
  });
});

// Start
async function start() {
  try {
    await redisSub.connect();
    console.log('[NOTIF] Redis connected');

    // Subscribe to all booking lifecycle events
    const channels = [
      'booking.confirmed',
      'booking.failed',
      'booking.cancelled',
      'payment.completed',
      'payment.failed',
    ];

    await redisSub.subscribe(...channels);
    console.log(`[NOTIF] Subscribed to: ${channels.join(', ')}`);

    redisSub.on('message', async (channel, message) => {
      try {
        const event = JSON.parse(message);
        await handleEvent(channel, event);
      } catch (err) {
        console.error(`[NOTIF] Error handling ${channel}:`, err.message);
      }
    });

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`[NOTIF] Service running on port ${PORT}`);
    });
  } catch (err) {
    console.error('[NOTIF] Failed to start:', err);
    process.exit(1);
  }
}

async function handleEvent(channel, event) {
  const data = event.data;

  switch (channel) {
    case 'booking.confirmed':
      logger.log({
        type: 'EMAIL',
        to: data.userId,
        subject: `Booking Confirmed! PNR: ${data.pnr}`,
        body: [
          `Dear Passenger,`,
          `Your booking has been confirmed.`,
          ``,
          `PNR: ${data.pnr}`,
          `Train: ${data.trainNumber} - ${data.trainName || ''}`,
          `Class: ${data.classType}`,
          `Journey Date: ${data.journeyDate}`,
          `Route: ${data.fromStation} → ${data.toStation}`,
          `Fare: ₹${data.totalFare}`,
          ``,
          `Happy Journey!`,
          `IRCTC E-Ticketing`
        ].join('\n'),
        channel,
      });

      logger.log({
        type: 'SMS',
        to: data.userId,
        body: `IRCTC: Booking confirmed! PNR ${data.pnr}, Train ${data.trainNumber}, ${data.fromStation}→${data.toStation} on ${data.journeyDate}. Fare ₹${data.totalFare}`,
        channel,
      });
      break;

    case 'booking.failed':
      logger.log({
        type: 'EMAIL',
        to: data.userId,
        subject: `Booking Failed - PNR: ${data.pnr}`,
        body: [
          `Dear Passenger,`,
          `We regret to inform you that your booking could not be completed.`,
          ``,
          `PNR: ${data.pnr}`,
          `Reason: ${data.reason}`,
          ``,
          `Please try again. Any deducted amount will be refunded within 5-7 business days.`,
          `IRCTC E-Ticketing`
        ].join('\n'),
        channel,
      });
      break;

    case 'booking.cancelled':
      logger.log({
        type: 'EMAIL',
        to: data.userId,
        subject: `Booking Cancelled - PNR: ${data.pnr}`,
        body: `Your booking (PNR: ${data.pnr}) has been cancelled. Refund will be processed within 5-7 business days.`,
        channel,
      });
      break;

    case 'payment.completed':
      console.log(`[NOTIF] Payment completed: booking=${data.bookingId}, txn=${data.transactionRef}`);
      break;

    case 'payment.failed':
      console.log(`[NOTIF] Payment failed: booking=${data.bookingId}, reason=${data.reason}`);
      break;

    default:
      console.log(`[NOTIF] Unknown channel: ${channel}`);
  }
}

start();

module.exports = app;
