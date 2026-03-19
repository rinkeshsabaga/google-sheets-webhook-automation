require('dotenv').config();
const express = require('express');
const { google } = require('googleapis');
const mongoose = require('mongoose');
const axios = require('axios');
const cors = require('cors');

const app = express();
const port = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());

// --- DATABASE SETUP ---
mongoose.connect(process.env.MONGODB_URI)
  .then(() => console.log('✅ Connected to MongoDB Atlas!'))
  .catch(err => console.error('❌ MongoDB Connection Error:', err));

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

// --- GOOGLE OAUTH SETUP ---
const oauth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URI
);

// =============================================================================
// SYNC ENGINE — Exported so worker.js can call it directly (no HTTP self-call)
// =============================================================================

/**
 * Syncs a single automation by ID.
 * Scalability improvements:
 *  1. Fetches only column A to count rows (cheap metadata check).
 *  2. Fetches ONLY the new row range (A{lastSeen+1}:Z{current}) — not the whole sheet.
 *  3. Fires all webhook POSTs concurrently via Promise.allSettled().
 *
 * @param {string} automationId - MongoDB ObjectId string of the Automation document.
 */
async function syncAutomation(automationId) {
  const auto = await Automation.findById(automationId);
  if (!auto || !auto.isActive) {
    console.log(`⏭ Skipping ${automationId}: not found or paused.`);
    return;
  }

  // Set up authenticated Google Sheets client
  const client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
  client.setCredentials({ refresh_token: auto.refreshToken });
  const sheets = google.sheets({ version: 'v4', auth: client });

  // --- STEP 1: Cheap row-count check (only column A) ---
  const metaResponse = await sheets.spreadsheets.values.get({
    spreadsheetId: auto.spreadsheetId,
    range: `${auto.selectedSubsheet}!A:A`,
  });
  const currentCount = (metaResponse.data.values || []).length;

  if (currentCount === 0) {
    console.log(`[${auto.name}] Sheet is empty.`);
    return;
  }

  // First run: just bookmark current position, don't send anything
  if (auto.lastSeenRow === 0) {
    auto.lastSeenRow = currentCount;
    await auto.save();
    console.log(`[${auto.name}] First run — bookmarked at row ${currentCount}.`);
    return;
  }

  // No new rows
  if (currentCount <= auto.lastSeenRow) {
    console.log(`[${auto.name}] No new rows (${currentCount} total, seen: ${auto.lastSeenRow}).`);
    return;
  }

  // --- STEP 2: Fetch only the header row + the NEW rows (range-based) ---
  const newRowStart = auto.lastSeenRow + 1;
  const dataResponse = await sheets.spreadsheets.values.get({
    spreadsheetId: auto.spreadsheetId,
    // Always include row 1 for headers, then only the new rows
    range: `${auto.selectedSubsheet}!A1:Z1`,
  });
  const headers = (dataResponse.data.values || [[]])[0];

  const newRowsResponse = await sheets.spreadsheets.values.get({
    spreadsheetId: auto.spreadsheetId,
    range: `${auto.selectedSubsheet}!A${newRowStart}:Z${currentCount}`,
  });
  const newRows = newRowsResponse.data.values || [];

  console.log(`📡 [${auto.name}] Found ${newRows.length} new row(s). Dispatching webhooks concurrently...`);

  // --- STEP 3: Build payloads and fire ALL webhooks concurrently ---
  const webhookPromises = newRows.map(rowValues => {
    const payload = {
      automationName: auto.name,
      sheetName: auto.selectedSubsheet
    };
    headers.forEach((h, i) => {
      if (h) payload[h.trim()] = rowValues[i] || '';
    });
    return axios.post(auto.webhookUrl, payload);
  });

  // Promise.allSettled won't throw even if some webhooks fail
  const results = await Promise.allSettled(webhookPromises);
  const failed = results.filter(r => r.status === 'rejected').length;
  if (failed > 0) {
    console.warn(`⚠️  [${auto.name}] ${failed}/${newRows.length} webhooks failed.`);
  }

  // Update bookmark only after processing
  auto.lastSeenRow = currentCount;
  await auto.save();
  console.log(`✅ [${auto.name}] Sync complete. New bookmark: row ${currentCount}.`);
}

// Export so worker.js can import and call directly (no HTTP self-call overhead)
module.exports = { syncAutomation };

// =============================================================================
// ROUTES
// =============================================================================

// 1. Start Login
app.get('/login', (req, res) => {
  const url = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: [
      'https://www.googleapis.com/auth/spreadsheets.readonly',
      'https://www.googleapis.com/auth/userinfo.email'
    ],
    prompt: 'consent'
  });
  res.redirect(url);
});

// 2. Google OAuth Callback
app.get('/oauth2callback', async (req, res) => {
  const { code } = req.query;
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);

  const oauth2 = google.oauth2({ version: 'v2', auth: oauth2Client });
  const userInfo = await oauth2.userinfo.get();
  const userEmail = userInfo.data.email;

  await Automation.findOneAndUpdate(
    { userId: userEmail },
    { refreshToken: tokens.refresh_token },
    { upsert: true }
  );

  res.redirect(`http://localhost:5173?user=${userEmail}`);
});

// 3. Fetch Tabs from a Sheet
app.get('/get-tabs/:userId', async (req, res) => {
  const { sheetId } = req.query;
  try {
    const user = await Automation.findOne({ userId: req.params.userId, refreshToken: { $exists: true } });
    if (!user) return res.status(404).json({ error: 'Connect Google first' });

    const client = new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      process.env.GOOGLE_REDIRECT_URI
    );
    client.setCredentials({ refresh_token: user.refreshToken });
    const sheets = google.sheets({ version: 'v4', auth: client });
    const response = await sheets.spreadsheets.get({ spreadsheetId: sheetId });

    const tabs = response.data.sheets.map(s => s.properties.title);
    res.json({ availableTabs: tabs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Create New Automation
app.get('/create-automation', async (req, res) => {
  const { userId, name, sheetId, webhook, subsheet } = req.query;
  try {
    const master = await Automation.findOne({ userId, refreshToken: { $exists: true } });
    if (!master) return res.status(404).json({ error: 'User not found. Connect Google first.' });

    const newAuto = await Automation.create({
      userId,
      name: name || 'New Sync',
      refreshToken: master.refreshToken,
      spreadsheetId: sheetId,
      webhookUrl: webhook,
      selectedSubsheet: subsheet,
      isActive: true
    });
    res.json(newAuto);
  } catch (err) {
    res.status(500).json({ error: 'Creation failed: ' + err.message });
  }
});

// 5. List All Automations for a User
app.get('/sync-list/:userId', async (req, res) => {
  try {
    const list = await Automation.find({ userId: req.params.userId });
    res.json(list);
  } catch (err) {
    res.status(500).json({ error: 'Fetch failed' });
  }
});

// 6. Delete an Automation
app.delete('/delete/:id', async (req, res) => {
  await Automation.findByIdAndDelete(req.params.id);
  res.json({ success: true });
});

// 7. Toggle Active State
app.patch('/toggle/:id', async (req, res) => {
  const auto = await Automation.findById(req.params.id);
  if (!auto) return res.status(404).json({ error: 'Not found' });
  auto.isActive = req.query.active === 'true';
  await auto.save();
  res.json({ success: true, isActive: auto.isActive });
});

// 8. Manual Sync Trigger (on-demand, calls shared function directly — no self-HTTP)
app.get('/sync/:id', async (req, res) => {
  try {
    await syncAutomation(req.params.id);
    res.json({ status: 'Sync triggered successfully' });
  } catch (err) {
    console.error(`Sync Error [${req.params.id}]:`, err.message);
    res.status(500).json({ error: err.message });
  }
});

app.listen(port, () => console.log(`🚀 API Server on http://localhost:${port}`));
// NOTE: No setInterval here. The scheduler.js process handles all periodic syncing.