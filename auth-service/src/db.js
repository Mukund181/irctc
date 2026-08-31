/**
 * Database connection and schema initialization for auth-service.
 * Includes wallet system tables.
 */
const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.POSTGRES_HOST || 'localhost',
  port: parseInt(process.env.POSTGRES_PORT || '5432'),
  user: process.env.POSTGRES_USER || 'irctc_admin',
  password: process.env.POSTGRES_PASSWORD || 'irctc_secret_2026',
  database: process.env.POSTGRES_DB || 'auth_db',
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error('[AUTH DB] Unexpected error on idle client', err);
});

/**
 * Initialize database schema.
 * Creates users + wallet_transactions tables.
 */
async function initDB() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE EXTENSION IF NOT EXISTS "pgcrypto";

      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email VARCHAR(255) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        full_name VARCHAR(200) NOT NULL,
        phone VARCHAR(15),
        date_of_birth DATE,
        gender VARCHAR(10) CHECK (gender IN ('male', 'female', 'other')),
        id_proof_type VARCHAR(20) DEFAULT 'aadhaar',
        id_proof_number VARCHAR(30),
        is_active BOOLEAN DEFAULT TRUE,
        is_admin BOOLEAN DEFAULT FALSE,
        wallet_balance DECIMAL(10,2) DEFAULT 1000.00,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

      -- Add wallet columns if they don't exist (for existing DBs)
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='wallet_balance') THEN
          ALTER TABLE users ADD COLUMN wallet_balance DECIMAL(10,2) DEFAULT 1000.00;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='is_admin') THEN
          ALTER TABLE users ADD COLUMN is_admin BOOLEAN DEFAULT FALSE;
        END IF;
        UPDATE users SET wallet_balance = 1000.00 WHERE wallet_balance IS NULL;
        UPDATE users SET is_admin = FALSE WHERE is_admin IS NULL;
      END $$;

      -- Wallet transaction ledger
      CREATE TABLE IF NOT EXISTS wallet_transactions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id),
        type VARCHAR(10) NOT NULL CHECK (type IN ('CREDIT', 'DEBIT')),
        amount DECIMAL(10,2) NOT NULL CHECK (amount > 0),
        balance_after DECIMAL(10,2) NOT NULL,
        description VARCHAR(500),
        reference_id VARCHAR(255),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_wallet_txn_user ON wallet_transactions(user_id);
      CREATE INDEX IF NOT EXISTS idx_wallet_txn_ref ON wallet_transactions(reference_id);

      -- Trigger to auto-update updated_at
      CREATE OR REPLACE FUNCTION update_updated_at_column()
      RETURNS TRIGGER AS $$
      BEGIN
        NEW.updated_at = NOW();
        RETURN NEW;
      END;
      $$ language 'plpgsql';

      DROP TRIGGER IF EXISTS update_users_updated_at ON users;
      CREATE TRIGGER update_users_updated_at
        BEFORE UPDATE ON users
        FOR EACH ROW
        EXECUTE FUNCTION update_updated_at_column();
    `);
    console.log('[AUTH DB] Schema initialized (with wallet support)');
  } finally {
    client.release();
  }
}

module.exports = { pool, initDB };
