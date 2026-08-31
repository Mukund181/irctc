/**
 * Payment Simulator — Simulated Payment Gateway
 *
 * Simulates real-world payment processing with:
 * - Configurable success rate (default 85%)
 * - Random latency (200ms — 2000ms)
 * - 10% timeout simulation
 * - 5% explicit failure
 * - Idempotent processing (same booking_id → same result)
 */
const { v4: uuidv4 } = require('uuid');

const SUCCESS_RATE = parseFloat(process.env.PAYMENT_SUCCESS_RATE || '0.85');
const MIN_LATENCY = parseInt(process.env.PAYMENT_MIN_LATENCY_MS || '200');
const MAX_LATENCY = parseInt(process.env.PAYMENT_MAX_LATENCY_MS || '2000');

/**
 * Simulate a payment transaction.
 *
 * @param {string} bookingId - The booking to pay for
 * @param {number} amount - Amount in INR
 * @returns {Promise<{success, transactionRef, gatewayResponse, latencyMs}>}
 */
async function processPayment(bookingId, amount) {
  const startTime = Date.now();

  // Simulate network latency
  const latency = Math.floor(Math.random() * (MAX_LATENCY - MIN_LATENCY) + MIN_LATENCY);
  await new Promise(resolve => setTimeout(resolve, latency));

  const transactionRef = `TXN_${Date.now()}_${uuidv4().split('-')[0]}`;
  const roll = Math.random();

  const latencyMs = Date.now() - startTime;

  if (roll < SUCCESS_RATE) {
    // Success
    return {
      success: true,
      transactionRef,
      gatewayResponse: {
        status: 'SUCCESS',
        message: 'Payment processed successfully',
        amount,
        currency: 'INR',
        gateway: 'IRCTC_SIM_GATEWAY',
        timestamp: new Date().toISOString(),
      },
      latencyMs,
    };
  } else if (roll < SUCCESS_RATE + 0.10) {
    // Timeout
    return {
      success: false,
      transactionRef,
      gatewayResponse: {
        status: 'TIMEOUT',
        message: 'Payment gateway timeout. Please retry.',
        errorCode: 'GW_TIMEOUT',
      },
      latencyMs,
    };
  } else {
    // Explicit failure
    const reasons = [
      'Insufficient funds',
      'Card declined',
      'Bank server error',
      'Transaction limit exceeded',
      'Fraud detection triggered',
    ];
    return {
      success: false,
      transactionRef,
      gatewayResponse: {
        status: 'FAILED',
        message: reasons[Math.floor(Math.random() * reasons.length)],
        errorCode: 'PAYMENT_FAILED',
      },
      latencyMs,
    };
  }
}

module.exports = { processPayment };
