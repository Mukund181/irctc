/**
 * Two-Phase Seat Locking Service
 *
 * Phase 1 (Fast Admission — Redis):
 *   Redis DECR on seat counter key. If result < 0, immediately reject (INCR rollback).
 *   This filters out ~90% of requests in microseconds without touching the DB.
 *
 * Phase 2 (ACID Guarantee — PostgreSQL):
 *   pg_advisory_xact_lock + SELECT FOR UPDATE on seat_availability row.
 *   Within a transaction: check seats, insert booking, update counters.
 *
 * This two-phase approach ensures:
 *   - No overbooking (double protection)
 *   - High throughput under load (Redis gates DB access)
 *   - Full ACID compliance for confirmed bookings
 */
const { redis } = require('../redis');
const { pool } = require('../db');
const crypto = require('crypto');

/**
 * Generate a deterministic 64-bit lock key for pg_advisory_xact_lock.
 * Hash(train_id + class_type + date) → bigint
 */
function generateLockKey(trainId, classType, date) {
  const hash = crypto.createHash('sha256')
    .update(`${trainId}:${classType}:${date}`)
    .digest('hex');
  // Take first 15 hex chars (60 bits) to fit in bigint
  return BigInt('0x' + hash.substring(0, 15));
}

/**
 * Get the Redis key for a seat counter.
 */
function seatCounterKey(trainId, classType, date) {
  return `seats:${trainId}:${classType}:${date}`;
}

/**
 * Initialize seat counter in Redis from the train-service data.
 * Called when a counter doesn't exist yet (lazy initialization).
 */
async function initSeatCounter(trainId, classType, date, totalSeats) {
  const key = seatCounterKey(trainId, classType, date);

  // Check if already initialized
  const exists = await redis.exists(key);
  if (exists) return;

  // Check booked seats from DB
  const result = await pool.query(
    `SELECT COALESCE(SUM(num_passengers), 0) as booked
     FROM bookings
     WHERE train_id = $1 AND class_type = $2 AND journey_date = $3
       AND status IN ('CONFIRMED', 'PENDING')`,
    [trainId, classType, date]
  );

  const booked = parseInt(result.rows[0].booked);
  const available = totalSeats - booked;

  // Set counter atomically (NX = only if not exists)
  await redis.set(key, available, 'EX', 86400, 'NX');
  console.log(`[SEAT LOCK] Initialized counter ${key} = ${available} (total: ${totalSeats}, booked: ${booked})`);
}

/**
 * Phase 1: Redis fast admission.
 * Returns { admitted: boolean, remaining: number }
 */
async function redisFastAdmit(trainId, classType, date, numPassengers) {
  const key = seatCounterKey(trainId, classType, date);

  // Atomic DECRBY
  const remaining = await redis.decrby(key, numPassengers);

  if (remaining < 0) {
    // Rollback immediately — seats unavailable
    await redis.incrby(key, numPassengers);
    return { admitted: false, remaining: remaining + numPassengers };
  }

  return { admitted: true, remaining };
}

/**
 * Rollback Redis counter (on booking failure).
 */
async function redisRollback(trainId, classType, date, numPassengers) {
  const key = seatCounterKey(trainId, classType, date);
  await redis.incrby(key, numPassengers);
}

/**
 * Phase 2: PostgreSQL ACID booking.
 *
 * Within a single transaction:
 * 1. Acquire advisory lock (prevents concurrent writes to same train/class/date)
 * 2. Double-check seat availability with SELECT FOR UPDATE
 * 3. Insert booking + passengers
 * 4. Update seat counter
 *
 * Returns { success, booking, error }
 */
async function pgAcidBooking({
  userId, trainId, trainNumber, trainName, classType, date,
  fromStation, toStation, passengers, totalFare, idempotencyKey
}) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Step 1: Acquire advisory lock (blocks concurrent bookings for same train/class/date)
    const lockKey = generateLockKey(trainId, classType, date);
    await client.query('SELECT pg_advisory_xact_lock($1)', [lockKey.toString()]);

    // Step 2: Check idempotency — return existing booking if same key
    if (idempotencyKey) {
      const existing = await client.query(
        'SELECT * FROM bookings WHERE idempotency_key = $1',
        [idempotencyKey]
      );
      if (existing.rows.length > 0) {
        await client.query('COMMIT');
        return { success: true, booking: existing.rows[0], idempotent: true };
      }
    }

    // Step 3: Get or create seat_availability row with FOR UPDATE lock
    let seatRow = await client.query(
      `SELECT * FROM seat_availability
       WHERE train_id = $1 AND class_type = $2 AND journey_date = $3
       FOR UPDATE`,
      [trainId, classType, date]
    );

    if (seatRow.rows.length === 0) {
      // First booking for this train/class/date — create row
      // We need total seats from RPC call (already done by controller)
      await client.query(
        `INSERT INTO seat_availability (train_id, class_type, journey_date, total_seats, booked_seats)
         VALUES ($1, $2, $3, $4, 0)
         ON CONFLICT (train_id, class_type, journey_date) DO NOTHING`,
        [trainId, classType, date, 999] // Total seats filled by controller
      );
      seatRow = await client.query(
        `SELECT * FROM seat_availability
         WHERE train_id = $1 AND class_type = $2 AND journey_date = $3
         FOR UPDATE`,
        [trainId, classType, date]
      );
    }

    const seat = seatRow.rows[0];
    const available = seat.total_seats - seat.booked_seats;

    if (available < passengers.length) {
      await client.query('ROLLBACK');
      return {
        success: false,
        error: `Only ${available} seats available, requested ${passengers.length}`
      };
    }

    // Step 4: Generate PNR
    const pnr = generatePNR();

    // Step 5: Insert booking
    const bookingResult = await client.query(
      `INSERT INTO bookings
       (user_id, train_id, train_number, train_name, class_type, journey_date,
        from_station, to_station, num_passengers, total_fare, status, pnr, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'PENDING', $11, $12)
       RETURNING *`,
      [userId, trainId, trainNumber, trainName, classType, date,
       fromStation, toStation, passengers.length, totalFare, pnr, idempotencyKey]
    );

    const booking = bookingResult.rows[0];

    // Step 6: Insert passengers
    for (const p of passengers) {
      await client.query(
        `INSERT INTO passengers (booking_id, name, age, gender, berth_preference)
         VALUES ($1, $2, $3, $4, $5)`,
        [booking.id, p.name, p.age, p.gender || 'other', p.berth_preference || '']
      );
    }

    // Step 7: Update seat counter with optimistic lock
    await client.query(
      `UPDATE seat_availability
       SET booked_seats = booked_seats + $1, version = version + 1
       WHERE train_id = $2 AND class_type = $3 AND journey_date = $4`,
      [passengers.length, trainId, classType, date]
    );

    await client.query('COMMIT');

    return { success: true, booking };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Generate a 10-digit PNR number (simulated).
 */
function generatePNR() {
  const timestamp = Date.now().toString().slice(-6);
  const random = Math.floor(Math.random() * 9000 + 1000).toString();
  return timestamp + random;
}

/**
 * Ensure seat_availability row exists with correct total_seats.
 */
async function ensureSeatAvailability(trainId, classType, date, totalSeats) {
  await pool.query(
    `INSERT INTO seat_availability (train_id, class_type, journey_date, total_seats, booked_seats)
     VALUES ($1, $2, $3, $4, 0)
     ON CONFLICT (train_id, class_type, journey_date) DO NOTHING`,
    [trainId, classType, date, totalSeats]
  );
}

module.exports = {
  initSeatCounter,
  redisFastAdmit,
  redisRollback,
  pgAcidBooking,
  ensureSeatAvailability,
  seatCounterKey,
};
