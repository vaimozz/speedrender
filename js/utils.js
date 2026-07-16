/* ============================================================
   utils.js — SpeedRender Helper Functions
   ============================================================ */

'use strict';

// ── FORMAT TIME ───────────────────────────────────────────────
function formatTime(seconds) {
  if (!isFinite(seconds) || seconds < 0) return '0:00'; // BUG-L02 FIX: handle negatif
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function formatTimecode(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 1000);
  return `${h.toString().padStart(2,'0')}:${m.toString().padStart(2,'0')}:${s.toString().padStart(2,'0')}.${ms.toString().padStart(3,'0')}`;
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

// ── SHUFFLE ────────────────────────────────────────────────────
function shuffleArray(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ── FILE HELPERS ───────────────────────────────────────────────
function getFileExt(filename) {
  return filename.split('.').pop().toLowerCase();
}

function isVideoFile(name) {
  return ['mp4','mov','avi','mkv','webm','flv','m4v','wmv'].includes(getFileExt(name));
}
function isImageFile(name) {
  return ['png','jpg','jpeg','gif','webp','bmp','svg'].includes(getFileExt(name));
}
function isAudioFile(name) {
  return ['mp3','wav','aac','ogg','flac','m4a','opus'].includes(getFileExt(name));
}

function readFileAsArrayBuffer(file) {
  return new Promise((res, rej) => {
    const reader = new FileReader();
    reader.onload = e => res(e.target.result);
    reader.onerror = rej;
    reader.readAsArrayBuffer(file);
  });
}

function readFileAsDataURL(file) {
  return new Promise((res, rej) => {
    const reader = new FileReader();
    reader.onload = e => res(e.target.result);
    reader.onerror = rej;
    reader.readAsDataURL(file);
  });
}

// ── GENERATE ID ────────────────────────────────────────────────
function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// ── CLAMP / LERP ───────────────────────────────────────────────
function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }

// ── DEBOUNCE ───────────────────────────────────────────────────
function debounce(fn, ms = 150) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
}

// ── ESCAPE HTML (BUG-018 FIX) ─────────────────────────────────
// Mencegah XSS saat nama file dimasukkan ke innerHTML
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ── TOAST NOTIFICATIONS ────────────────────────────────────────
function showToast(msg, type = 'info', duration = 3000) {
  const icons = { info: 'ℹ️', success: '✅', error: '❌', warn: '⚠️' };
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  // BUG-L08 FIX: Gunakan DOM creation alih-alih innerHTML untuk mencegah XSS
  const iconSpan = document.createElement('span');
  iconSpan.textContent = icons[type] || '';
  const msgSpan = document.createElement('span');
  msgSpan.textContent = msg;
  toast.appendChild(iconSpan);
  toast.appendChild(msgSpan);
  if (!container) { console.warn('[Toast] #toast-container not found in DOM'); return; }
  container.appendChild(toast);
  setTimeout(() => toast.remove(), duration + 300);
}

// ── RENDER LOG ─────────────────────────────────────────────────
function appendLog(msg, type = '') {
  const out = document.getElementById('render-logs-output');
  if (!out) return;
  const ts = new Date().toLocaleTimeString('id-ID', { hour12: false });
  const span = document.createElement('span');
  span.className = type ? `log-${type}` : '';
  span.textContent = `[${ts}] ${msg}`;
  out.appendChild(span);
  out.appendChild(document.createTextNode('\n'));
  out.scrollTop = out.scrollHeight;
}

// ── RESOLVE CANVAS POSITION ────────────────────────────────────
function resolvePosition(pos, cw, ch, ew, eh, margin = 20) {
  const positions = {
    tl: [margin, margin],
    tc: [cw/2 - ew/2, margin],
    tr: [cw - ew - margin, margin],
    ml: [margin, ch/2 - eh/2],
    mc: [cw/2 - ew/2, ch/2 - eh/2],
    mr: [cw - ew - margin, ch/2 - eh/2],
    bl: [margin, ch - eh - margin],
    bc: [cw/2 - ew/2, ch - eh - margin],
    br: [cw - ew - margin, ch - eh - margin],
  };
  return positions[pos] || [margin, ch - eh - margin];
}

// ── BPM DETECTION (auto) ───────────────────────────────────────
function detectBPM(audioBuffer) {
  const data = audioBuffer.getChannelData(0);
  const sampleRate = audioBuffer.sampleRate;
  const bufferSize = 2048;
  const peaks = [];

  let max = 0;
  for (let i = 0; i < data.length; i++) {
    const abs = Math.abs(data[i]);
    if (abs > max) max = abs;
  }
  const threshold = max * 0.7;

  let lastPeak = -Infinity;
  for (let i = 0; i < data.length - bufferSize; i += bufferSize) {
    let sum = 0;
    for (let j = i; j < i + bufferSize; j++) sum += Math.abs(data[j]);
    const avg = sum / bufferSize;
    if (avg > threshold && (i - lastPeak) > sampleRate * 0.3) {
      peaks.push(i / sampleRate);
      lastPeak = i;
    }
  }

  if (peaks.length < 2) return 120;
  const intervals = [];
  for (let i = 1; i < peaks.length; i++) {
    intervals.push(peaks[i] - peaks[i - 1]);
  }
  const avgInterval = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  return Math.round(60 / avgInterval);
}

// ── GLOBAL EXPORT ─────────────────────────────────────────────
window.SR_Utils = {
  formatTime, formatTimecode, formatBytes,
  shuffleArray, getFileExt, isVideoFile, isImageFile, isAudioFile,
  readFileAsArrayBuffer, readFileAsDataURL,
  genId, clamp, lerp, debounce,
  showToast, appendLog, resolvePosition, detectBPM,
  escapeHtml, // BUG-018 FIX: Fungsi sanitasi HTML untuk mencegah XSS
};
