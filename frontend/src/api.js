import axios from 'axios';

const API_BASE = 'http://localhost:3000';

export const getAutomations  = (userId)         => axios.get(`${API_BASE}/sync-list/${userId}`);
export const getTabs         = (userId, sheetId) => axios.get(`${API_BASE}/get-tabs/${userId}?sheetId=${sheetId}`);
export const createAutomation = (data)           => axios.get(`${API_BASE}/create-automation`, { params: data });
export const deleteAutomation = (id)             => axios.delete(`${API_BASE}/delete/${id}`);
export const toggleAutomation = (id, active)     => axios.patch(`${API_BASE}/toggle/${id}?active=${active}`);