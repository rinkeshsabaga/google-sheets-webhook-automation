require('dotenv').config();
const { Worker } = require('bullmq');
const mongoose = require('mongoose');
const { redisConnection } = require('./queues/syncQueue');
const { syncAutomation } = require('./index');

// --- DATABASE SETUP (worker needs its own DB connection) ---
mongoose.connect(process.env.MONGODB_URI)
  .then(() => console.log('✅ Worker connected to MongoDB.'))
  .catch(err => {
    console.error('❌ Worker MongoDB error:', err);
    process.exit(1);
  });

// --- BULLMQ WORKER ---
// concurrency: 10 means up to 10 sheets are synced in parallel
const worker = new Worker('sheet-sync', async (job) => {
  const { automationId } = job.data;
  console.log(`🔄 Worker processing job for automation: ${automationId}`);
  await syncAutomation(automationId);
}, {
  connection: redisConnection,
  concurrency: 10,
});

worker.on('completed', (job) => {
  console.log(`✅ Job ${job.id} completed.`);
});

worker.on('failed', (job, err) => {
  console.error(`❌ Job ${job.id} failed: ${err.message}`);
});

console.log('🚀 Worker is running and listening for jobs...');
