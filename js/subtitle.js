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

  // ── ASSEMBLYAI TRANSCRIBE ─────────────────────────────────────
  async function transcribeWithAssemblyAI(audioBuffer, lang = 'id') {
    const apiKey = getApiKey();
    if (!apiKey) {
      SR_Utils.showToast('Masukkan AssemblyAI API Key terlebih dahulu!', 'error');
      return null;
    }

    const statusEl = document.getElementById('karaoke-ready-status');
    if (statusEl) {
      statusEl.style.display = 'block';
      statusEl.style.color = '#3b82f6';
      statusEl.textContent = '⚙️ Mengompres audio (16kHz)...';
    }
    SR_Utils.appendLog('[Subtitle] Mengompres audio menjadi 16kHz Mono untuk AssemblyAI...', 'info');

    try {
      // 1. Compress Audio
      const compressedBlob = await audioBufferToWavBlob(audioBuffer, 16000);
      SR_Utils.appendLog(`[Subtitle] Audio terkompres: ${(compressedBlob.size / 1024 / 1024).toFixed(2)} MB`, 'info');

      // 2. Upload Audio
      if (statusEl) statusEl.textContent = '☁️ Mengunggah file audio ke AssemblyAI...';
      const uploadRes = await fetch('https://api.assemblyai.com/v2/upload', {
        method: 'POST',
        headers: {
          'Authorization': apiKey
        },
        body: compressedBlob
      });
      if (!uploadRes.ok) {
        let errMsg = 'Gagal mengunggah file audio ke AssemblyAI.';
        try {
          const errData = await uploadRes.json();
          if (errData.error) errMsg += ' Detail: ' + errData.error;
        } catch(e) {}
        throw new Error(errMsg);
      }
      const uploadData = await uploadRes.json();
      const uploadUrl = uploadData.upload_url;

      // 3. Request Transcription
      if (statusEl) statusEl.textContent = '🧠 Memulai transkripsi teks...';
      const transcriptBody = { audio_url: uploadUrl };
      if (lang === 'auto' || !lang) {
        transcriptBody.language_detection = true;
      } else {
        transcriptBody.language_code = lang;
      }

      const transcriptRes = await fetch('https://api.assemblyai.com/v2/transcript', {
        method: 'POST',
        headers: {
          'Authorization': apiKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(transcriptBody)
      });
      if (!transcriptRes.ok) throw new Error('Gagal memulai proses transkripsi.');
      const transcriptData = await transcriptRes.json();
      const transcriptId = transcriptData.id;

      // 4. Poll until completed
      let isCompleted = false;
      let finalData = null;
      // BUG-017 FIX: Tambah maxRetries untuk mencegah polling infinite jika API hang
      // 60 percobaan * 3 detik = 3 menit maksimum
      const MAX_RETRIES = 60;
      let retries = 0;
      while (!isCompleted) {
        if (retries >= MAX_RETRIES) {
          throw new Error(`Timeout: Transkripsi tidak selesai dalam ${MAX_RETRIES * 3} detik. Coba lagi.`);
        }
        retries++;
        if (statusEl) statusEl.textContent = `⏳ AI sedang memproses... (${retries}/${MAX_RETRIES})`;
        await new Promise(r => setTimeout(r, 3000)); // wait 3 seconds
        const pollRes = await fetch(`https://api.assemblyai.com/v2/transcript/${transcriptId}`, {
          headers: { 'Authorization': apiKey }
        });
        const pollData = await pollRes.json();
        
        if (pollData.status === 'completed') {
          isCompleted = true;
          finalData = pollData;
        } else if (pollData.status === 'error') {
          throw new Error('AssemblyAI Error: ' + pollData.error);
        }
      }

      // 5. Parse AssemblyAI Words into Segments
      SR_Utils.appendLog(`[Subtitle] Transkripsi selesai!`, 'success');
      const words = finalData.words || [];
      subtitles = [];
      
      // Group words into short lines (approx 6 words per line or on punctuation)
      let currentLine = [];
      for (let i = 0; i < words.length; i++) {
        currentLine.push(words[i]);
        const w = words[i].text;
        const hasPunctuation = /[.,?!]/.test(w);
        
        if (currentLine.length >= 6 || hasPunctuation || i === words.length - 1) {
          subtitles.push({
            id: SR_Utils.genId(),
            start: currentLine[0].start / 1000,
            end: currentLine[currentLine.length - 1].end / 1000,
            text: currentLine.map(x => x.text).join(' ')
          });
          currentLine = [];
        }
      }

      if (statusEl) {
        statusEl.style.color = '#10b981';
        statusEl.textContent = `✅ ${subtitles.length} baris teks berhasil dibuat!`;
      }
      SR_Utils.showToast(`${subtitles.length} baris lirik dihasilkan!`, 'success');

      renderSubtitleList();
      addSubtitleToTimeline();
      return subtitles;

    } catch (err) {
      if (statusEl) {
        statusEl.style.color = '#ef4444';
        statusEl.textContent = `❌ Gagal: ${err.message}`;
      }
      SR_Utils.appendLog(`[Subtitle] Error: ${err.message}`, 'error');
      SR_Utils.showToast('Transkripsi gagal: ' + err.message, 'error');
      return null;
    }
  }

  function getApiKey() {
    return (
      document.getElementById('assembly-api-key')?.value ||
      document.getElementById('settings-assembly-key')?.value ||
      localStorage.getItem('sr_assembly_key') || ''
    ).trim();
  }

  // ── UPDATE CURRENT SUBTITLE ────────────────────────────────────────────────
  function updateCurrentSubtitle(t) {
    const sub = subtitles.find(s => t >= s.start && t <= s.end);
    if (sub) {
      window.CanvasRenderer?.setCurrentSubtitle({
        text: sub.text,
        size:     subStyle.size   || 36,
        color:    subStyle.color  || '#FFFFFF',
        // FIX LIRIK: subStyle pakai 'boxStyle', tapi drawSubtitle expects 'style'
        style:    subStyle.boxStyle || subStyle.style || 'shadow',
        // FIX LIRIK: subStyle pakai 'position', tapi drawSubtitle expects 'posY'
        posY:     subStyle.posY || subStyle.position || 'bottom',
        // FIX LIRIK: default active = true (tampil), bukan false (tersembunyi)
        active:   subStyle.active !== false,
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

  function updateStyle(cfg) {
    if (cfg) Object.assign(subStyle, cfg);
    // BUG-007 FIX: AudioEngine tidak memiliki property currentTime
    // Yang benar adalah memanggil fungsi getCurrentTime()
    if (window.CanvasRenderer && window.AudioEngine) {
      updateCurrentSubtitle(window.AudioEngine.getCurrentTime?.() || 0);
    }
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
    transcribeWithAssemblyAI,
    updateCurrentSubtitle,
    addManualSubtitle,
    syncStyle,
    updateStyle,
    exportSRT,
    get subtitles() { return subtitles; },
    get subStyle() { return subStyle; },
  };
})();

window.SubtitleEngine = SubtitleEngine;
