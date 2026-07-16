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

  // ── HELPER: DOWN-SAMPLE AUDIO BUFFER ────────────────────────
  function audioBufferToWavBlob(buffer, targetSampleRate = 16000) {
    return new Promise((resolve) => {
      // FIX: Groq membatasi upload maksimal 25 MB.
      // Hitung sample rate optimal agar file WAV (16-bit mono) selalu ≤ 24.5 MB.
      const maxBytes = 24.5 * 1024 * 1024; // 24.5 MB — margin aman di bawah limit 25 MB
      const estimatedBytes = buffer.duration * targetSampleRate * 2; // 16-bit = 2 bytes/sample
      if (estimatedBytes > maxBytes) {
        const optimalRate = Math.floor(maxBytes / (buffer.duration * 2));
        targetSampleRate = Math.max(8000, Math.min(optimalRate, 16000));
        SR_Utils.appendLog(
          `[Subtitle] Audio ${buffer.duration.toFixed(0)}s terlalu besar di 16kHz — disesuaikan ke ${targetSampleRate} Hz (estimasi ${(buffer.duration * targetSampleRate * 2 / 1024 / 1024).toFixed(1)} MB)`,
          'warn'
        );
      }

      const offlineCtx = new OfflineAudioContext(1, Math.ceil(buffer.duration * targetSampleRate), targetSampleRate);

      const source = offlineCtx.createBufferSource();
      source.buffer = buffer;
      source.connect(offlineCtx.destination);
      source.start();
      
      offlineCtx.startRendering().then(renderedBuffer => {
        const length = renderedBuffer.length * 2; // 16-bit
        const arrayBuffer = new ArrayBuffer(44 + length);
        const view = new DataView(arrayBuffer);
        let offset = 0;
        
        function writeString(str) {
          for (let i = 0; i < str.length; i++) {
            view.setUint8(offset + i, str.charCodeAt(i));
          }
          offset += str.length;
        }
        
        writeString('RIFF');
        view.setUint32(offset, 36 + length, true); offset += 4;
        writeString('WAVE');
        writeString('fmt ');
        view.setUint32(offset, 16, true); offset += 4;
        view.setUint16(offset, 1, true); offset += 2;
        view.setUint16(offset, 1, true); offset += 2; // 1 channel
        view.setUint32(offset, targetSampleRate, true); offset += 4;
        view.setUint32(offset, targetSampleRate * 2, true); offset += 4;
        view.setUint16(offset, 2, true); offset += 2;
        view.setUint16(offset, 16, true); offset += 2;
        writeString('data');
        view.setUint32(offset, length, true); offset += 4;
        
        const channel = renderedBuffer.getChannelData(0);
        for (let i = 0; i < renderedBuffer.length; i++) {
          let sample = Math.max(-1, Math.min(1, channel[i]));
          sample = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
          view.setInt16(offset, sample, true);
          offset += 2;
        }
        resolve(new Blob([view], { type: 'audio/wav' }));
      });
    });
  }

  // ── GROQ WHISPER TRANSCRIBE ─────────────────────────────────────
  async function transcribeWithGroq(audioBuffer, lang = 'id') {
    const apiKey = getApiKey();
    if (!apiKey) {
      SR_Utils.showToast('Masukkan Groq API Key terlebih dahulu!', 'error');
      return null;
    }

    const statusEl = document.getElementById('karaoke-ready-status');
    if (statusEl) {
      statusEl.style.display = 'block';
      statusEl.style.color = '#3b82f6';
      statusEl.textContent = '⚙️ Mengompres audio (16kHz)...';
    }
    SR_Utils.appendLog('[Subtitle] Mengompres audio menjadi 16kHz Mono untuk Groq...', 'info');

    try {
      // 1. Compress Audio
      const compressedBlob = await audioBufferToWavBlob(audioBuffer, 16000);
      const file = new File([compressedBlob], 'audio.wav', { type: 'audio/wav' });
      SR_Utils.appendLog(`[Subtitle] Audio terkompres: ${(file.size / 1024 / 1024).toFixed(2)} MB`, 'info');

      // 2. Upload and Transcribe
      if (statusEl) statusEl.textContent = '☁️ Mengirim ke Groq Whisper AI...';
      
      const formData = new FormData();
      formData.append('file', file);
      formData.append('model', 'whisper-large-v3');
      formData.append('response_format', 'verbose_json');
      if (lang && lang !== 'auto') {
        formData.append('language', lang);
      }
      
      const startTime = performance.now();
      const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`
        },
        body: formData
      });
      
      if (!res.ok) {
        let errMsg = 'Gagal transkripsi via Groq.';
        try {
          const errData = await res.json();
          if (errData.error?.message) errMsg += ' Detail: ' + errData.error.message;
        } catch(e) {}
        throw new Error(errMsg);
      }
      
      const finalData = await res.json();
      const durationStr = ((performance.now() - startTime) / 1000).toFixed(1) + 's';
      SR_Utils.appendLog(`[Subtitle] Transkripsi selesai dalam ${durationStr}!`, 'success');
      
      // 3. Parse Segments
      const rawSegments = finalData.segments || [];
      subtitles = [];
      
      for (const seg of rawSegments) {
         if (!seg.text.trim()) continue;
         subtitles.push({
           id: SR_Utils.genId(),
           start: seg.start,
           end: seg.end,
           text: seg.text.trim()
         });
      }

      if (statusEl) {
        statusEl.style.color = '#10b981';
        statusEl.textContent = `✅ ${subtitles.length} baris teks berhasil dibuat! (${durationStr})`;
      }
      SR_Utils.showToast(`${subtitles.length} baris lirik dihasilkan!`, 'success');

      renderSubtitleList();
      addSubtitleToTimeline();
      return subtitles;

    } catch (err) {
      if (statusEl) {
        statusEl.style.color = '#ef4444';
        statusEl.textContent = `❌ Error: ${err.message}`;
      }
      SR_Utils.showToast('Gagal memproses lirik', 'error');
      SR_Utils.appendLog(`[Subtitle] Error: ${err.message}`, 'error');
      return null;
    }
  }

  // BUG-G FIX: Baca Groq API key, bukan AssemblyAI key
  function getApiKey() {
    return (
      document.getElementById('groq-api-key')?.value ||
      document.getElementById('settings-groq-key')?.value ||
      localStorage.getItem('sr_groq_key') || ''
    ).trim();
  }

  // ── UPDATE CURRENT SUBTITLE ────────────────────────────────────────────────
  function updateCurrentSubtitle(t) {
    const sub = subtitles.find(s => t >= s.start && t <= s.end);
    if (sub) {
      window.CanvasRenderer?.setCurrentSubtitle({
        text: sub.text,
        size:     subStyle.size   || 36,
        font:     subStyle.font   || 'Inter',
        rotation: subStyle.rotation || 0,
        color:    subStyle.color  || '#FFFFFF',
        highlightColor: subStyle.highlightColor || '#FFD700',
        strokeColor: subStyle.strokeColor || '#000000',
        transformMode: subStyle.transformMode || 'normal',
        // FIX LIRIK: subStyle pakai 'boxStyle', tapi drawSubtitle expects 'style'
        style:    subStyle.boxStyle || subStyle.style || 'shadow',
        offsetX:  subStyle.offsetX || 0,
        offsetY:  subStyle.offsetY || 0,
        customY:  subStyle.customY,
        align:    subStyle.align || 'center',
        isBold:   subStyle.isBold ?? true,
        isItalic: subStyle.isItalic ?? false,
        skewX:    subStyle.skewX || 0,
        // FIX LIRIK: default active = true (tampil), bukan false (tersembunyi)
        active:   subStyle.active !== false,
        allSubs:  subtitles,
        currentTime: t
      });
    } else {
      // Jika tidak ada sub yang aktif, tetap kirim data agar efek multi-line scroll jalan
      window.CanvasRenderer?.setCurrentSubtitle({
        active: subStyle.active !== false,
        allSubs: subtitles,
        currentTime: t,
        size: subStyle.size || 36,
        font: subStyle.font || 'Inter',
        rotation: subStyle.rotation || 0,
        color: subStyle.color || '#FFFFFF',
        highlightColor: subStyle.highlightColor || '#FFD700',
        strokeColor: subStyle.strokeColor || '#000000',
        transformMode: subStyle.transformMode || 'normal',
        style: subStyle.boxStyle || subStyle.style || 'shadow',
        offsetX: subStyle.offsetX || 0,
        offsetY: subStyle.offsetY || 0,
        customX: subStyle.customX,
        customY: subStyle.customY,
        align: subStyle.align || 'center',
        isBold: subStyle.isBold ?? true,
        isItalic: subStyle.isItalic ?? false,
        skewX: subStyle.skewX || 0
      });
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
    const el = document.getElementById('lyrics-editor-list');
    const countEl = document.getElementById('lyric-line-count');
    if (countEl) countEl.textContent = subtitles.length;
    if (!el) return;
    if (subtitles.length === 0) {
      el.innerHTML = '<p class="empty-hint">Belum ada lirik.</p>';
      return;
    }
    el.innerHTML = subtitles.map((sub, i) => `
      <div class="subtitle-item">
        <div class="subtitle-time">${SR_Utils.formatTimecode(sub.start)}<br>${SR_Utils.formatTimecode(sub.end)}</div>
        <textarea class="subtitle-text-edit" data-id="${sub.id}" rows="2">${SR_Utils.escapeHtml(sub.text)}</textarea>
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
    subStyle.font = document.getElementById('sub-font')?.value || 'Inter';
    subStyle.rotation = parseInt(document.getElementById('sub-rotation')?.value || 0);
    subStyle.color = document.getElementById('sub-color')?.value || '#FFFFFF';
    subStyle.boxStyle = document.getElementById('sub-box-style')?.value || 'shadow';
    subStyle.transformMode = document.getElementById('sub-transform-mode')?.value || 'normal';
    subStyle.offsetX = parseInt(document.getElementById('sub-offset-x')?.value || 0);
    subStyle.offsetY = parseInt(document.getElementById('sub-offset-y')?.value || 0);
    subStyle.align = document.querySelector('.pill-group [data-align].active')?.dataset.align || 'center';
    subStyle.karaoke = document.getElementById('sub-karaoke')?.checked || false;
  }

  function updateStyle(cfg) {
    if (cfg) Object.assign(subStyle, cfg);
    if (window.CanvasRenderer && window.AudioEngine) {
      updateCurrentSubtitle(window.AudioEngine.getCurrentTime?.() || 0);
      window.CanvasRenderer.drawFrame?.(); // Memaksa canvas menggambar ulang meskipun sedang pause
    }
  }

  // ── EXPORT SRT ────────────────────────────────────────────────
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

  // ── LRCLIB FETCH ──────────────────────────────────────────────
  function importLRC(lrcText) {
    const lines = lrcText.split('\n');
    subtitles = [];
    const timeRegex = /\[(\d{2}):(\d{2}\.\d{2})\]/;
    let lastTime = 0;
    let lastText = '';
    for (const line of lines) {
      const match = timeRegex.exec(line);
      if (match) {
        const min = parseInt(match[1]);
        const sec = parseFloat(match[2]);
        const time = min * 60 + sec;
        const text = line.replace(timeRegex, '').trim();
        if (lastText) {
          subtitles.push({ id: SR_Utils.genId(), start: lastTime, end: time, text: lastText });
        }
        lastTime = time;
        lastText = text;
      }
    }
    if (lastText) {
      subtitles.push({ id: SR_Utils.genId(), start: lastTime, end: lastTime + 5, text: lastText });
    }
    renderSubtitleList();
    addSubtitleToTimeline();
  }

  async function fetchFromLRCLIB(query) {
    try {
      const res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      if (data && data.length > 0) {
        const item = data.find(d => d.syncedLyrics);
        if (item && item.syncedLyrics) {
          importLRC(item.syncedLyrics);
          SR_Utils.showToast('Lirik berhasil di-fetch dari LRCLIB', 'success');
          return true;
        }
      }
      SR_Utils.showToast('Lirik tidak ditemukan di LRCLIB', 'error');
      return false;
    } catch(err) {
      SR_Utils.showToast('Gagal mem-fetch dari LRCLIB', 'error');
      return false;
    }
  }

  return {
    transcribeWithGroq,
    updateCurrentSubtitle,
    addManualSubtitle,
    syncStyle,
    updateStyle,
    exportSRT,
    fetchFromLRCLIB,
    get subtitles() { return subtitles; },
    get subStyle() { return subStyle; },
  };
})();

window.SubtitleEngine = SubtitleEngine;
