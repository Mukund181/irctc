/**
 * JSON-RPC 2.0 Client for inter-service calls to train-service.
 *
 * Demonstrates RPC communication pattern alongside REST.
 * Includes circuit breaker with exponential backoff retry.
 */
const axios = require('axios');

const TRAIN_SERVICE_URL = process.env.TRAIN_SERVICE_URL || 'http://localhost:8001';
const RPC_ENDPOINT = `${TRAIN_SERVICE_URL}/rpc/`;

// Circuit breaker state
let circuitState = 'CLOSED'; // CLOSED, OPEN, HALF_OPEN
let failureCount = 0;
let lastFailureTime = 0;
const FAILURE_THRESHOLD = 5;
const RESET_TIMEOUT_MS = 30000;

/**
 * Make a JSON-RPC 2.0 call to the train-service.
 */
async function rpcCall(method, params, retries = 3) {
  // Circuit breaker check
  if (circuitState === 'OPEN') {
    if (Date.now() - lastFailureTime > RESET_TIMEOUT_MS) {
      circuitState = 'HALF_OPEN';
      console.log('[RPC] Circuit breaker: HALF_OPEN, attempting request');
    } else {
      throw new Error(`[RPC] Circuit breaker OPEN. Train service unavailable.`);
    }
  }

  const requestId = Math.floor(Math.random() * 100000);
  const payload = {
    jsonrpc: '2.0',
    method,
    params,
    id: requestId,
  };

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const response = await axios.post(RPC_ENDPOINT, payload, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 5000,
      });

      const data = response.data;

      // Reset circuit breaker on success
      if (circuitState !== 'CLOSED') {
        circuitState = 'CLOSED';
        failureCount = 0;
        console.log('[RPC] Circuit breaker: CLOSED (recovered)');
      }

      if (data.error) {
        throw new Error(`RPC Error (${data.error.code}): ${data.error.message}`);
      }

      return data.result;
    } catch (err) {
      const isLastAttempt = attempt === retries;

      if (!isLastAttempt) {
        // Exponential backoff: 100ms, 200ms, 400ms...
        const delay = Math.pow(2, attempt - 1) * 100;
        console.log(`[RPC] Attempt ${attempt}/${retries} failed for ${method}, retrying in ${delay}ms`);
        await new Promise(r => setTimeout(r, delay));
      } else {
        // Update circuit breaker
        failureCount++;
        lastFailureTime = Date.now();

        if (failureCount >= FAILURE_THRESHOLD) {
          circuitState = 'OPEN';
          console.log(`[RPC] Circuit breaker: OPEN (${failureCount} failures)`);
        }

        throw err;
      }
    }
  }
}

// ── Convenience methods ───────────────────────────────────

async function getSeatCount(trainId, classType) {
  return rpcCall('get_seat_count', { train_id: trainId, class_type: classType });
}

async function getFare(trainId, classType, fromStationCode, toStationCode) {
  return rpcCall('get_fare', {
    train_id: trainId,
    class_type: classType,
    from_station_code: fromStationCode,
    to_station_code: toStationCode,
  });
}

async function validateTrain(trainId, date) {
  return rpcCall('validate_train', { train_id: trainId, date });
}

async function getTrainInfo(trainId) {
  return rpcCall('get_train_info', { train_id: trainId });
}

module.exports = {
  rpcCall,
  getSeatCount,
  getFare,
  validateTrain,
  getTrainInfo,
};
