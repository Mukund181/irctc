/**
 * PostgreSQL connection and schema for payment-service.
 * Shares the booking_db database (payment records alongside bookings).
 */
const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.POSTGRES_HOST || 'localhost',
  port: parseInt(process.env.POSTGRES_PORT || '5432'),
  user: process.env.POSTGRES_USER || 'irctc_admin',
  password: process.env.POSTGRES_PASSWORD || 'irctc_secret_2026',
  database: process.env.POSTGRES_DB || 'booking_db',
  max: 15,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

async function initDB() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE EXTENSION IF NOT EXISTS "pgcrypto";

      -- Payment status enum
      DO $$ BEGIN
        CREATE TYPE payment_status AS ENUM (
          'INITIATED', 'PROCESSING', 'COMPLETED', 'FAILED', 'REFUNDED'
        );
      EXCEPTION
        WHEN duplicate_object THEN null;
      END $$;

      -- Payments table
      CREATE TABLE IF NOT EXISTS payments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        amount DECIMAL(10, 2) NOT NULL,
        status payment_status DEFAULT 'INITIATED',
        payment_method VARCHAR(20) DEFAULT 'SIMULATED',
        transaction_ref VARCHAR(255) UNIQUE,
        gateway_response JSONB DEFAULT '{}',
        attempts INTEGER DEFAULT 0,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        completed_at TIMESTAMP WITH TIME ZONE
      );

      ALTER TABLE payments ALTER COLUMN transaction_ref TYPE VARCHAR(255);

      CREATE INDEX IF NOT EXISTS idx_payments_booking ON payments(booking_id);
      CREATE INDEX IF NOT EXISTS idx_payments_txn_ref ON payments(transaction_ref);
    `);
    console.log('[PAYMENT DB] Schema initialized');
  } finally {
    client.release();
  }
}

module.exports = { pool, initDB };
