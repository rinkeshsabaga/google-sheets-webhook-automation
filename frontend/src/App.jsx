import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { Play, Pause, Trash2, Plus, Database, RefreshCw } from 'lucide-react';

const API_BASE = 'http://localhost:3000';

function App() {
  // --- 1. DYNAMIC USER DETECTION ---
  // This grabs the ?user=email@example.com from the URL bar
  const queryParams = new URLSearchParams(window.location.search);
  const currentUserId = queryParams.get('user') || 'rinkesh_internal';

  const [automations, setAutomations] = useState([]);
  const [isConnected, setIsConnected] = useState(false);
  const [sheetId, setSheetId] = useState('');
  const [tabs, setTabs] = useState([]);
  const [selectedTab, setSelectedTab] = useState('');
  const [webhook, setWebhook] = useState('');
  const [name, setName] = useState('');
  const [loadingTabs, setLoadingTabs] = useState(false);

  // --- 2. API WRAPPERS ---
  const fetchAutomations = useCallback(async () => {
    try {
      const res = await axios.get(`${API_BASE}/sync-list/${currentUserId}`);
      setAutomations(res.data);
      // Check if the master profile or any automation has the token
      const linked = res.data.some(a => a.refreshToken);
      setIsConnected(linked);
    } catch (e) {
      console.error("Failed to fetch automations", e);
    }
  }, [currentUserId]);

  useEffect(() => {
    fetchAutomations();
  }, [fetchAutomations]);

  // --- 3. ACTIONS ---
  const fetchTabs = async () => {
    if (!sheetId) return alert("Enter Sheet ID");
    setLoadingTabs(true);
    try {
      // Uses the dynamic ID from the URL
      const res = await axios.get(`${API_BASE}/get-tabs/${currentUserId}?sheetId=${sheetId}`);
      setTabs(res.data.availableTabs);
      setIsConnected(true);
    } catch (err) {
      alert("Auth required or Spreadsheet ID is incorrect/private");
    }
    setLoadingTabs(false);
  };

  const handleCreate = async () => {
    if (!name || !selectedTab || !webhook || !sheetId) return alert("Fill all fields");
    try {
      await axios.get(`${API_BASE}/create-automation`, {
        params: { 
          userId: currentUserId, 
          name, 
          sheetId, 
          subsheet: selectedTab, 
          webhook 
        }
      });
      // Reset form on success
      setName(''); setSheetId(''); setTabs([]); setWebhook(''); setSelectedTab('');
      fetchAutomations();
      alert("🚀 Automation created successfully!");
    } catch (e) {
      alert("Create failed. Make sure you are connected to Google.");
    }
  };

  const handleDelete = async (id) => {
    if (window.confirm("Are you sure you want to delete this automation?")) {
      try {
        await axios.get(`${API_BASE}/delete/${id}`);
        fetchAutomations();
      } catch (e) {
        alert("Delete failed");
      }
    }
  };

  const handleToggle = async (id, status) => {
    try {
      await axios.get(`${API_BASE}/toggle/${id}?active=${!status}`);
      fetchAutomations();
    } catch (e) {
      alert("Toggle failed");
    }
  };

  // --- 4. UI RENDER ---
  return (
    <div style={styles.container}>
      <header style={styles.header}>
        <h1>QuickReply.ai <span style={{ color: '#0984e3' }}>Connector</span></h1>
        <p style={{ color: '#636e72', fontSize: '14px' }}>Logged in as: <strong>{currentUserId}</strong></p>
      </header>

      {/* STEP 1: CONNECTION */}
      <div style={styles.card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3>1. Connection</h3>
          {isConnected && <span style={{ color: '#00b894', fontSize: '12px', fontWeight: 'bold' }}>ACTIVE SESSION</span>}
        </div>
        <a href={`${API_BASE}/login`} style={isConnected ? styles.linkedBtn : styles.loginBtn}>
          {isConnected ? "✅ Google Sheets Linked" : "Connect Google Sheets"}
        </a>
      </div>

      {/* STEP 2: NEW SYNC */}
      <div style={styles.card}>
        <h3>2. New Sync</h3>
        <div style={styles.form}>
          <input 
            placeholder="Automation Name (e.g., Support Leads)" 
            value={name} 
            onChange={e => setName(e.target.value)} 
            style={styles.input} 
          />
          
          <div style={{ display: 'flex', gap: '10px' }}>
            <input 
              placeholder="Google Sheet ID" 
              value={sheetId} 
              onChange={e => setSheetId(e.target.value)} 
              style={{ ...styles.input, flex: 1 }} 
            />
            <button onClick={fetchTabs} style={styles.btn} disabled={loadingTabs}>
              {loadingTabs ? <RefreshCw className="animate-spin" size={16} /> : 'Get Tabs'}
            </button>
          </div>

          <select 
            value={selectedTab} 
            onChange={e => setSelectedTab(e.target.value)} 
            style={styles.input} 
            disabled={tabs.length === 0}
          >
            <option value="">-- {tabs.length > 0 ? 'Select Tab' : 'Fetch tabs first'} --</option>
            {tabs.map(t => <option key={t} value={t}>{t}</option>)}
          </select>

          <input 
            placeholder="QuickReply Webhook URL" 
            value={webhook} 
            onChange={e => setWebhook(e.target.value)} 
            style={styles.input} 
          />

          <button onClick={handleCreate} style={styles.submitBtn}>
            <Plus size={18} /> Create Workflow
          </button>
        </div>
      </div>

      {/* STEP 3: LIST */}
      <div style={{ marginTop: '30px' }}>
        <h3 style={{ marginBottom: '15px' }}>Active Workflows</h3>
        {automations.filter(a => a.spreadsheetId).length === 0 ? (
          <div style={{ textAlign: 'center', padding: '20px', color: '#b2bec3', border: '1px dashed #ccc', borderRadius: '8px' }}>
            No workflows found for this account.
          </div>
        ) : (
          automations.filter(a => a.spreadsheetId).map(auto => (
            <div key={auto._id} style={styles.listItem}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <strong>{auto.name}</strong>
                  {!auto.isActive && <span style={{ fontSize: '10px', color: '#d63031', fontWeight: 'bold' }}>PAUSED</span>}
                </div>
                <small style={{ color: '#636e72' }}>{auto.selectedSubsheet} | Last Row: {auto.lastSeenRow}</small>
              </div>
              <div style={{ display: 'flex', gap: '15px' }}>
                <button onClick={() => handleToggle(auto._id, auto.isActive)} style={styles.iconBtn} title={auto.isActive ? "Pause" : "Resume"}>
                  {auto.isActive ? <Pause color="#f39c12" size={20} /> : <Play color="#00b894" size={20} />}
                </button>
                <button onClick={() => handleDelete(auto._id)} style={styles.iconBtn} title="Delete">
                  <Trash2 color="#d63031" size={20} />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// --- 5. STYLES ---
const styles = {
  container: { padding: '40px max(20px, 5%)', maxWidth: '800px', margin: '0 auto', fontFamily: 'system-ui, -apple-system, sans-serif', backgroundColor: '#f9f9f9', minHeight: '100vh' },
  header: { borderBottom: '1px solid #ddd', marginBottom: '30px', paddingBottom: '10px' },
  card: { backgroundColor: 'white', padding: '25px', borderRadius: '12px', marginBottom: '20px', boxShadow: '0 4px 6px rgba(0,0,0,0.02)', border: '1px solid #eee' },
  input: { padding: '12px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '14px' },
  form: { display: 'grid', gap: '12px' },
  btn: { padding: '10px 20px', backgroundColor: '#0984e3', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: '600' },
  submitBtn: { padding: '14px', backgroundColor: '#00b894', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', fontWeight: 'bold', marginTop: '10px' },
  loginBtn: { textDecoration: 'none', backgroundColor: '#4285F4', color: 'white', padding: '12px 24px', borderRadius: '6px', display: 'inline-block', fontWeight: '600', textAlign: 'center' },
  linkedBtn: { textDecoration: 'none', backgroundColor: '#e3fcef', color: '#00b894', padding: '12px 24px', borderRadius: '6px', display: 'inline-block', border: '1px solid #00b894', fontWeight: '600', textAlign: 'center' },
  listItem: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '20px', backgroundColor: 'white', borderRadius: '10px', marginBottom: '12px', border: '1px solid #eee', boxShadow: '0 2px 4px rgba(0,0,0,0.01)' },
  iconBtn: { background: 'none', border: 'none', cursor: 'pointer', padding: '5px' }
};

export default App;