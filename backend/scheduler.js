require('dotenv').config();
const mongoose = require('mongoose');
const { syncQueue } = require('./queues/syncQueue');

// --- DATABASE SETUP ---
const automationSchema = new mongoose.Schema({
  userId: String,
  name: String,
  refreshToken: String,
  spreadsheetId: String,
  selectedSubsheet: String,
  webhookUrl: String,
  lastSeenRow: { type: Number, default: 0 },
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

const Automation = mongoose.model('Automation', automationSchema);

async function enqueueAllActive() {
  console.log('⏰ Scheduler: fetching all active automations...');
  const activeAutomations = await Automation.find({
    isActive: true,
    spreadsheetId: { $exists: true, $ne: null }
  });

  if (activeAutomations.length === 0) {
    console.log('   No active automations found.');
    return;
  }

  // Add a separate sync job for EACH automation into the queue.
  // BullMQ guarantees only one worker processes each job,
  // even if this scheduler runs on multiple server instances.
  const jobs = activeAutomations.map(auto => ({
    name: 'sync-sheet',
    data: { automationId: auto._id.toString() },
    opts: {
      // Deduplicate: if a job for this automation is already waiting, don't add another
      jobId: `sync-${auto._id.toString()}`,
      removeOnComplete: 50,
      removeOnFail: 20,
    }
  }));

  await syncQueue.addBulk(jobs);
  console.log(`✅ Scheduler: enqueued ${jobs.length} sync jobs.`);
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('✅ Scheduler connected to MongoDB.');

  // Run immediately on startup, then every 60 seconds
  await enqueueAllActive();
  setInterval(enqueueAllActive, 60_000);
}

main().catch(err => {
  console.error('❌ Scheduler crashed:', err);
  process.exit(1);
});
