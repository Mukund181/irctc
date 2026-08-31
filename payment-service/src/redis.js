/**
 * Redis connection for payment-service.
 */
const Redis = require('ioredis');

const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: 3,
  lazyConnect: true,
});

const redisSub = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: 3,
  lazyConnect: true,
});

redis.on('error', (err) => console.error('[PAYMENT REDIS] Error:', err.message));
redisSub.on('error', (err) => console.error('[PAYMENT REDIS SUB] Error:', err.message));

async function initRedis() {
  await redis.connect();
  await redisSub.connect();
}

module.exports = { redis, redisSub, initRedis };
