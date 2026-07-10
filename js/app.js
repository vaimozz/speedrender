/* ============================================================
   app.js — SpeedRender Main Application Controller
   ============================================================ */

'use strict';

document.addEventListener('DOMContentLoaded', () => {
  // ── INIT ────────────────────────────────────────────────────
  CanvasRenderer.init(document.getElementById('main-canvas'));
  Timeline.initSeek();
  Timeline.renderRuler();
  checkWebCodecsSupport();
  loadSettings();
  setupBrowserInfo();

  // Register beat callback — canvas visual effects
  AudioEngine.onBeat(beatData => {
    CanvasRenderer.onBeatHit(beatData);
  });


  // Timeline seek event
  window.addEventListener('timeline-seek', e => {
    const t = e.detail.time;
    if (window._previewVideo) window._previewVideo.currentTime = t;
    Timeline.setCurrentTime(t);
    CanvasRenderer.setCurrentTime(t);
    SubtitleEngine.updateCurrentSubtitle(t);
  });

  // ── TAB SWITCHING ────────────────────────────────────────────
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${tab}`)?.classList.add('active');
    });
  });

  // ── MEDIA IMPORT ─────────────────────────────────────────────
  setupDropZone('drop-zone-media', 'input-media', handleMediaFiles);
  document.getElementById('input-media').addEventListener('change', e => handleMediaFiles(e.target.files));

  function handleMediaFiles(files) {
    Array.from(files).forEach(file => addMediaFile(file));
  }

  const mediaItems = [];
  function addMediaFile(file) {
    const id = SR_Utils.genId();
    const url = URL.createObjectURL(file);
    const isVid = SR_Utils.isVideoFile(file.name);
    const isImg = SR_Utils.isImageFile(file.name);
    if (!isVid && !isImg) { SR_Utils.showToast('Format tidak didukung: ' + file.name, 'warn'); return; }

    const item = { id, name: file.name, url, type: isVid ? 'video' : 'image', file };
    mediaItems.push(item);
    renderMediaList();

    // Load first media as preview
    if (mediaItems.length === 1) loadMediaPreview(item);
    SR_Utils.appendLog(`[Media] "${file.name}" ditambahkan (${SR_Utils.formatBytes(file.size)})`, 'info');
  }

  function renderMediaList() {
    const list = document.getElementById('media-list');
    if (!list) return;
    if (mediaItems.length === 0) {
      list.innerHTML = '<p class="empty-hint">Belum ada media. Import file di atas.</p>';
      return;
    }
    list.innerHTML = mediaItems.map(item => `
      <div class="asset-item" data-id="${item.id}">
        <div class="asset-item-thumb">${item.type === 'video' ? '🎬' : '🖼️'}</div>
        <div class="asset-item-info">
          <div class="asset-item-name">${item.name}</div>
          <div class="asset-item-meta">${item.type}</div>
        </div>
        <button class="asset-item-del" data-del="${item.id}">✕</button>
      </div>
    `).join('');

    list.querySelectorAll('.asset-item').forEach(el => {
      el.addEventListener('click', e => {
        if (e.target.closest('[data-del]')) return;
        const item = mediaItems.find(m => m.id === el.dataset.id);
        if (item) loadMediaPreview(item);
      });
    });
    list.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const idx = mediaItems.findIndex(m => m.id === btn.dataset.del);
        if (idx !== -1) {
          URL.revokeObjectURL(mediaItems[idx].url);
          mediaItems.splice(idx, 1);
          renderMediaList();
        }
      });
    });
  }

  function loadMediaPreview(item) {
    if (item.type === 'video') {
      const vid = document.createElement('video');
      vid.src = item.url;
      vid.crossOrigin = 'anonymous';
      vid.preload = 'auto';
      vid.muted = true;
      vid.loop = true;
      vid.addEventListener('loadedmetadata', () => {
        window._previewVideo = vid;
        CanvasRenderer.setMediaSource('video', vid);
        const dur = vid.duration;
        Timeline.setDuration(dur);
        Timeline.addClip('video', { id: item.id, name: item.name, start: 0, end: dur });
        document.getElementById('canvas-duration').textContent = `Durasi: ${SR_Utils.formatTime(dur)}`;
      });
      vid.load();
    } else {
      const img = new Image();
      img.onload = () => {
        CanvasRenderer.setMediaSource('image', img);
        Timeline.setDuration(10);
        Timeline.addClip('video', { id: item.id, name: item.name, start: 0, end: 10 });
      };
      img.src = item.url;
    }
    SR_Utils.showToast(`"${item.name}" dimuat ke preview`, 'info');
  }

  // ── AUDIO IMPORT ─────────────────────────────────────────────
  setupDropZone('drop-zone-audio', 'input-audio', handleAudioFiles);
  document.getElementById('input-audio').addEventListener('change', e => handleAudioFiles(e.target.files));

  async function handleAudioFiles(files) {
    for (const file of Array.from(files)) {
      if (!SR_Utils.isAudioFile(file.name)) {
        SR_Utils.showToast('Bukan file audio: ' + file.name, 'warn');
        continue;
      }
      try {
        const item = await AudioEngine.loadAudioFile(file);
        renderAudioList();
        Timeline.addClip('audio', { id: item.id, name: item.name, start: 0, end: item.duration });
        if (AudioEngine.audioBuffers.length === 1) {
          updateAudioDuration(item.duration);
        }
      } catch(err) {
        SR_Utils.showToast('Gagal memuat audio: ' + err.message, 'error');
      }
    }
  }

  function renderAudioList() {
    const list = document.getElementById('audio-list');
    if (!list) return;
    const buffers = AudioEngine.audioBuffers;
    if (buffers.length === 0) {
      list.innerHTML = '<p class="empty-hint">Belum ada audio. Import file di atas.</p>';
      return;
    }
    list.innerHTML = buffers.map((item, i) => `
      <div class="asset-item ${AudioEngine.currentIndex === i ? 'active' : ''}" data-id="${item.id}">
        <div class="asset-item-thumb">🎵</div>
        <div class="asset-item-info">
          <div class="asset-item-name">${item.name}</div>
          <div class="asset-item-meta">${SR_Utils.formatTime(item.duration)} • BPM: ${AudioEngine.bpmData[item.id] || '—'}</div>
        </div>
        <button class="asset-item-del" data-del="${item.id}">✕</button>
      </div>
    `).join('');

    list.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        AudioEngine.removeAudio(btn.dataset.del);
        renderAudioList();
      });
    });
  }

  function updateAudioDuration(dur) {
    if (!window._previewVideo) {
      Timeline.setDuration(dur);
      document.getElementById('canvas-duration').textContent = `Durasi: ${SR_Utils.formatTime(dur)}`;
    }
  }

  // ── SHUFFLE AUDIO ─────────────────────────────────────────────
  document.getElementById('btn-shuffle-audio').addEventListener('click', () => {
    AudioEngine.shuffleAudio();
    renderAudioList();
    SR_Utils.showToast('Urutan audio diacak!', 'success');
  });

  // ── VOLUME ───────────────────────────────────────────────────
  document.getElementById('master-volume').addEventListener('input', e => {
    const val = e.target.value;
    document.getElementById('master-volume-val').textContent = val + '%';
    AudioEngine.setVolume(parseInt(val));
  });

  // ── SPECTRUM TOGGLE & CARDS ──────────────────────────────────
  document.getElementById('toggle-spectrum').addEventListener('change', e => {
    const on = e.target.checked;
    document.getElementById('spectrum-opts').style.display = on ? '' : 'none';
    updateSpectrum();
  });

  // Spectrum style cards
  document.querySelectorAll('.spectrum-style-card').forEach(card => {
    card.addEventListener('click', () => {
      document.querySelectorAll('.spectrum-style-card').forEach(c => c.classList.remove('active'));
      card.classList.add('active');
      document.getElementById('spectrum-style').value = card.dataset.style;
      updateSpectrum();
    });
  });

  // Spectrum position buttons
  document.querySelectorAll('[data-specpos]').forEach(btn => {
    btn.addEventListener('click', () => {
      btn.closest('.btn-group')?.querySelectorAll('.btn-align').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('spectrum-position').value = btn.dataset.specpos;
      updateSpectrum();
    });
  });

  ['spectrum-color'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', updateSpectrum);
  });

  // Spectrum height/opacity sliders
  document.getElementById('spectrum-height')?.addEventListener('input', e => {
    document.getElementById('spectrum-height-val').textContent = e.target.value + '%';
    updateSpectrum();
  });
  document.getElementById('spectrum-opacity')?.addEventListener('input', e => {
    document.getElementById('spectrum-opacity-val').textContent = e.target.value + '%';
    updateSpectrum();
  });

  function updateSpectrum() {
    const on = document.getElementById('toggle-spectrum').checked;
    CanvasRenderer.setSpectrumEnabled(
      on,
      document.getElementById('spectrum-style').value,
      document.getElementById('spectrum-color').value,
      document.getElementById('spectrum-position').value,
      parseInt(document.getElementById('spectrum-height')?.value || 35),
      parseInt(document.getElementById('spectrum-opacity')?.value || 80),
      document.getElementById('spectrum-glow')?.checked !== false,
    );
  }

  // ── BEAT BG & CARDS ───────────────────────────────────────────
  document.getElementById('toggle-beat-bg').addEventListener('change', e => {
    const on = e.target.checked;
    document.getElementById('beat-bg-opts').style.display = on ? '' : 'none';
    updateBeatBg();
  });

  // Beat effect cards
  document.querySelectorAll('.beat-effect-card').forEach(card => {
    card.addEventListener('click', () => {
      document.querySelectorAll('.beat-effect-card').forEach(c => c.classList.remove('active'));
      card.classList.add('active');
      document.getElementById('beat-bg-effect').value = card.dataset.effect;
      updateBeatBg();
    });
  });

  // Beat intensity slider
  document.getElementById('beat-intensity')?.addEventListener('input', e => {
    document.getElementById('beat-intensity-val').textContent = e.target.value;
    AudioEngine.setBeatSensitivity(parseInt(e.target.value));
    updateBeatBg();
  });

  document.getElementById('beat-sensitivity')?.addEventListener('input', e => {
    document.getElementById('beat-sensitivity-val').textContent = e.target.value;
    AudioEngine.setBeatSensitivity(parseInt(e.target.value));
  });

  function updateBeatBg() {
    const on = document.getElementById('toggle-beat-bg').checked;
    CanvasRenderer.setBeatBg(on, document.getElementById('beat-bg-effect').value);
  }

  // ── BPM PULSE ANIMATION ────────────────────────────────────────
  AudioEngine.onBeat(beatData => {
    // Update BPM display
    const bpmEl = document.getElementById('bpm-live');
    if (bpmEl && AudioEngine.audioBuffers.length > 0) {
      const curId = AudioEngine.audioBuffers[AudioEngine.currentIndex]?.id;
      if (curId && AudioEngine.bpmData[curId]) {
        bpmEl.textContent = AudioEngine.bpmData[curId];
      }
    }
    // Pulse the BPM display
    const pulse = document.getElementById('bpm-pulse');
    if (pulse) {
      pulse.classList.remove('active');
      void pulse.offsetWidth; // force reflow
      pulse.classList.add('active');
    }
    // Pulse the active beat card
    const activeCard = document.querySelector('.beat-effect-card.active');
    if (activeCard) {
      activeCard.classList.remove('beating');
      void activeCard.offsetWidth;
      activeCard.classList.add('beating');
    }
  });

  // ── PARTICLE TOGGLE ────────────────────────────────────────────
  function updateParticles() {
    const enabled = document.getElementById('toggle-particles')?.checked || false;
    const type    = document.getElementById('particle-type')?.value   || 'star';
    const count   = parseInt(document.getElementById('particle-count')?.value || 50);
    const color   = document.getElementById('particle-color')?.value  || '#7C3AED';
    const beat    = document.getElementById('particle-beat-sync')?.checked !== false;
    CanvasRenderer.setParticles(enabled, type, count, color, beat);
  }

  document.getElementById('toggle-particles')?.addEventListener('change', e => {
    document.getElementById('particle-opts').style.display = e.target.checked ? '' : 'none';
    updateParticles();
  });
  document.getElementById('particle-count')?.addEventListener('input', e => {
    document.getElementById('particle-count-val').textContent = e.target.value;
    updateParticles();
  });
  ['particle-type','particle-color','particle-beat-sync'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', updateParticles);
  });

  // ── AUDIO FADE SLIDERS ─────────────────────────────────────────
  document.getElementById('audio-fade-in')?.addEventListener('input', e => {
    document.getElementById('audio-fade-in-val').textContent = parseFloat(e.target.value).toFixed(1) + 's';
  });
  document.getElementById('audio-fade-out')?.addEventListener('input', e => {
    document.getElementById('audio-fade-out-val').textContent = parseFloat(e.target.value).toFixed(1) + 's';
  });


  // ── TEXT ─────────────────────────────────────────────────────
  document.getElementById('btn-add-text').addEventListener('click', () => {
    const item = OverlayManager.addTextItem({ text: 'Teks Baru', y: 0.8 });
    OverlayManager.selectTextItem(item.id);
    SR_Utils.showToast('Teks ditambahkan', 'success');
    Timeline.addClip('text', { id: item.id, name: item.text, start: 0, end: 5 });
  });
  document.getElementById('btn-apply-text').addEventListener('click', () => {
    OverlayManager.applyTextEditor();
  });
  document.querySelectorAll('.btn-align').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.btn-align').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  // ── LOGO ─────────────────────────────────────────────────────
  document.getElementById('input-logo').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      document.getElementById('logo-settings').style.display = '';
      CanvasRenderer.setLogo(img, {
        size: parseInt(document.getElementById('logo-size').value),
        opacity: parseInt(document.getElementById('logo-opacity').value),
        position: document.querySelector('.pos-btn.active')?.dataset.pos || 'br',
      });
      SR_Utils.showToast('Logo dimuat', 'success');
      SR_Utils.appendLog(`[Logo] "${file.name}" dimuat sebagai watermark`, 'info');
    };
    img.src = url;
  });

  // Logo controls
  document.getElementById('logo-size').addEventListener('input', e => {
    document.getElementById('logo-size-val').textContent = e.target.value + 'px';
    CanvasRenderer.setLogoConfig({ size: parseInt(e.target.value) });
  });
  document.getElementById('logo-opacity').addEventListener('input', e => {
    document.getElementById('logo-opacity-val').textContent = e.target.value + '%';
    CanvasRenderer.setLogoConfig({ opacity: parseInt(e.target.value) });
  });
  document.querySelectorAll('.pos-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.pos-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      CanvasRenderer.setLogoConfig({ position: btn.dataset.pos });
    });
  });
  document.getElementById('logo-beat-reactive').addEventListener('change', e => {
    CanvasRenderer.setLogoBeatReactive(e.target.checked, document.getElementById('logo-beat-effect').value);
  });
  document.getElementById('logo-beat-effect').addEventListener('change', e => {
    CanvasRenderer.setLogoBeatReactive(document.getElementById('logo-beat-reactive').checked, e.target.value);
  });

  // ── OVERLAY FILES ─────────────────────────────────────────────
  setupDropZone('drop-zone-overlay', 'input-overlay', handleOverlayFiles);
  document.getElementById('input-overlay').addEventListener('change', e => handleOverlayFiles(e.target.files));
  async function handleOverlayFiles(files) {
    for (const file of Array.from(files)) {
      await OverlayManager.addOverlayFromFile(file);
      SR_Utils.showToast(`Overlay "${file.name}" ditambahkan`, 'success');
    }
  }

  // ── FILTERS ──────────────────────────────────────────────────
  document.querySelectorAll('.filter-item').forEach(item => {
    item.addEventListener('click', () => {
      document.querySelectorAll('.filter-item').forEach(f => f.classList.remove('active'));
      item.classList.add('active');
      CanvasRenderer.setFilter(item.dataset.filter);
    });
  });
  ['adj-brightness','adj-contrast','adj-saturation'].forEach(id => {
    const el = document.getElementById(id);
    const valEl = document.getElementById(id + '-val');
    el?.addEventListener('input', () => {
      if (valEl) valEl.textContent = el.value;
      CanvasRenderer.setAdjustments(
        parseInt(document.getElementById('adj-brightness').value),
        parseInt(document.getElementById('adj-contrast').value),
        parseInt(document.getElementById('adj-saturation').value),
      );
    });
  });

  // ── SUBTITLE ─────────────────────────────────────────────────
  document.getElementById('btn-generate-subtitle').addEventListener('click', async () => {
    SubtitleEngine.syncStyle();
    // Use first audio file
    const audioBuffers = AudioEngine.audioBuffers;
    if (audioBuffers.length === 0) {
      SR_Utils.showToast('Import audio terlebih dahulu!', 'warn');
      return;
    }
    // Re-create File from buffer (Groq needs a real file)
    const key = document.getElementById('groq-api-key').value.trim() || localStorage.getItem('sr_groq_key');
    if (!key) {
      SR_Utils.showToast('Masukkan Groq API Key!', 'error');
      return;
    }
    SR_Utils.showToast('Mengirim ke Groq AI...', 'info');
    // Use the stored file reference from audio input
    const audioFile = window._lastAudioFile;
    if (!audioFile) {
      SR_Utils.showToast('File audio tidak tersedia untuk transkripsi', 'warn');
      return;
    }
    await SubtitleEngine.transcribeWithGroq(audioFile, document.getElementById('subtitle-lang').value);
  });

  document.getElementById('btn-add-subtitle-manual').addEventListener('click', () => {
    SubtitleEngine.addManualSubtitle(0, 3, 'Subtitle baru');
    SR_Utils.showToast('Subtitle manual ditambahkan', 'info');
  });

  // Store reference to last audio file for Groq
  document.getElementById('input-audio').addEventListener('change', e => {
    if (e.target.files[0]) window._lastAudioFile = e.target.files[0];
  });

  // Groq key toggle visibility
  document.getElementById('btn-toggle-key').addEventListener('click', () => toggleKeyVisibility('groq-api-key'));

  // Save Groq key
  document.getElementById('groq-api-key').addEventListener('change', e => {
    localStorage.setItem('sr_groq_key', e.target.value);
  });

  // ── PREVIEW CONTROLS ─────────────────────────────────────────
  let previewIsPlaying = false;
  document.getElementById('prev-play-pause').addEventListener('click', () => {
    previewIsPlaying = !previewIsPlaying;
    document.getElementById('prev-play-pause').textContent = previewIsPlaying ? '⏸' : '▶';
    if (previewIsPlaying) {
      window._previewVideo?.play();
      AudioEngine.resume();
      CanvasRenderer.startPreview();
    } else {
      window._previewVideo?.pause();
      AudioEngine.pause();
    }
  });
  document.getElementById('btn-preview-play').addEventListener('click', () => {
    document.getElementById('prev-play-pause').click();
  });
  document.getElementById('prev-skip-back').addEventListener('click', () => {
    if (window._previewVideo) window._previewVideo.currentTime = Math.max(0, window._previewVideo.currentTime - 5);
  });
  document.getElementById('prev-skip-fwd').addEventListener('click', () => {
    if (window._previewVideo) window._previewVideo.currentTime = Math.min(window._previewVideo.duration, window._previewVideo.currentTime + 5);
  });
  document.getElementById('prev-mute').addEventListener('click', () => {
    if (window._previewVideo) {
      window._previewVideo.muted = !window._previewVideo.muted;
      document.getElementById('prev-mute').textContent = window._previewVideo.muted ? '🔇' : '🔊';
    }
  });
  document.getElementById('prev-fullscreen').addEventListener('click', () => {
    const cv = document.getElementById('main-canvas');
    if (cv.requestFullscreen) cv.requestFullscreen();
  });

  // Update time display
  setInterval(() => {
    if (window._previewVideo) {
      const t = window._previewVideo.currentTime;
      const d = window._previewVideo.duration || 0;
      document.getElementById('preview-time').textContent = `${SR_Utils.formatTime(t)} / ${SR_Utils.formatTime(d)}`;
      Timeline.setCurrentTime(t);
      SubtitleEngine.updateCurrentSubtitle(t);
    }
  }, 100);

  // ── RESOLUTION CHANGE ─────────────────────────────────────────
  document.getElementById('output-resolution').addEventListener('change', e => {
    const val = e.target.value;
    const custom = document.getElementById('custom-res-group');
    if (val === 'custom') {
      custom.style.display = '';
    } else {
      custom.style.display = 'none';
      const [w, h] = val.split('x').map(Number);
      CanvasRenderer.setSize(w, h);
      document.getElementById('canvas-resolution').textContent = `${w} × ${h}`;
    }
  });

  // ── TIMELINE CONTROLS ─────────────────────────────────────────
  document.getElementById('tl-zoom-in').addEventListener('click', () => Timeline.zoomIn());
  document.getElementById('tl-zoom-out').addEventListener('click', () => Timeline.zoomOut());
  document.getElementById('tl-fit').addEventListener('click', () => Timeline.fitToWindow());

  // ── RENDER LOGS ───────────────────────────────────────────────
  document.getElementById('btn-clear-logs').addEventListener('click', () => {
    document.getElementById('render-logs-output').innerHTML = '<span class="log-info">[SpeedRender] Log dibersihkan</span>\n';
  });
  document.getElementById('btn-toggle-logs').addEventListener('click', () => {
    const section = document.getElementById('render-logs-section');
    section.classList.toggle('collapsed');
    document.getElementById('btn-toggle-logs').textContent = section.classList.contains('collapsed') ? '▲' : '▼';
  });

  // ── SETTINGS MODAL ────────────────────────────────────────────
  document.getElementById('btn-settings').addEventListener('click', () => {
    document.getElementById('modal-settings').style.display = 'flex';
  });
  ['btn-close-settings','btn-close-settings2'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', () => {
      document.getElementById('modal-settings').style.display = 'none';
    });
  });
  document.getElementById('btn-save-settings').addEventListener('click', () => {
    const key = document.getElementById('settings-groq-key').value.trim();
    if (key) {
      localStorage.setItem('sr_groq_key', key);
      document.getElementById('groq-api-key').value = key;
    }
    document.getElementById('modal-settings').style.display = 'none';
    SR_Utils.showToast('Pengaturan disimpan', 'success');
  });

  // ── RENDER MODAL ─────────────────────────────────────────────
  document.getElementById('btn-open-render').addEventListener('click', () => {
    document.getElementById('modal-render').style.display = 'flex';
    RenderQueue.renderQueueUI();
  });
  ['btn-close-render','btn-close-render2'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', () => {
      document.getElementById('modal-render').style.display = 'none';
    });
  });
  document.getElementById('btn-add-to-queue-modal').addEventListener('click', addCurrentConfigToQueue);
  document.getElementById('btn-add-render-job').addEventListener('click', addCurrentConfigToQueue);

  function addCurrentConfigToQueue() {
    const res = document.getElementById('render-res')?.value || document.getElementById('output-resolution').value;
    const fps = document.getElementById('render-fps-modal')?.value || document.getElementById('output-fps').value;
    const fmt = document.getElementById('render-fmt')?.value || document.getElementById('output-format').value;
    const dur = window._previewVideo?.duration || AudioEngine.audioBuffers[0]?.duration || 10;
    const name = document.getElementById('render-filename')?.value || document.getElementById('project-name').value;
    const quality = document.getElementById('output-quality').value;

    if (res === 'custom') {
      SR_Utils.showToast('Pilih resolusi terlebih dahulu', 'warn');
      return;
    }

    RenderQueue.addJob({ resolution: res, fps, format: fmt, duration: dur, filename: name, quality });
    SR_Utils.showToast('Ditambahkan ke antrian render!', 'success');
  }

  document.getElementById('btn-start-render').addEventListener('click', async () => {
    if (RenderQueue.getQueue().length === 0) addCurrentConfigToQueue();
    await RenderQueue.runAll();
  });
  document.getElementById('btn-start-render-all').addEventListener('click', async () => {
    await RenderQueue.runAll();
  });

  // ── WEBCODES STATUS ───────────────────────────────────────────
  function checkWebCodecsSupport() {
    const badge = document.getElementById('webcodes-status');
    const codecEl = document.getElementById('canvas-codec');
    if (window.VideoEncoder && window.VideoFrame) {
      badge.className = 'status-badge ok';
      badge.textContent = '⚡ WebCodecs Aktif';
      if (codecEl) codecEl.textContent = 'WebCodecs: Aktif';
      SR_Utils.appendLog('[WebCodecs] ✅ Browser mendukung WebCodecs API — akselerasi hardware tersedia', 'success');
    } else {
      badge.className = 'status-badge warn';
      badge.textContent = '⚠️ WebCodecs Tidak Tersedia — Fallback Mode';
      if (codecEl) codecEl.textContent = 'MediaRecorder (Fallback)';
      SR_Utils.appendLog('[WebCodecs] ⚠️ Browser tidak mendukung WebCodecs. Gunakan Chrome/Edge 94+. Fallback ke MediaRecorder.', 'warn');
    }
  }

  function setupBrowserInfo() {
    const el = document.getElementById('browser-info');
    if (el) el.textContent = navigator.userAgent.match(/(Chrome|Edge|Firefox|Safari)\/[\d.]+/)?.[0] || 'Unknown';
  }

  // ── SETTINGS LOADER ───────────────────────────────────────────
  function loadSettings() {
    const key = localStorage.getItem('sr_groq_key');
    if (key) {
      document.getElementById('groq-api-key').value = key;
      document.getElementById('settings-groq-key').value = key;
    }
  }

  // ── DRAG & DROP ZONES ─────────────────────────────────────────
  function setupDropZone(zoneId, inputId, handler) {
    const zone = document.getElementById(zoneId);
    if (!zone) return;
    zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('dragover'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
    zone.addEventListener('drop', e => {
      e.preventDefault();
      zone.classList.remove('dragover');
      handler(e.dataTransfer.files);
    });
    zone.addEventListener('click', () => document.getElementById(inputId)?.click());
  }

  // Start preview loop
  CanvasRenderer.startPreview();
  SR_Utils.appendLog('[SpeedRender] Aplikasi siap digunakan! 🚀', 'success');
});

// ── GLOBAL HELPERS ───────────────────────────────────────────
function toggleKeyVisibility(inputId) {
  const input = document.getElementById(inputId);
  if (input) input.type = input.type === 'password' ? 'text' : 'password';
}
