/**
 * Auth Routes — Register, Login, Profile, Verify, Wallet
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { pool } = require('../db');
const { authMiddleware, JWT_SECRET } = require('../middleware/auth');

const router = express.Router();
const JWT_EXPIRY = process.env.JWT_EXPIRY || '1h';
const JWT_REFRESH_EXPIRY = process.env.JWT_REFRESH_EXPIRY || '7d';

// Admin email — recognized as the platform owner
const ADMIN_EMAIL = 'mukundfegade@admin.co';

/**
 * POST /api/auth/register
 * Create a new user account with wallet.
 */
router.post('/register', async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { email, password, full_name, phone, date_of_birth, gender } = req.body;

    if (!email || !password || !full_name) {
      return res.status(400).json({ error: 'email, password, and full_name are required' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    const existing = await client.query('SELECT id FROM users WHERE email = $1', [email.toLowerCase()]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(password, salt);

    // Admin gets ₹500, regular users get ₹1000
    const isAdmin = email.toLowerCase() === ADMIN_EMAIL;
    const initialBalance = isAdmin ? 500.00 : 1000.00;

    await client.query('BEGIN');

    const result = await client.query(
      `INSERT INTO users (email, password_hash, full_name, phone, date_of_birth, gender, is_admin, wallet_balance)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, email, full_name, phone, is_admin, wallet_balance, created_at`,
      [email.toLowerCase(), password_hash, full_name, phone || null, date_of_birth || null, gender || null, isAdmin, initialBalance]
    );

    const user = result.rows[0];

    // Record initial wallet credit
    await client.query(
      `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, description, reference_id)
       VALUES ($1, 'CREDIT', $2, $3, $4, $5)`,
      [user.id, initialBalance, initialBalance,
       isAdmin ? 'Admin account initial balance' : 'Welcome bonus — new account registration',
       `REG_${user.id}`]
    );

    await client.query('COMMIT');

    // Generate tokens
    const token = jwt.sign(
      { userId: user.id, email: user.email, name: user.full_name, isAdmin: user.is_admin },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRY }
    );

    const refreshToken = jwt.sign(
      { userId: user.id, type: 'refresh' },
      JWT_SECRET,
      { expiresIn: JWT_REFRESH_EXPIRY }
    );

    res.status(201).json({
      message: 'Registration successful',
      user: {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        phone: user.phone,
        is_admin: user.is_admin,
        wallet_balance: parseFloat(user.wallet_balance),
      },
      token,
      refreshToken,
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

/**
 * POST /api/auth/login
 */
router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'email and password are required' });
    }

    const result = await pool.query(
      'SELECT id, email, password_hash, full_name, phone, is_active, is_admin, wallet_balance FROM users WHERE email = $1',
      [email.toLowerCase()]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = result.rows[0];

    if (!user.is_active) {
      return res.status(403).json({ error: 'Account is deactivated' });
    }

    const validPassword = await bcrypt.compare(password, user.password_hash);
    if (!validPassword) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const token = jwt.sign(
      { userId: user.id, email: user.email, name: user.full_name, isAdmin: user.is_admin },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRY }
    );

    const refreshToken = jwt.sign(
      { userId: user.id, type: 'refresh' },
      JWT_SECRET,
      { expiresIn: JWT_REFRESH_EXPIRY }
    );

    res.json({
      message: 'Login successful',
      user: {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        phone: user.phone,
        is_admin: user.is_admin,
        wallet_balance: parseFloat(user.wallet_balance),
      },
      token,
      refreshToken,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/auth/profile
 */
router.get('/profile', authMiddleware, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT id, email, full_name, phone, date_of_birth, gender,
              is_admin, wallet_balance, created_at
       FROM users WHERE id = $1 AND is_active = TRUE`,
      [req.user.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const user = result.rows[0];
    res.json({
      user: {
        ...user,
        wallet_balance: parseFloat(user.wallet_balance),
      }
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/auth/wallet
 * Get wallet balance + recent transactions.
 */
router.get('/wallet', authMiddleware, async (req, res, next) => {
  try {
    const userResult = await pool.query(
      'SELECT id, email, full_name, is_admin, wallet_balance FROM users WHERE id = $1',
      [req.user.userId]
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const user = userResult.rows[0];

    const txnResult = await pool.query(
      `SELECT id, type, amount, balance_after, description, reference_id, created_at
       FROM wallet_transactions
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [req.user.userId]
    );

    res.json({
      wallet: {
        balance: parseFloat(user.wallet_balance),
        is_admin: user.is_admin,
        email: user.email,
        full_name: user.full_name,
      },
      transactions: txnResult.rows.map(t => ({
        ...t,
        amount: parseFloat(t.amount),
        balance_after: parseFloat(t.balance_after),
      })),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/auth/wallet/admin-transactions
 * Admin-only: get all CREDIT transactions (revenue log).
 */
router.get('/wallet/admin-transactions', authMiddleware, async (req, res, next) => {
  try {
    // Verify caller is admin
    const userResult = await pool.query(
      'SELECT is_admin FROM users WHERE id = $1',
      [req.user.userId]
    );

    if (!userResult.rows[0]?.is_admin) {
      return res.status(403).json({ error: 'Admin access required' });
    }

    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const offset = (page - 1) * limit;

    const txnResult = await pool.query(
      `SELECT wt.id, wt.type, wt.amount, wt.balance_after, wt.description,
              wt.reference_id, wt.created_at
       FROM wallet_transactions wt
       WHERE wt.user_id = $1
       ORDER BY wt.created_at DESC
       LIMIT $2 OFFSET $3`,
      [req.user.userId, limit, offset]
    );

    // Get summary stats
    const statsResult = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE type = 'CREDIT' AND reference_id LIKE 'BKG_%') as total_bookings,
         COALESCE(SUM(amount) FILTER (WHERE type = 'CREDIT' AND reference_id LIKE 'BKG_%'), 0) as total_revenue
       FROM wallet_transactions
       WHERE user_id = $1`,
      [req.user.userId]
    );

    res.json({
      transactions: txnResult.rows.map(t => ({
        ...t,
        amount: parseFloat(t.amount),
        balance_after: parseFloat(t.balance_after),
      })),
      stats: {
        total_bookings: parseInt(statsResult.rows[0].total_bookings),
        total_revenue: parseFloat(statsResult.rows[0].total_revenue),
      },
      page,
      limit,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/auth/wallet/debit
 * Internal: Debit amount from a user's wallet.
 * Called by payment-service during booking.
 */
router.post('/wallet/debit', async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { user_id, amount, description, reference_id, internal_secret } = req.body;

    // Simple internal auth — only services should call this
    const expectedSecret = process.env.INTERNAL_SECRET || 'irctc-internal-secret';
    if (internal_secret !== expectedSecret) {
      return res.status(403).json({ error: 'Unauthorized internal call' });
    }

    if (!user_id || !amount || amount <= 0) {
      return res.status(400).json({ error: 'user_id and positive amount are required' });
    }

    await client.query('BEGIN');

    // Lock user row for update
    const userResult = await client.query(
      'SELECT id, wallet_balance FROM users WHERE id = $1 FOR UPDATE',
      [user_id]
    );

    if (userResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'User not found' });
    }

    const currentBalance = parseFloat(userResult.rows[0].wallet_balance);

    if (currentBalance < amount) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: 'Insufficient wallet balance',
        current_balance: currentBalance,
        required: amount,
      });
    }

    const newBalance = currentBalance - amount;

    // Update balance
    await client.query(
      'UPDATE users SET wallet_balance = $1 WHERE id = $2',
      [newBalance, user_id]
    );

    // Record transaction
    await client.query(
      `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, description, reference_id)
       VALUES ($1, 'DEBIT', $2, $3, $4, $5)`,
      [user_id, amount, newBalance, description || 'Wallet debit', reference_id || null]
    );

    await client.query('COMMIT');

    res.json({
      success: true,
      new_balance: newBalance,
      debited: amount,
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

/**
 * POST /api/auth/wallet/credit
 * Internal: Credit amount to a user's wallet (admin revenue).
 * Called by payment-service after successful booking payment.
 */
router.post('/wallet/credit', async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { user_id, amount, description, reference_id, internal_secret } = req.body;

    const expectedSecret = process.env.INTERNAL_SECRET || 'irctc-internal-secret';
    if (internal_secret !== expectedSecret) {
      return res.status(403).json({ error: 'Unauthorized internal call' });
    }

    if (!user_id || !amount || amount <= 0) {
      return res.status(400).json({ error: 'user_id and positive amount are required' });
    }

    await client.query('BEGIN');

    const userResult = await client.query(
      'SELECT id, wallet_balance FROM users WHERE id = $1 FOR UPDATE',
      [user_id]
    );

    if (userResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'User not found' });
    }

    const currentBalance = parseFloat(userResult.rows[0].wallet_balance);
    const newBalance = currentBalance + amount;

    await client.query(
      'UPDATE users SET wallet_balance = $1 WHERE id = $2',
      [newBalance, user_id]
    );

    await client.query(
      `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, description, reference_id)
       VALUES ($1, 'CREDIT', $2, $3, $4, $5)`,
      [user_id, amount, newBalance, description || 'Wallet credit', reference_id || null]
    );

    await client.query('COMMIT');

    res.json({
      success: true,
      new_balance: newBalance,
      credited: amount,
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

/**
 * POST /api/auth/refresh
 */
router.post('/refresh', async (req, res, next) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json({ error: 'refreshToken is required' });
    }

    const decoded = jwt.verify(refreshToken, JWT_SECRET);

    if (decoded.type !== 'refresh') {
      return res.status(401).json({ error: 'Invalid refresh token' });
    }

    const result = await pool.query(
      'SELECT id, email, full_name, is_admin FROM users WHERE id = $1 AND is_active = TRUE',
      [decoded.userId]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'User not found' });
    }

    const user = result.rows[0];

    const token = jwt.sign(
      { userId: user.id, email: user.email, name: user.full_name, isAdmin: user.is_admin },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRY }
    );

    res.json({ token });
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }
    next(err);
  }
});

/**
 * POST /api/auth/verify
 */
router.post('/verify', async (req, res) => {
  try {
    const { token } = req.body;
    if (!token) {
      return res.status(400).json({ valid: false, error: 'token is required' });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    res.json({ valid: true, user: decoded });
  } catch (err) {
    res.json({ valid: false, error: err.message });
  }
});

/**
 * GET /api/auth/admin/id
 * Internal: Get admin user ID (for crediting revenue).
 */
router.get('/admin/id', async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT id FROM users WHERE email = $1 AND is_admin = TRUE",
      [ADMIN_EMAIL]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Admin user not found' });
    }

    res.json({ admin_id: result.rows[0].id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
