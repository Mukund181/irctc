/**
 * Booking Routes — Core booking API
 *
 * POST /api/bookings/         — Create a new booking (concurrent-safe)
 * GET  /api/bookings/         — List user's bookings
 * GET  /api/bookings/:id      — Get booking details
 * GET  /api/bookings/pnr/:pnr — Get booking by PNR
 * POST /api/bookings/:id/cancel — Cancel a booking
 * GET  /api/bookings/availability — Check seat availability
 */
const express = require('express');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { pool } = require('../db');
const { redis } = require('../redis');
const {
  initSeatCounter, redisFastAdmit, redisRollback,
  pgAcidBooking, ensureSeatAvailability, seatCounterKey
} = require('../services/seatLock');
const { getSeatCount, getFare, validateTrain, getTrainInfo } = require('../services/rpcClient');
const { publishBookingCreated } = require('../services/eventPublisher');

const crypto = require('crypto');
const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'super-secret-jwt-key-change-in-production';

// ── Auth Middleware ────────────────────────────────────────

function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const token = authHeader.split(' ')[1];
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

// ── POST /api/bookings/ — Create Booking ──────────────────

router.post('/', authMiddleware, async (req, res) => {
  const startTime = Date.now();

  const {
    train_id, class_type, journey_date,
    from_station, to_station, passengers,
    idempotency_key
  } = req.body;

  // Validate input
  if (!train_id || !class_type || !journey_date || !from_station || !to_station || !passengers) {
    return res.status(400).json({
      error: 'train_id, class_type, journey_date, from_station, to_station, and passengers are required'
    });
  }

  if (!Array.isArray(passengers) || passengers.length === 0 || passengers.length > 6) {
    return res.status(400).json({ error: 'passengers must be an array of 1-6 passengers' });
  }

  for (const p of passengers) {
    if (!p.name || !p.age) {
      return res.status(400).json({ error: 'Each passenger must have name and age' });
    }
  }

  try {
    // Step 1: Validate train via RPC
    const trainValidation = await validateTrain(train_id, journey_date);
    if (!trainValidation.valid) {
      return res.status(400).json({ error: `Train validation failed: ${trainValidation.reason}` });
    }

    // Step 2: Get seat count + fare via RPC
    const seatInfo = await getSeatCount(train_id, class_type);
    const fareInfo = await getFare(train_id, class_type, from_station, to_station);
    const totalFare = fareInfo.fare * passengers.length;

    // Step 3: Ensure seat availability row exists in DB
    await ensureSeatAvailability(train_id, class_type, journey_date, seatInfo.total_seats);

    // Step 4: Initialize Redis seat counter (lazy init)
    await initSeatCounter(train_id, class_type, journey_date, seatInfo.total_seats);

    // ═══════════════════════════════════════════════════════
    // PHASE 1: Fast Admission via Redis
    // ═══════════════════════════════════════════════════════
    const admission = await redisFastAdmit(train_id, class_type, journey_date, passengers.length);

    if (!admission.admitted) {
      const elapsed = Date.now() - startTime;
      return res.status(409).json({
        error: 'No seats available',
        details: `All seats for ${class_type} class are booked`,
        elapsed_ms: elapsed,
      });
    }

    // ═══════════════════════════════════════════════════════
    // PHASE 2: ACID Booking via PostgreSQL
    // ═══════════════════════════════════════════════════════
    try {
      const autoIdempRaw = `${req.user.userId}_${train_id}_${class_type}_${journey_date}_${Date.now()}`;
      const idempKey = idempotency_key || crypto.createHash('sha256').update(autoIdempRaw).digest('hex');

      const result = await pgAcidBooking({
        userId: req.user.userId,
        trainId: train_id,
        trainNumber: trainValidation.train_number,
        trainName: trainValidation.name,
        classType: class_type,
        date: journey_date,
        fromStation: from_station,
        toStation: to_station,
        passengers,
        totalFare,
        idempotencyKey: idempKey,
      });

      if (!result.success) {
        // DB says no seats — rollback Redis
        await redisRollback(train_id, class_type, journey_date, passengers.length);
        return res.status(409).json({ error: result.error });
      }

      if (result.idempotent) {
        return res.status(200).json({
          message: 'Booking already exists (idempotent)',
          booking: result.booking,
        });
      }

      // ═══════════════════════════════════════════════════════
      // PHASE 3: Publish Event for Payment Processing
      // ═══════════════════════════════════════════════════════
      await publishBookingCreated(result.booking);

      const elapsed = Date.now() - startTime;

      return res.status(201).json({
        message: 'Booking created successfully. Payment processing...',
        booking: {
          id: result.booking.id,
          pnr: result.booking.pnr,
          train_number: result.booking.train_number,
          class_type: result.booking.class_type,
          journey_date: result.booking.journey_date,
          from_station: result.booking.from_station,
          to_station: result.booking.to_station,
          num_passengers: result.booking.num_passengers,
          total_fare: result.booking.total_fare,
          status: result.booking.status,
        },
        elapsed_ms: elapsed,
      });
    } catch (pgErr) {
      // PG transaction failed — rollback Redis counter
      await redisRollback(train_id, class_type, journey_date, passengers.length);
      throw pgErr;
    }
  } catch (err) {
    console.error('[BOOKING] Error:', err.message);
    return res.status(500).json({ error: err.message });
  }
});

// ── GET /api/bookings/ — List User Bookings ───────────────

router.get('/', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT b.*, json_agg(json_build_object(
         'name', p.name, 'age', p.age, 'gender', p.gender,
         'seat_number', p.seat_number, 'status', p.status
       )) as passengers
       FROM bookings b
       LEFT JOIN passengers p ON p.booking_id = b.id
       WHERE b.user_id = $1
       GROUP BY b.id
       ORDER BY b.booked_at DESC`,
      [req.user.userId]
    );

    res.json({ bookings: result.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/bookings/:id — Get Booking by ID ─────────────

router.get('/:id', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT b.*, json_agg(json_build_object(
         'name', p.name, 'age', p.age, 'gender', p.gender,
         'seat_number', p.seat_number, 'status', p.status
       )) as passengers
       FROM bookings b
       LEFT JOIN passengers p ON p.booking_id = b.id
       WHERE b.id = $1 AND b.user_id = $2
       GROUP BY b.id`,
      [req.params.id, req.user.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    res.json({ booking: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/bookings/pnr/:pnr — Get by PNR ──────────────

router.get('/pnr/:pnr', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT b.*, json_agg(json_build_object(
         'name', p.name, 'age', p.age, 'gender', p.gender,
         'seat_number', p.seat_number, 'status', p.status
       )) as passengers
       FROM bookings b
       LEFT JOIN passengers p ON p.booking_id = b.id
       WHERE b.pnr = $1
       GROUP BY b.id`,
      [req.params.pnr]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'PNR not found' });
    }

    res.json({ booking: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/bookings/:id/cancel — Cancel Booking ────────

router.post('/:id/cancel', authMiddleware, async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query(
      `UPDATE bookings SET status = 'CANCELLED'
       WHERE id = $1 AND user_id = $2 AND status IN ('CONFIRMED', 'PENDING')
       RETURNING *`,
      [req.params.id, req.user.userId]
    );

    if (result.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Booking not found or cannot be cancelled' });
    }

    const booking = result.rows[0];

    // Release seats
    await client.query(
      `UPDATE seat_availability
       SET booked_seats = GREATEST(booked_seats - $1, 0), version = version + 1
       WHERE train_id = $2 AND class_type = $3 AND journey_date = $4`,
      [booking.num_passengers, booking.train_id, booking.class_type, booking.journey_date]
    );

    // Update passenger status
    await client.query(
      `UPDATE passengers SET status = 'CANCELLED' WHERE booking_id = $1`,
      [booking.id]
    );

    await client.query('COMMIT');

    // Release Redis counter
    const dateStr = booking.journey_date.toISOString().split('T')[0];
    await redisRollback(booking.train_id, booking.class_type, dateStr, booking.num_passengers);

    res.json({
      message: 'Booking cancelled successfully',
      booking: { ...booking, status: 'CANCELLED' },
    });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// ── GET /api/bookings/availability — Check Availability ───

router.get('/check/availability', async (req, res) => {
  const { train_id, class_type, date } = req.query;

  if (!train_id || !class_type || !date) {
    return res.status(400).json({ error: 'train_id, class_type, and date are required' });
  }

  try {
    // Try Redis first
    const key = seatCounterKey(train_id, class_type, date);
    let available = await redis.get(key);

    if (available !== null) {
      return res.json({
        available: parseInt(available),
        source: 'cache',
      });
    }

    // Fallback to DB
    const result = await pool.query(
      `SELECT total_seats, booked_seats, (total_seats - booked_seats) as available
       FROM seat_availability
       WHERE train_id = $1 AND class_type = $2 AND journey_date = $3`,
      [train_id, class_type, date]
    );

    if (result.rows.length === 0) {
      // No bookings yet — get total from train-service
      const seatInfo = await getSeatCount(train_id, class_type);
      return res.json({ available: seatInfo.total_seats, source: 'train-service' });
    }

    res.json({
      ...result.rows[0],
      available: result.rows[0].total_seats - result.rows[0].booked_seats,
      source: 'database',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
