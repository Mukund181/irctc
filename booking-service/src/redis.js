/**
 * Redis connection for booking-service.
 *
 * Used for:
 * - Atomic seat counters (DECR/INCR for fast admission)
 * - Event publishing (Pub/Sub)
 * - Seat availability caching
 */
const Redis = require('ioredis');

// Main Redis client for commands
const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: 3,
  retryDelayOnFailover: 100,
  lazyConnect: true,
});

// Separate client for Pub/Sub subscriber (Redis requires dedicated connection)
const redisSub = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: 3,
  lazyConnect: true,
});

redis.on('error', (err) => console.error('[BOOKING REDIS] Error:', err.message));
redisSub.on('error', (err) => console.error('[BOOKING REDIS SUB] Error:', err.message));

async function initRedis() {
  await redis.connect();
  await redisSub.connect();
  console.log('[BOOKING REDIS] Connected');
}

module.exports = { redis, redisSub, initRedis };
