/**
 * PostgreSQL connection and schema for booking-service.
 *
 * Tables:
 *  - bookings: Core booking records with PNR, status, idempotency
 *  - passengers: Passenger details per booking
 *  - seat_availability: Per-train/class/date seat counters with version for optimistic locking
 */
const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.POSTGRES_HOST || 'localhost',
  port: parseInt(process.env.POSTGRES_PORT || '5432'),
  user: process.env.POSTGRES_USER || 'irctc_admin',
  password: process.env.POSTGRES_PASSWORD || 'irctc_secret_2026',
  database: process.env.POSTGRES_DB || 'booking_db',
  max: 30,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error('[BOOKING DB] Unexpected error', err);
});

async function initDB() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE EXTENSION IF NOT EXISTS "pgcrypto";

      -- Booking status enum
      DO $$ BEGIN
        CREATE TYPE booking_status AS ENUM (
          'PENDING', 'CONFIRMED', 'FAILED', 'CANCELLED', 'WAITLISTED'
        );
      EXCEPTION
        WHEN duplicate_object THEN null;
      END $$;

      -- Passenger status enum
      DO $$ BEGIN
        CREATE TYPE passenger_status AS ENUM (
          'CONFIRMED', 'WAITLISTED', 'RAC', 'CANCELLED'
        );
      EXCEPTION
        WHEN duplicate_object THEN null;
      END $$;

      -- Bookings table
      CREATE TABLE IF NOT EXISTS bookings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        train_id UUID NOT NULL,
        train_number VARCHAR(10) NOT NULL,
        train_name VARCHAR(200) DEFAULT '',
        class_type VARCHAR(3) NOT NULL,
        journey_date DATE NOT NULL,
        from_station VARCHAR(10) NOT NULL,
        to_station VARCHAR(10) NOT NULL,
        num_passengers INTEGER NOT NULL CHECK (num_passengers > 0 AND num_passengers <= 6),
        total_fare DECIMAL(10, 2) NOT NULL CHECK (total_fare >= 0),
        status booking_status DEFAULT 'PENDING',
        pnr VARCHAR(10) UNIQUE,
        idempotency_key VARCHAR(255) UNIQUE,
        payment_id UUID,
        booked_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
      );

      ALTER TABLE bookings ALTER COLUMN idempotency_key TYPE VARCHAR(255);

      CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id);
      CREATE INDEX IF NOT EXISTS idx_bookings_pnr ON bookings(pnr);
      CREATE INDEX IF NOT EXISTS idx_bookings_train_date ON bookings(train_id, journey_date);
      CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);
      CREATE INDEX IF NOT EXISTS idx_bookings_idempotency ON bookings(idempotency_key);

      -- Passengers table
      CREATE TABLE IF NOT EXISTS passengers (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
        name VARCHAR(200) NOT NULL,
        age INTEGER NOT NULL CHECK (age > 0 AND age <= 120),
        gender VARCHAR(10) CHECK (gender IN ('male', 'female', 'other')),
        seat_number VARCHAR(10),
        status passenger_status DEFAULT 'CONFIRMED',
        berth_preference VARCHAR(10) DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_passengers_booking ON passengers(booking_id);

      -- Seat availability table (per train/class/date)
      CREATE TABLE IF NOT EXISTS seat_availability (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        train_id UUID NOT NULL,
        class_type VARCHAR(3) NOT NULL,
        journey_date DATE NOT NULL,
        total_seats INTEGER NOT NULL,
        booked_seats INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        UNIQUE(train_id, class_type, journey_date)
      );

      CREATE INDEX IF NOT EXISTS idx_seat_avail ON seat_availability(train_id, class_type, journey_date);

      -- Auto-update trigger
      CREATE OR REPLACE FUNCTION update_updated_at_column()
      RETURNS TRIGGER AS $$
      BEGIN
        NEW.updated_at = NOW();
        RETURN NEW;
      END;
      $$ language 'plpgsql';

      DROP TRIGGER IF EXISTS update_bookings_updated_at ON bookings;
      CREATE TRIGGER update_bookings_updated_at
        BEFORE UPDATE ON bookings
        FOR EACH ROW
        EXECUTE FUNCTION update_updated_at_column();
    `);
    console.log('[BOOKING DB] Schema initialized');
  } finally {
    client.release();
  }
}

module.exports = { pool, initDB };
