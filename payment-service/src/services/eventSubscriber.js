/**
 * Payment Event Subscriber — Wallet-Based
 *
 * Subscribes to booking.created events.
 * Debits user wallet, credits admin wallet, then publishes result.
 */
const axios = require('axios');
const { redisSub, redis } = require('../redis');
const { pool } = require('../db');

const AUTH_URL = process.env.AUTH_SERVICE_URL || 'http://localhost:3001';
const INTERNAL_SECRET = process.env.INTERNAL_SECRET || 'irctc-internal-secret';

/**
 * Get admin user ID (cached after first lookup).
 */
let cachedAdminId = null;
async function getAdminId() {
  if (cachedAdminId) return cachedAdminId;
  try {
    const resp = await axios.get(`${AUTH_URL}/api/auth/admin/id`);
    cachedAdminId = resp.data.admin_id;
    return cachedAdminId;
  } catch (err) {
    console.error('[PAYMENT] Failed to get admin ID:', err.message);
    return null;
  }
}

function startPaymentSubscriber() {
  redisSub.subscribe('booking.created', (err) => {
    if (err) {
      console.error('[PAYMENT SUB] Subscribe error:', err);
      return;
    }
    console.log('[PAYMENT SUB] Subscribed to: booking.created');
  });

  redisSub.on('message', async (channel, message) => {
    if (channel !== 'booking.created') return;

    try {
      const event = JSON.parse(message);
      const data = event.data;

      console.log(`[PAYMENT] Processing wallet payment for booking=${data.bookingId}, amount=₹${data.totalFare}`);

      // Check idempotency
      const existing = await pool.query(
        'SELECT * FROM payments WHERE booking_id = $1 AND status IN ($2, $3)',
        [data.bookingId, 'COMPLETED', 'PROCESSING']
      );

      if (existing.rows.length > 0) {
        console.log(`[PAYMENT] Already processed booking=${data.bookingId}, skipping`);
        return;
      }

      // Create payment record
      const paymentResult = await pool.query(
        `INSERT INTO payments (booking_id, amount, status, attempts)
         VALUES ($1, $2, 'PROCESSING', 1)
         RETURNING id`,
        [data.bookingId, data.totalFare]
      );

      const paymentId = paymentResult.rows[0].id;

      // ═══════════════════════════════════════════════════
      // STEP 1: Debit user wallet
      // ═══════════════════════════════════════════════════
      let debitResult;
      try {
        debitResult = await axios.post(`${AUTH_URL}/api/auth/wallet/debit`, {
          user_id: data.userId,
          amount: parseFloat(data.totalFare),
          description: `Ticket booking — PNR: ${data.pnr || data.bookingId}`,
          reference_id: `BKG_${data.bookingId}`,
          internal_secret: INTERNAL_SECRET,
        });
      } catch (err) {
        const reason = err.response?.data?.error || 'Wallet debit failed';
        console.log(`[PAYMENT] ✗ Debit failed: booking=${data.bookingId}, reason=${reason}`);

        // Update payment as FAILED
        await pool.query(
          `UPDATE payments SET status = 'FAILED',
             gateway_response = $1, completed_at = NOW()
           WHERE id = $2`,
          [JSON.stringify({ error: reason }), paymentId]
        );

        // Publish failure event
        await redis.publish('payment.failed', JSON.stringify({
          eventId: `evt_${Date.now()}`,
          channel: 'payment.failed',
          timestamp: new Date().toISOString(),
          data: {
            bookingId: data.bookingId,
            paymentId,
            reason,
            status: 'FAILED',
          },
        }));
        return;
      }

      // ═══════════════════════════════════════════════════
      // STEP 2: Credit admin wallet
      // ═══════════════════════════════════════════════════
      const adminId = await getAdminId();
      if (adminId) {
        try {
          await axios.post(`${AUTH_URL}/api/auth/wallet/credit`, {
            user_id: adminId,
            amount: parseFloat(data.totalFare),
            description: `Revenue from booking — PNR: ${data.pnr || data.bookingId}, User: ${data.userId}`,
            reference_id: `BKG_${data.bookingId}`,
            internal_secret: INTERNAL_SECRET,
          });
          console.log(`[PAYMENT] ✓ Admin credited ₹${data.totalFare}`);
        } catch (err) {
          console.error(`[PAYMENT] Warning: Admin credit failed (booking still valid):`, err.message);
        }
      } else {
        console.warn('[PAYMENT] Admin user not registered yet — skipping admin credit');
      }

      // ═══════════════════════════════════════════════════
      // STEP 3: Mark payment as COMPLETED
      // ═══════════════════════════════════════════════════
      const txnRef = `WLT_${Date.now()}_${data.bookingId.slice(0, 8)}`;

      await pool.query(
        `UPDATE payments
         SET status = 'COMPLETED', transaction_ref = $1,
             gateway_response = $2, completed_at = NOW()
         WHERE id = $3`,
        [txnRef, JSON.stringify({
          method: 'WALLET',
          debit_user: data.userId,
          credit_admin: adminId,
          user_new_balance: debitResult.data.new_balance,
        }), paymentId]
      );

      console.log(`[PAYMENT] ✓ Success: booking=${data.bookingId}, txn=${txnRef}, debited=₹${data.totalFare}, user_balance=₹${debitResult.data.new_balance}`);

      // Publish success event
      await redis.publish('payment.completed', JSON.stringify({
        eventId: `evt_${Date.now()}`,
        channel: 'payment.completed',
        timestamp: new Date().toISOString(),
        data: {
          bookingId: data.bookingId,
          paymentId,
          transactionRef: txnRef,
          amount: data.totalFare,
          status: 'COMPLETED',
          method: 'WALLET',
        },
      }));
    } catch (err) {
      console.error('[PAYMENT SUB] Error processing payment:', err.message);
    }
  });
}

module.exports = { startPaymentSubscriber };
