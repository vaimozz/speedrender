/* ============================================================
   subtitle.js — Groq Whisper API Integration
   ============================================================ */

'use strict';

const SubtitleEngine = (() => {
  let subtitles = [];   // [{ id, start, end, text }]
  let subStyle = {
    size: 36,
    color: '#FFFFFF',
    boxStyle: 'shadow',
    position: 'bottom',
    karaoke: false,
  };
  let currentSubIdx = -1;

  // ── GROQ TRANSCRIBE ───────────────────────────────────────────
  async function transcribeWithGroq(audioFile, lang = 'id') {
    const apiKey = getApiKey();
    if (!apiKey) {
      SR_Utils.showToast('Masukkan Groq API Key terlebih dahulu!', 'error');
      return null;
    }

    const statusEl = document.getElementById('subtitle-status');
    statusEl.style.display = '';
    statusEl.className = 'status-info';
    statusEl.textContent = '🎙️ Mengirim audio ke Groq Whisper...';
    SR_Utils.appendLog('[Subtitle] Memulai transkripsi dengan Groq Whisper...', 'info');

    try {
      const formData = new FormData();
      formData.append('file', audioFile, audioFile.name);
      formData.append('model', 'whisper-large-v3');
      formData.append('response_format', 'verbose_json');
      formData.append('timestamp_granularities[]', 'segment');
      if (lang !== 'auto') formData.append('language', lang);

      const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiKey}` },
        body: formData,
      });

      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error?.message || `HTTP ${response.status}`);
      }

      const data = await response.json();
      SR_Utils.appendLog(`[Subtitle] Transkripsi selesai: ${data.segments?.length || 0} segmen`, 'success');

      subtitles = (data.segments || []).map(seg => ({
        id: SR_Utils.genId(),
        start: seg.start,
        end: seg.end,
        text: seg.text.trim(),
      }));

      statusEl.className = 'status-info success';
      statusEl.textContent = `✅ ${subtitles.length} baris subtitle berhasil dibuat!`;
      SR_Utils.showToast(`${subtitles.length} subtitle dihasilkan!`, 'success');

      renderSubtitleList();
      addSubtitleToTimeline();
      return subtitles;

    } catch (err) {
      statusEl.className = 'status-info error';
      statusEl.textContent = `❌ Gagal: ${err.message}`;
      SR_Utils.appendLog(`[Subtitle] Error: ${err.message}`, 'error');
      SR_Utils.showToast('Transkripsi gagal: ' + err.message, 'error');
      return null;
    }
  }

  function getApiKey() {
    return (
      document.getElementById('groq-api-key')?.value ||
      document.getElementById('settings-groq-key')?.value ||
      localStorage.getItem('sr_groq_key') || ''
    ).trim();
  }

  // ── UPDATE CURRENT SUBTITLE ────────────────────────────────────
  function updateCurrentSubtitle(t) {
    const sub = subtitles.find(s => t >= s.start && t <= s.end);
    if (sub) {
      window.CanvasRenderer?.setCurrentSubtitle({
        text: sub.text,
        ...subStyle,
      });
    } else {
      window.CanvasRenderer?.setCurrentSubtitle(null);
    }
  }

  // ── ADD MANUAL SUBTITLE ────────────────────────────────────────
  function addManualSubtitle(start = 0, end = 3, text = 'Subtitle baru') {
    subtitles.push({ id: SR_Utils.genId(), start, end, text });
    renderSubtitleList();
    addSubtitleToTimeline();
  }

  // ── RENDER LIST ───────────────────────────────────────────────
  function renderSubtitleList() {
    const el = document.getElementById('subtitle-editor-list');
    if (!el) return;
    if (subtitles.length === 0) {
      el.innerHTML = '<p class="empty-hint">Generate subtitle atau tambah manual.</p>';
      return;
    }
    el.innerHTML = subtitles.map((sub, i) => `
      <div class="subtitle-item">
        <div class="subtitle-time">${SR_Utils.formatTimecode(sub.start)}<br>${SR_Utils.formatTimecode(sub.end)}</div>
        <textarea class="subtitle-text-edit" data-id="${sub.id}" rows="2">${sub.text}</textarea>
        <button class="asset-item-del" data-del="${sub.id}" style="opacity:1;color:#ef4444">✕</button>
      </div>
    `).join('');

    el.querySelectorAll('.subtitle-text-edit').forEach(ta => {
      ta.addEventListener('input', () => {
        const sub = subtitles.find(s => s.id === ta.dataset.id);
        if (sub) sub.text = ta.value;
      });
    });
    el.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', () => {
        subtitles = subtitles.filter(s => s.id !== btn.dataset.del);
        renderSubtitleList();
        addSubtitleToTimeline();
      });
    });
  }

  function addSubtitleToTimeline() {
    if (!window.Timeline) return;
    // Clear existing subtitle clips
    window.Timeline.clips.subtitle = [];
    subtitles.forEach(sub => {
      window.Timeline.addClip('subtitle', {
        id: sub.id,
        name: sub.text.slice(0, 20),
        start: sub.start,
        end: sub.end,
      });
    });
  }

  // ── STYLE SYNC ────────────────────────────────────────────────
  function syncStyle() {
    subStyle.size = parseInt(document.getElementById('sub-size')?.value || 36);
    subStyle.color = document.getElementById('sub-color')?.value || '#FFFFFF';
    subStyle.boxStyle = document.getElementById('sub-box-style')?.value || 'shadow';
    subStyle.position = document.getElementById('sub-position')?.value || 'bottom';
    subStyle.karaoke = document.getElementById('sub-karaoke')?.checked || false;
  }

  // ── EXPORT SRT ────────────────────────────────────────────────
  function exportSRT() {
    if (subtitles.length === 0) {
      SR_Utils.showToast('Belum ada subtitle untuk diekspor', 'warn');
      return;
    }
    const lines = subtitles.map((sub, i) => {
      const ts = t => {
        const h = Math.floor(t/3600), m = Math.floor((t%3600)/60), s = Math.floor(t%60), ms = Math.round((t%1)*1000);
        return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')},${String(ms).padStart(3,'0')}`;
      };
      return `${i+1}\n${ts(sub.start)} --> ${ts(sub.end)}\n${sub.text}`;
    });
    const blob = new Blob([lines.join('\n\n')], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'subtitle.srt';
    a.click();
    SR_Utils.showToast('File SRT diunduh', 'success');
  }

  return {
    transcribeWithGroq,
    updateCurrentSubtitle,
    addManualSubtitle,
    syncStyle,
    exportSRT,
    get subtitles() { return subtitles; },
    get subStyle() { return subStyle; },
  };
})();

window.SubtitleEngine = SubtitleEngine;
