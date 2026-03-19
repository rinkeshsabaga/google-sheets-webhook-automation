const { Queue } = require('bullmq');
const IORedis = require('ioredis');

// Shared Redis connection used by both the Queue and the Worker
const redisConnection = new IORedis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: null, // Required by BullMQ
});

// The single queue where all sheet-sync jobs are pushed
const syncQueue = new Queue('sheet-sync', { connection: redisConnection });

module.exports = { syncQueue, redisConnection };
