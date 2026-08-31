/**
 * Event Subscriber — Listens for payment results.
 *
 * Subscribes to:
 *   payment.completed → update booking to CONFIRMED
 *   payment.failed    → update booking to FAILED, rollback seats
 */
const { redisSub } = require('../redis');
const { pool } = require('../db');
const { redisRollback } = require('./seatLock');
const { publishBookingConfirmed, publishBookingFailed } = require('./eventPublisher');

function startEventSubscriber() {
  redisSub.subscribe('payment.completed', 'payment.failed', (err) => {
    if (err) {
      console.error('[BOOKING SUB] Subscribe error:', err);
      return;
    }
    console.log('[BOOKING SUB] Subscribed to: payment.completed, payment.failed');
  });

  redisSub.on('message', async (channel, message) => {
    try {
      const event = JSON.parse(message);
      const data = event.data;

      console.log(`[BOOKING SUB] Received ${channel}: booking=${data.bookingId}`);

      if (channel === 'payment.completed') {
        await handlePaymentCompleted(data);
      } else if (channel === 'payment.failed') {
        await handlePaymentFailed(data);
      }
    } catch (err) {
      console.error(`[BOOKING SUB] Error processing ${channel}:`, err.message);
    }
  });
}

async function handlePaymentCompleted(data) {
  const { bookingId, paymentId } = data;

  const result = await pool.query(
    `UPDATE bookings
     SET status = 'CONFIRMED', payment_id = $1
     WHERE id = $2 AND status = 'PENDING'
     RETURNING *`,
    [paymentId, bookingId]
  );

  if (result.rows.length > 0) {
    const booking = result.rows[0];
    console.log(`[BOOKING] ✓ Confirmed: PNR=${booking.pnr}`);

    // Assign seat numbers to passengers
    await assignSeats(bookingId);

    // Publish confirmation event for notification service
    await publishBookingConfirmed(booking);
  }
}

async function handlePaymentFailed(data) {
  const { bookingId, reason } = data;

  const result = await pool.query(
    `UPDATE bookings
     SET status = 'FAILED'
     WHERE id = $1 AND status = 'PENDING'
     RETURNING *`,
    [bookingId]
  );

  if (result.rows.length > 0) {
    const booking = result.rows[0];
    console.log(`[BOOKING] ✗ Failed: PNR=${booking.pnr}, reason=${reason}`);

    // Rollback seat counter in Redis
    await redisRollback(
      booking.train_id, booking.class_type,
      booking.journey_date.toISOString().split('T')[0],
      booking.num_passengers
    );

    // Rollback seat availability in DB
    await pool.query(
      `UPDATE seat_availability
       SET booked_seats = booked_seats - $1, version = version + 1
       WHERE train_id = $2 AND class_type = $3 AND journey_date = $4`,
      [booking.num_passengers, booking.train_id, booking.class_type, booking.journey_date]
    );

    // Publish failure event for notification service
    await publishBookingFailed(booking, reason);
  }
}

/**
 * Assign sequential seat numbers to passengers after confirmation.
 */
async function assignSeats(bookingId) {
  const passengers = await pool.query(
    'SELECT id FROM passengers WHERE booking_id = $1 ORDER BY id',
    [bookingId]
  );

  for (let i = 0; i < passengers.rows.length; i++) {
    const seatNum = `S${(i + 1).toString().padStart(2, '0')}`;
    await pool.query(
      'UPDATE passengers SET seat_number = $1, status = $2 WHERE id = $3',
      [seatNum, 'CONFIRMED', passengers.rows[i].id]
    );
  }
}

module.exports = { startEventSubscriber };
