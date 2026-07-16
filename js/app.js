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

    // BUG-006 FIX: Konsolidasikan SEMUA onBeat logic ke SATU callback
    // (sebelumnya ada 2 callback terpisah yang terakumulasi setiap reload)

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


  // Timeline seek event
  window.addEventListener('timeline-seek', e => {
    const t = e.detail.time;
    if (window._previewVideo) {
      window._previewVideo.currentTime = t;
    } else if (window.AudioEngine && window.AudioEngine.audioBuffers.length > 0) {
      // BUG-12 FIX: Sync AudioEngine saat mode audio-only (tidak ada video)
      const wasPlaying = window.AudioEngine.isPlaying;
      window.AudioEngine.playFrom(t);
      if (!wasPlaying) window.AudioEngine.pause();
    }
    Timeline.setCurrentTime(t);
    SubtitleEngine.updateCurrentSubtitle(t);
    CanvasRenderer.setCurrentTime(t);
  });

  // ── UI WIRING (Pills & Inputs) ───────────────────────────────
  document.querySelectorAll('.pill-group').forEach(group => {
    group.querySelectorAll('.pill').forEach(pill => {
      pill.addEventListener('click', () => {
        group.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
      });
    });
  });

  // Sync color pickers with hex inputs
  document.querySelectorAll('.color-picker-row').forEach(row => {
    const colorInput = row.querySelector('input[type="color"]');
    const hexInput = row.querySelector('.hex-input');
    if (colorInput && hexInput) {
      colorInput.addEventListener('input', e => hexInput.value = e.target.value);
      hexInput.addEventListener('change', e => {
        let val = e.target.value;
        if (!val.startsWith('#')) val = '#' + val;
        colorInput.value = val;
      });
    }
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

  document.querySelectorAll('.right-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.rtab;
      document.querySelectorAll('.right-tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.right-tab-content').forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`rtab-${tab}`)?.classList.add('active');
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

    const item = { id, name: file.name, url, type: isVid ? 'video' : 'image', file, el: null, duration: 10 };
    
    if (isVid) {
      const vid = document.createElement('video');
      vid.src = url;
      vid.crossOrigin = 'anonymous';
      vid.preload = 'auto';
      vid.muted = true;
      vid.loop = true;
      vid.addEventListener('loadedmetadata', () => {
        item.duration = vid.duration;
      });
      vid.load();
      item.el = vid;
    } else {
      const img = new Image();
      img.src = url;
      item.el = img;
    }

    mediaItems.push(item);
    renderMediaList();
    updateCanvasSlideshow();

    // Load first media as preview if no preview active
    if (mediaItems.length === 1) loadMediaPreview(item);
    SR_Utils.appendLog(`[Media] "${file.name}" ditambahkan (${SR_Utils.formatBytes(file.size)})`, 'info');
  }

  // ── SLIDESHOW HANDLERS ──
  document.getElementById('toggle-slideshow').addEventListener('change', e => {
    document.getElementById('slideshow-opts').style.display = e.target.checked ? 'block' : 'none';
    updateCanvasSlideshow();
  });
  document.getElementById('slideshow-duration').addEventListener('input', e => {
    document.getElementById('slideshow-duration-val').textContent = e.target.value + 's';
    updateCanvasSlideshow();
  });
  document.getElementById('slideshow-transition').addEventListener('change', updateCanvasSlideshow);

  function updateCanvasSlideshow() {
    if (!window.CanvasRenderer) return;
    const isSlideshow = document.getElementById('toggle-slideshow').checked;
    const dur = parseFloat(document.getElementById('slideshow-duration').value);
    const trans = document.getElementById('slideshow-transition').value;
    CanvasRenderer.setSlideshow(isSlideshow, mediaItems, dur, trans);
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
          <div class="asset-item-name">${SR_Utils.escapeHtml(item.name)}</div>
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
          updateCanvasSlideshow();
        }
      });
    });
  }

  function loadMediaPreview(item) {
    if (item.type === 'video') {
      window._previewVideo = item.el;
      CanvasRenderer.setMediaSource('video', item.el);
      const dur = item.el.duration || 10;
      Timeline.setDuration(dur);
      // BUG-M03 FIX: Hapus clip video lama sebelum menambah yang baru agar tidak duplikat
      if (window.Timeline?.clips) window.Timeline.clips.video = [];
      Timeline.addClip('video', { id: item.id, name: item.name, start: 0, end: dur });
      document.getElementById('canvas-duration').textContent = `Durasi: ${SR_Utils.formatTime(dur)}`;
    } else {
      window._previewVideo = null;
      CanvasRenderer.setMediaSource('image', item.el);
      Timeline.setDuration(10);
      // BUG-M03 FIX: Hapus clip video lama sebelum menambah yang baru agar tidak duplikat
      if (window.Timeline?.clips) window.Timeline.clips.video = [];
      Timeline.addClip('video', { id: item.id, name: item.name, start: 0, end: 10 });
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
        // BUG-M02 FIX: Selalu update durasi setelah setiap audio ditambahkan, bukan hanya audio pertama
        updateAudioDuration();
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
          <div class="asset-item-name">${SR_Utils.escapeHtml(item.name)}</div>
          <div class="asset-item-meta">${SR_Utils.formatTime(item.duration)} • BPM: ${AudioEngine.bpmData[item.id] || '—'}</div>
        </div>
        <button class="asset-item-del" data-del="${item.id}">✕</button>
      </div>
    `).join('');

    list.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const delId = btn.dataset.del;
        AudioEngine.removeAudio(delId);
        // BUG-7 FIX: Hapus clip dari timeline dan update durasi setelah audio dihapus
        Timeline.removeClip('audio', delId);
        renderAudioList();
        updateAudioDuration();
      });
    });
  }

  function updateAudioDuration() {
    if (!window._previewVideo && window.AudioEngine) {
      const dur = AudioEngine.getTotalDuration();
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

  const audioLoopEl = document.getElementById('audio-loop');
  AudioEngine.setLoop(audioLoopEl?.checked || false);
  audioLoopEl?.addEventListener('change', e => {
    AudioEngine.setLoop(e.target.checked);
  });

  // ── MASTERING AUDIO ──────────────────────────────────────────
  function updateMastering() {
    const bass = parseFloat(document.getElementById('audio-eq-bass')?.value || 0);
    const treble = parseFloat(document.getElementById('audio-eq-treble')?.value || 0);
    const reverb = parseFloat(document.getElementById('audio-reverb')?.value || 0);
    const comp = document.getElementById('audio-compressor')?.checked || false;
    const pan = parseFloat(document.getElementById('audio-pan')?.value || 0);
    const preset = document.getElementById('audio-preset')?.value || 'default';
    AudioEngine.setMastering(bass, treble, reverb, comp, pan, preset);
  }

  ['audio-eq-bass', 'audio-eq-treble', 'audio-reverb', 'audio-pan'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', e => {
      const valEl = document.getElementById(id + '-val');
      if (valEl) {
        // BUG-L06 FIX: audio-pan ditampilkan tanpa unit (bukan '%'), eq pakai 'dB', reverb pakai '%'
        let unit = '%';
        if (id.includes('eq')) unit = 'dB';
        else if (id === 'audio-pan') unit = '';
        valEl.textContent = e.target.value + unit;
      }
      updateMastering();
    });
  });
  document.getElementById('audio-compressor')?.addEventListener('change', updateMastering);
  
  document.getElementById('audio-preset')?.addEventListener('change', e => {
    const p = e.target.value;
    const bass = document.getElementById('audio-eq-bass');
    const treble = document.getElementById('audio-eq-treble');
    const reverb = document.getElementById('audio-reverb');
    const comp = document.getElementById('audio-compressor');
    const pan = document.getElementById('audio-pan');
    
    // Reset all to default first
    bass.value = 0; treble.value = 0; reverb.value = 0; comp.checked = false; pan.value = 0;
    
    if (p === 'bass_boosted') {
       bass.value = 12; treble.value = 2; comp.checked = true;
    } else if (p === 'lofi') {
       bass.value = 4; treble.value = -8; reverb.value = 35;
    } else if (p === 'podcast') {
       bass.value = 2; treble.value = 6; comp.checked = true;
    } else if (p === 'concert') {
       bass.value = 3; treble.value = 4; reverb.value = 85;
    } else if (p === '8d') {
       reverb.value = 20; // light reverb for depth
    }
    
    // update text labels
    ['audio-eq-bass', 'audio-eq-treble', 'audio-reverb', 'audio-pan'].forEach(id => {
       const el = document.getElementById(id);
       const valEl = document.getElementById(id + '-val');
       if (el && valEl) {
         // BUG-L06 FIX: konsisten dengan listener di atas — pan tanpa unit
         let unit = '%';
         if (id.includes('eq')) unit = 'dB';
         else if (id === 'audio-pan') unit = '';
         valEl.textContent = el.value + unit;
       }
    });
    
    updateMastering();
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
  
  // BUG-M06 FIX: Inisialisasi window.app sekali saja di satu tempat
  window.app = window.app || {};
  window.app.setCustomSpectrumUI = () => {
    const customBtn = document.querySelector('[data-specpos="custom"]');
    if (customBtn) {
      customBtn.closest('.btn-group')?.querySelectorAll('.btn-align').forEach(b => b.classList.remove('active'));
      customBtn.classList.add('active');
    }
    const sel = document.getElementById('spectrum-position');
    if (sel) sel.value = 'custom';
  };

  ['spectrum-color', 'spectrum-color2', 'spectrum-rainbow'].forEach(id => {
    document.getElementById(id)?.addEventListener(id === 'spectrum-rainbow' ? 'change' : 'input', updateSpectrum);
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
      document.getElementById('spectrum-rainbow')?.checked ? 'rainbow' : document.getElementById('spectrum-color').value,
      document.getElementById('spectrum-rainbow')?.checked ? 'rainbow' : (document.getElementById('spectrum-color2')?.value || '#2563EB'),
      document.getElementById('spectrum-position').value,
      parseInt(document.getElementById('spectrum-height')?.value || 35),
      parseInt(document.getElementById('spectrum-opacity')?.value || 80),
      document.getElementById('spectrum-glow')?.checked !== false
    );
  }

  // ⭕ PROGRESS RING 
  document.getElementById('toggle-progress-ring')?.addEventListener('change', e => {
    document.getElementById('progress-ring-opts').style.display = e.target.checked ? '' : 'none';
    updateProgressRing();
  });
  ['ring-radius', 'ring-thickness', 'ring-color', 'ring-pos-y'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', e => {
      const valEl = document.getElementById(id + '-val');
      if (valEl) {
         if (id === 'ring-thickness' || id === 'ring-radius') valEl.textContent = e.target.value + 'px';
         else valEl.textContent = e.target.value + '%';
      }
      updateProgressRing();
    });
  });

  function updateProgressRing() {
    window.ProgressRingConfig = {
      enabled: document.getElementById('toggle-progress-ring')?.checked || false,
      radius: parseInt(document.getElementById('ring-radius')?.value || 150),
      thickness: parseInt(document.getElementById('ring-thickness')?.value || 6),
      color: document.getElementById('ring-color')?.value || '#10B981',
      posY: parseInt(document.getElementById('ring-pos-y')?.value || 50)
    };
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
  // BUG-006 FIX: Callback BPM pulse sudah dipindahkan ke dalam satu onBeat callback
  // di bagian INIT di atas — tidak perlu daftar lagi di sini.

  // ── PARTICLE TOGGLE ────────────────────────────────────────────
  function updateParticles() {
    const enabled = document.getElementById('toggle-particles')?.checked || false;
    const type    = document.getElementById('particle-type')?.value   || 'star';
    const count   = parseInt(document.getElementById('particle-count')?.value || 50);
    const color   = document.getElementById('particle-rainbow')?.checked ? 'rainbow' : (document.getElementById('particle-color')?.value  || '#7C3AED');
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
  ['particle-type','particle-color','particle-beat-sync','particle-rainbow'].forEach(id => {
    document.getElementById(id)?.addEventListener(id === 'particle-color' ? 'input' : 'change', updateParticles);
  });

  // ── AUDIO FADE SLIDERS ─────────────────────────────────────────
  document.getElementById('audio-fade-in')?.addEventListener('input', e => {
    document.getElementById('audio-fade-in-val').textContent = parseFloat(e.target.value).toFixed(1) + 's';
  });
  document.getElementById('audio-fade-out')?.addEventListener('input', e => {
    document.getElementById('audio-fade-out-val').textContent = parseFloat(e.target.value).toFixed(1) + 's';
  });


  // ── TEXT ─────────────────────────────────────────────────────
  // (Fitur tab Teks dihapus dari UI)

  // ── PLAYLIST VISUAL ──────────────────────────────────────────
  window.PlaylistConfig = {
    active: false,
    x: 50,
    y: 50,
    fontSize: 32,
    color: '#FFFFFF',
    hlColor: '#7C3AED',
    icon: '▶',
    fontFamily: 'Inter',
    style: 'album',
    align: 'left',
    blink: false,
    progressBar: false
  };

  document.getElementById('playlist-active')?.addEventListener('change', e => {
    const isActive = e.target.checked;
    window.PlaylistConfig.active = isActive;
    document.getElementById('playlist-settings').style.display = isActive ? 'block' : 'none';
  });

  ['playlist-pos-x', 'playlist-pos-y'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', e => {
      if (id === 'playlist-pos-x') window.PlaylistConfig.x = parseInt(e.target.value) || 0;
      if (id === 'playlist-pos-y') window.PlaylistConfig.y = parseInt(e.target.value) || 0;
    });
  });

  document.getElementById('playlist-font-size')?.addEventListener('input', e => {
    document.getElementById('playlist-font-size-val').textContent = e.target.value + 'px';
    window.PlaylistConfig.fontSize = parseInt(e.target.value) || 32;
  });

  ['playlist-color', 'playlist-hl-color'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', e => {
      if (id === 'playlist-color') window.PlaylistConfig.color = e.target.value;
      if (id === 'playlist-hl-color') window.PlaylistConfig.hlColor = e.target.value;
    });
  });

  ['playlist-font', 'playlist-style', 'playlist-align'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', e => {
      if (id === 'playlist-font') window.PlaylistConfig.fontFamily = e.target.value;
      if (id === 'playlist-style') window.PlaylistConfig.style = e.target.value;
      if (id === 'playlist-align') window.PlaylistConfig.align = e.target.value;
    });
  });

  ['playlist-blink', 'playlist-progress'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', e => {
      if (id === 'playlist-blink') window.PlaylistConfig.blink = e.target.checked;
      if (id === 'playlist-progress') window.PlaylistConfig.progressBar = e.target.checked;
    });
  });

  // Ikon Playlist
  document.getElementById('playlist-icon')?.addEventListener('change', e => {
    window.PlaylistConfig.icon = e.target.value;
  });

  // 🎛️ FILTER / POST-PROCESSING 🎛️
  window.FilterConfig = {
    brightness: 0,
    contrast: 100,
    saturation: 100,
    warmth: 0,
    vignette: 0,
    blur: 0,
    glow: 0,
    grain: 0
  };

  ['brightness', 'contrast', 'saturation', 'warmth', 'vignette', 'blur', 'glow', 'grain'].forEach(f => {
    const el = document.getElementById('filter-' + f);
    if (el) {
      el.addEventListener('input', e => {
        let val = parseInt(e.target.value) || 0;
        window.FilterConfig[f] = val;
        
        let displayVal = val;
        if (f === 'contrast' || f === 'saturation') displayVal = (val / 100).toFixed(2);
        
        const valEl = document.getElementById('filter-' + f + '-val');
        if (valEl) valEl.textContent = displayVal;
      });
    }
  });

  // ── LOGO ─────────────────────────────────────────────────────
  // Logo controls
  // BUG-002 FIX: Simpan URL logo lama untuk di-revoke sebelum ganti baru
  let _currentLogoUrl = null;

  document.getElementById('input-logo').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    // Revoke URL lama untuk mencegah memory leak
    if (_currentLogoUrl) {
      URL.revokeObjectURL(_currentLogoUrl);
    }
    const url = URL.createObjectURL(file);
    _currentLogoUrl = url;
    const img = new Image();
    img.onload = () => {
      document.getElementById('logo-settings').style.display = '';
      CanvasRenderer.setLogo(img, {
        size: parseInt(document.getElementById('logo-size').value),
        opacity: parseInt(document.getElementById('logo-opacity').value),
        position: document.querySelector('.pos-btn.active')?.dataset.pos || 'br',
      });
      SR_Utils.showToast('Logo dimuat', 'success');
      SR_Utils.appendLog(`[Logo] "${SR_Utils.escapeHtml(file.name)}" dimuat sebagai watermark`, 'info');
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
  ['logo-start-time', 'logo-end-time'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', () => {
      CanvasRenderer.setLogoConfig({
        startTime: parseFloat(document.getElementById('logo-start-time').value) || 0,
        endTime: parseFloat(document.getElementById('logo-end-time').value) || 0
      });
    });
  });
  // BUG-M06 FIX: Tidak perlu re-init window.app — sudah diinisialisasi di atas (baris ~375)
  window.app.setCustomLogoUI = () => {
    document.querySelectorAll('.pos-btn').forEach(b => b.classList.remove('active'));
  };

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
  
  // Animasi Berlanjut — BUG-1/2 FIX:
  // 1. Deklarasikan helper update agar tidak ada duplikasi kode
  // 2. Null-check pada speed val element sebelum set .textContent
  function _applyLogoAnim() {
    const modeEl  = document.getElementById('logo-anim-mode');
    const speedEl = document.getElementById('logo-anim-speed');
    if (!modeEl || !speedEl) return;
    CanvasRenderer.setLogoAnim(modeEl.value, parseInt(speedEl.value));
  }

  document.getElementById('logo-anim-speed')?.addEventListener('input', (e) => {
    const valEl = document.getElementById('logo-anim-speed-val');
    if (valEl) valEl.textContent = e.target.value; // null-check via if (BUG-2 FIX)
    _applyLogoAnim();
  });
  // Gunakan 'change' saja untuk select mode agar tidak double-trigger (BUG-1 FIX)
  document.getElementById('logo-anim-mode')?.addEventListener('change', _applyLogoAnim);
  document.getElementById('logo-anim-speed')?.addEventListener('change', _applyLogoAnim);

  // ── OVERLAY FILES ─────────────────────────────────────────────
  setupDropZone('drop-zone-overlay', 'input-overlay', handleOverlayFiles);
  document.getElementById('input-overlay').addEventListener('change', e => handleOverlayFiles(e.target.files));
  async function handleOverlayFiles(files) {
    for (const file of Array.from(files)) {
      await OverlayManager.addOverlayFromFile(file);
      SR_Utils.showToast(`Overlay "${file.name}" ditambahkan`, 'success');
    }
  }

  // ── API KEY MANAGEMENT ─────────────────────────────────────────
  const keyInput = document.getElementById('groq-api-key');
  const statusText = document.getElementById('groq-status-text');

  function updateKeyStatus() {
    const key = localStorage.getItem('sr_groq_key');
    if (key) {
      if (keyInput) keyInput.value = key;
      if (statusText) {
        statusText.textContent = '✅ API Key tersimpan. Fitur Lirik Otomatis aktif.';
        statusText.style.color = '#10b981';
      }
    } else {
      if (statusText) {
        statusText.textContent = '❌ API Key belum disimpan. Fitur Lirik Otomatis tidak aktif.';
        statusText.style.color = '#ef4444';
      }
    }
  }

  // ── FILTERS & COLOR GRADING ───────────────────────────────────
  document.getElementById('cg-filter')?.addEventListener('change', (e) => {
    CanvasRenderer.setFilter(e.target.value);
  });
  
  ['cg-brightness','cg-contrast','cg-saturation'].forEach(id => {
    const el = document.getElementById(id);
    const valEl = document.getElementById(id + '-val');
    el?.addEventListener('input', () => {
      if (valEl) valEl.textContent = el.value + '%';
      CanvasRenderer.setAdjustments(
        parseInt(document.getElementById('cg-brightness').value),
        parseInt(document.getElementById('cg-contrast').value),
        parseInt(document.getElementById('cg-saturation').value)
      );
    });
  });

  // Init
  if (keyInput) {
    updateKeyStatus();
    keyInput.addEventListener('change', e => {
      localStorage.setItem('sr_groq_key', e.target.value.trim());
      updateKeyStatus();
    });
  }
  document.getElementById('btn-toggle-key')?.addEventListener('click', () => {
    if (keyInput) keyInput.type = keyInput.type === 'password' ? 'text' : 'password';
  });
  document.getElementById('btn-toggle-settings-key')?.addEventListener('click', () => {
    toggleKeyVisibility('settings-groq-key');
  });

  // ── CUSTOM FONT UPLOAD ─────────────────────────────────────────
  document.getElementById('btn-upload-custom-font')?.addEventListener('click', () => {
    document.getElementById('input-custom-font')?.click();
  });
  document.getElementById('input-custom-font')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const fontName = 'CustomFont_' + file.name.split('.')[0].replace(/[^a-zA-Z0-9]/g, '');
      const font = new FontFace(fontName, buffer);
      await font.load();
      document.fonts.add(font);

      const select = document.getElementById('sub-font');
      if (select) {
        const option = document.createElement('option');
        option.value = fontName;
        option.textContent = `${file.name.split('.')[0]} (Custom)`;
        option.style.fontFamily = fontName;
        select.appendChild(option);
        select.value = fontName;
        select.dispatchEvent(new Event('change'));
      }
      SR_Utils.showToast(`Font "${file.name}" berhasil dimuat!`, 'success');
    } catch (err) {
      SR_Utils.showToast(`Gagal memuat font: ${err.message}`, 'error');
    }
  });

  document.getElementById('btn-generate-lyrics')?.addEventListener('click', async () => {
    const audioBuffers = AudioEngine.audioBuffers;
    if (audioBuffers.length === 0) {
      SR_Utils.showToast('Import audio terlebih dahulu!', 'warn');
      return;
    }
    // BUG-H FIX: Validasi menggunakan Groq key, bukan AssemblyAI
    const key = localStorage.getItem('sr_groq_key') || document.getElementById('groq-api-key')?.value?.trim();
    if (!key || key.length < 20) {
      SR_Utils.showToast('Masukkan Groq API Key yang valid di tab Pengaturan!', 'error');
      return;
    }
    SR_Utils.showToast('Menyiapkan audio untuk Groq Whisper (mencampur semua track)...', 'info'); // BUG-6 FIX: was "AssemblyAI"
    
    // Gunakan fungsi generateOfflineMix agar semua track audio tergabung dengan timing yang benar
    const totalDuration = AudioEngine.getTotalDuration();
    let activeBuffer = await AudioEngine.generateOfflineMix(totalDuration);
    
    if (!activeBuffer) {
      SR_Utils.showToast('Buffer audio gagal disiapkan, harap re-import audio.', 'warn');
      return;
    }

    try {
      const langSelect = document.getElementById('subtitle-lang');
      const lang = langSelect ? (langSelect.value || 'auto') : 'auto';
      await SubtitleEngine.transcribeWithGroq(activeBuffer, lang); // BUG-B FIX: transcribeWithAssemblyAI tidak ada
      const readyStatus = document.getElementById('karaoke-ready-status');
      if (readyStatus) readyStatus.style.display = 'block';
    } catch(err) {
      console.error(err);
      SR_Utils.showToast('Gagal generate lirik: ' + err.message, 'error');
    }
  });

  // ── FETCH FROM LRCLIB ──────────────────────────────────────────
  document.getElementById('btn-fetch-lrclib')?.addEventListener('click', async () => {
    const queryEl = document.getElementById('lrclib-query');
    if (!queryEl || !queryEl.value.trim()) {
      SR_Utils.showToast('Masukkan judul lagu dan penyanyi!', 'warn');
      return;
    }
    const btn = document.getElementById('btn-fetch-lrclib');
    btn.disabled = true;
    btn.textContent = 'Mencari...';
    try {
      await SubtitleEngine.fetchFromLRCLIB(queryEl.value.trim());
    } finally {
      btn.disabled = false;
      btn.textContent = 'Cari & Import Lirik';
    }
  });

  // Sync Karaoke Styling
  function syncSubtitleStyle() {
    if (!window.SubtitleEngine) return;
    SubtitleEngine.updateStyle({
      font: document.getElementById('sub-font')?.value || 'Inter',
      color: document.getElementById('text-color-rainbow')?.checked ? 'rainbow' : document.getElementById('text-color').value,
      highlightColor: document.getElementById('highlight-color-rainbow')?.checked ? 'rainbow' : document.getElementById('highlight-color').value,
      strokeColor: document.getElementById('stroke-color').value,
      boxStyle: document.getElementById('sub-box-style')?.value || 'shadow',
      transformMode: document.querySelector('#sub-animation-grid .pill-anim.active')?.dataset.anim || 'normal',
      align: document.querySelector('.pill-group [data-align].active')?.dataset.align || 'center',
      offsetX: parseInt(document.getElementById('sub-offset-x')?.value || 0),
      offsetY: parseInt(document.getElementById('sub-offset-y')?.value || 0),
      rotation: parseInt(document.getElementById('sub-rotation')?.value || 0),
      skewX: parseInt(document.getElementById('sub-skew-x')?.value || 0),
      highlightMode: document.querySelector('input[name="highlight-mode"]:checked')?.value || 'word',
      isBold: document.getElementById('sub-bold')?.checked ?? true,
      isItalic: document.getElementById('sub-italic')?.checked ?? false,
      active: document.getElementById('lyrics-active').checked
    });
  }

  // Attach event listeners to all style inputs
  // BUG-L05 FIX: Tambahkan 'sub-size' agar perubahan ukuran font langsung terupdate
  ['sub-font', 'text-color', 'highlight-color', 'stroke-color', 'sub-box-style', 'sub-size', 'sub-rotation', 'sub-skew-x', 'sub-offset-x', 'sub-offset-y', 'text-color-rainbow', 'highlight-color-rainbow'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', (e) => {
        if (id === 'sub-size') {
          const valEl = document.getElementById('sub-size-val');
          if (valEl) valEl.textContent = e.target.value + 'px';
        }
        if (id === 'sub-rotation') {
          const valEl = document.getElementById('sub-rotation-val');
          if (valEl) valEl.textContent = e.target.value + '°';
        }
        if (id === 'sub-skew-x') {
          const valEl = document.getElementById('sub-skew-x-val');
          if (valEl) valEl.textContent = e.target.value + '°';
        }
        if (id === 'sub-offset-x') {
          const valEl = document.getElementById('sub-offset-x-val');
          if (valEl) valEl.textContent = e.target.value;
        }
        if (id === 'sub-offset-y') {
          const valEl = document.getElementById('sub-offset-y-val');
          if (valEl) valEl.textContent = e.target.value;
        }
        syncSubtitleStyle();
      });
      el.addEventListener('change', syncSubtitleStyle);
    }
  });
  document.getElementById('lyrics-active')?.addEventListener('change', syncSubtitleStyle);
  document.querySelectorAll('#tab-lirik .pill, #tab-lirik input[type="radio"], #sub-animation-grid .pill-anim').forEach(el => {
    el.addEventListener('click', (e) => {
      if (el.classList.contains('pill-anim')) {
        document.querySelectorAll('#sub-animation-grid .pill-anim').forEach(p => p.classList.remove('active'));
        el.classList.add('active');
      }
      setTimeout(syncSubtitleStyle, 50);
    }); // let pill logic run first
  });

  // Track audio file for Groq
  document.getElementById('input-audio').addEventListener('change', e => {
    if (e.target.files[0]) window._lastAudioFile = e.target.files[0];
  });

  // ── PREVIEW CONTROLS ─────────────────────────────────────────
  let previewIsPlaying = false;
  document.getElementById('prev-play-pause').addEventListener('click', () => {
    previewIsPlaying = !previewIsPlaying;
    document.getElementById('prev-play-pause').textContent = previewIsPlaying ? '⏸' : '▶';
    if (previewIsPlaying) {
      if (window._previewVideo) window._previewVideo.play();
      if (window.AudioEngine && !window.AudioEngine.isPlaying) window.AudioEngine.resume();
      window.CanvasRenderer?.startPreview();
    } else {
      if (window._previewVideo) window._previewVideo.pause();
      window.AudioEngine?.pause();
      window.CanvasRenderer?.stopPreview(); // BUG-C04 FIX: Hentikan loop rAF agar tidak double-loop
    }
  });

  document.getElementById('prev-stop').addEventListener('click', () => {
    previewIsPlaying = false;
    document.getElementById('prev-play-pause').textContent = '▶';
    
    if (window._previewVideo) {
      window._previewVideo.pause();
      window._previewVideo.currentTime = 0;
    }
    if (window.AudioEngine) {
      window.AudioEngine.pause();
      window.AudioEngine.setPauseOffset(0);
    }
    
    window.Timeline?.updatePlayhead(0);
    window.CanvasRenderer?.drawFrame(0);
  });
  document.getElementById('btn-preview-play').addEventListener('click', () => {
    // BUG-M04 FIX: Langsung trigger klik pada tombol play/pause utama
    // (sebelumnya bisa menyebabkan double-toggle jika ada handler lain)
    document.getElementById('prev-play-pause').click();
  });
  document.getElementById('prev-skip-back').addEventListener('click', () => {
    if (window._previewVideo) {
      window._previewVideo.currentTime = Math.max(0, window._previewVideo.currentTime - 5);
      if (window.AudioEngine) window.AudioEngine.playFrom(window._previewVideo.currentTime);
    } else if (window.AudioEngine) {
      const t = Math.max(0, window.AudioEngine.getCurrentTime() - 5);
      window.AudioEngine.playFrom(t);
    }
  });
  document.getElementById('prev-skip-fwd').addEventListener('click', () => {
    if (window._previewVideo) {
      window._previewVideo.currentTime = Math.min(window._previewVideo.duration, window._previewVideo.currentTime + 5);
      if (window.AudioEngine) window.AudioEngine.playFrom(window._previewVideo.currentTime);
    } else if (window.AudioEngine) {
      const t = Math.min(window.AudioEngine.getTotalDuration(), window.AudioEngine.getCurrentTime() + 5);
      window.AudioEngine.playFrom(t);
    }
  });
  document.getElementById('prev-mute').addEventListener('click', () => {
    // BUG-13 FIX: Mute KEDUANYA (video elemen dan AudioEngine) sekaligus
    const isMutedNow = window.AudioEngine?.isMuted;
    if (window.AudioEngine) {
      window.AudioEngine.setMuted(!isMutedNow);
    }
    if (window._previewVideo) {
      window._previewVideo.muted = !isMutedNow;
    }
    document.getElementById('prev-mute').textContent = !isMutedNow ? '🔇' : '🔊';
  });
  document.getElementById('prev-fullscreen').addEventListener('click', () => {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      const wrap = document.getElementById('canvas-wrap');
      if (wrap.requestFullscreen) wrap.requestFullscreen();
    }
  });
  document.addEventListener('fullscreenchange', () => {
    document.getElementById('prev-fullscreen').textContent = document.fullscreenElement ? '✖' : '⛶';
    document.getElementById('prev-fullscreen').title = document.fullscreenElement ? 'Keluar Layar Penuh' : 'Layar Penuh';
  });

  // Update time display
  setInterval(() => {
    let t = 0;
    let d = 0;
    
    if (window._previewVideo) {
      t = window._previewVideo.currentTime;
      d = window._previewVideo.duration || 0;
    } else if (window.AudioEngine) {
      t = window.AudioEngine.getCurrentTime ? window.AudioEngine.getCurrentTime() : 0;
      d = window.AudioEngine.getTotalDuration ? window.AudioEngine.getTotalDuration() : 0;
    }

    if (d > 0 || t > 0 || window._previewVideo) { // BUG-O FIX: hapus cek 'd' duplikat
      document.getElementById('preview-time').textContent = `${SR_Utils.formatTime(t)} / ${SR_Utils.formatTime(d)}`;
      Timeline.setCurrentTime(t);
      if (window.SubtitleEngine) SubtitleEngine.updateCurrentSubtitle(t);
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
  document.getElementById('btn-clear-logs')?.addEventListener('click', () => {
    const out = document.getElementById('render-logs-output');
    if (out) out.innerHTML = '<span class="log-info">[SpeedRender] Log dibersihkan</span>\n';
  });
  document.getElementById('btn-toggle-logs')?.addEventListener('click', () => {
    const section = document.getElementById('render-logs-section');
    if (section) {
      section.classList.toggle('collapsed');
      const btn = document.getElementById('btn-toggle-logs');
      if (btn) btn.textContent = section.classList.contains('collapsed') ? '▲' : '▼';
    }
  });

  // ── SETTINGS MODAL ────────────────────────────────────────────
  document.getElementById('btn-settings').addEventListener('click', () => {
    document.getElementById('modal-settings').style.display = 'flex';
    const settingsKey = document.getElementById('settings-groq-key');
    if (settingsKey) {
      settingsKey.value = localStorage.getItem('sr_groq_key') || '';
    }
  });
  ['btn-close-settings','btn-close-settings2'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', () => {
      document.getElementById('modal-settings').style.display = 'none';
    });
  });
  document.getElementById('btn-save-settings').addEventListener('click', () => {
    const keyInput = document.getElementById('settings-groq-key');
    if (keyInput) {
      const val = keyInput.value.trim();
      if (val) {
        localStorage.setItem('sr_groq_key', val);
        const mainInput = document.getElementById('groq-api-key');
        if (mainInput) mainInput.value = val;
        updateKeyStatus();
      }
    }
    document.getElementById('modal-settings').style.display = 'none';
    // BUG-17 FIX: Satu toast saja — sebelumnya ada 2 toast berturut-turut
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
  document.getElementById('btn-add-to-queue-modal').addEventListener('click', () => addCurrentConfigToQueue());
  document.getElementById('btn-add-render-job').addEventListener('click', () => addCurrentConfigToQueue());

  // ── Kumpulkan config render dari UI ─────────────────────────────
  function collectRenderConfig() {
    const res  = document.getElementById('render-res')?.value       || document.getElementById('output-resolution')?.value || '1280x720';
    const fps  = document.getElementById('render-fps-modal')?.value || document.getElementById('output-fps')?.value         || '30';
    const fmt  = document.getElementById('render-fmt')?.value       || document.getElementById('output-format')?.value     || 'mp4';
    const hwAccel  = document.getElementById('render-hw-accel')?.value   || 'prefer-hardware';
    const name     = document.getElementById('render-filename')?.value   || document.getElementById('project-name')?.value  || 'speedrender_output';
    const quality  = document.getElementById('output-quality')?.value    || 'medium';
    const trimStart = parseFloat(document.getElementById('render-trim-start')?.value) || 0;
    const trimEnd   = parseFloat(document.getElementById('render-trim-end')?.value)   || 0;

    // Durasi: dari input manual atau dari media yang dimuat
    let dur = 10;
    const manualDurInput = document.getElementById('render-duration')?.value;
    if (manualDurInput && parseFloat(manualDurInput) > 0) {
      dur = parseFloat(manualDurInput);
    } else {
      const vidDur  = window._previewVideo?.duration || 0;
      const audioDur = window.AudioEngine ? AudioEngine.getTotalDuration() : 0;
      dur = Math.max(vidDur, audioDur) || 10;
    }
    if (trimEnd > trimStart) dur = trimEnd - trimStart;

    return { res, fps, fmt, hwAccel, name, quality, trimStart, dur };
  }

  // ── Tambah ke antrian (TANPA file picker) ────────────────────────
  // File picker hanya diperlukan saat render mulai, bukan saat antri.
  function addCurrentConfigToQueue() {
    try {
      const config = collectRenderConfig();
      const { res, fps, fmt, hwAccel, name, quality, trimStart, dur } = config;

      if (!res || res === 'custom') {
        SR_Utils.showToast('Pilih resolusi terlebih dahulu', 'warn');
        return false;
      }

      RenderQueue.addJob({ resolution: res, fps, format: fmt, duration: dur,
                            filename: name, quality, hwAccel, trimStart,
                            fileHandle: null /* akan diisi saat render mulai */ });
      SR_Utils.showToast('Ditambahkan ke antrian render! ✅', 'success');
      return true;
    } catch(err) {
      SR_Utils.appendLog('[Error] addCurrentConfigToQueue: ' + err.message, 'error');
      return false;
    }
  }

  // ── Mulai Render ─────────────────────────────────────────────────
  document.getElementById('btn-start-render').addEventListener('click', async () => {
    try {
      const config = collectRenderConfig();
      const { res, fps, fmt, hwAccel, name, quality, trimStart, dur } = config;

      if (!res || res === 'custom') {
        SR_Utils.showToast('Pilih resolusi terlebih dahulu', 'warn');
        return;
      }

      // Coba dapatkan file handle (streaming ke disk) → jika gagal/cancel, fallback ke memori
      let fileHandle = null;
      if (window.showSaveFilePicker) {
        try {
          fileHandle = await window.showSaveFilePicker({
            suggestedName: `${name}.${fmt}`,
            types: [{ description: 'Video File', accept: { [fmt === 'mp4' ? 'video/mp4' : 'video/webm']: [`.${fmt}`] } }],
          });
        } catch (err) {
          if (err.name === 'AbortError') {
            SR_Utils.showToast('Dialog dibatalkan. Render akan disimpan sebagai download otomatis.', 'info');
          }
        }
      }

      if (RenderQueue.getQueue().filter(j => j.status === 'waiting').length === 0) {
        RenderQueue.addJob({ resolution: res, fps, format: fmt, duration: dur,
                              filename: name, quality, hwAccel, trimStart, fileHandle });
      } else {
        const firstWaiting = RenderQueue.getQueue().find(j => j.status === 'waiting');
        if (firstWaiting) {
          firstWaiting.config.fileHandle = fileHandle;
        }
      }

      document.getElementById('modal-render').style.display = 'none'; // BUG-FIX: Tutup modal
      await RenderQueue.runAll();
    } catch(err) {
      SR_Utils.appendLog('[Error] btn-start-render: ' + err.message, 'error');
    }
  });

  document.getElementById('btn-start-render-all').addEventListener('click', async () => {
    if (RenderQueue.getQueue().filter(j => j.status === 'waiting').length === 0) {
      SR_Utils.showToast('Tambahkan job ke antrian terlebih dahulu', 'warn');
      return;
    }
    await RenderQueue.runAll();
  });

  // ── WEBCODES STATUS ───────────────────────────────────────────
  function checkWebCodecsSupport() {
    const badge = document.getElementById('webcodes-status');
    const codecEl = document.getElementById('canvas-codec');
    if (window.VideoEncoder && window.VideoFrame) {
      // BUG-001 FIX: null-check sebelum akses property badge
      if (badge) {
        badge.className = 'status-badge ok';
        badge.textContent = '⚡ WebCodecs Aktif';
      }
      if (codecEl) codecEl.textContent = 'WebCodecs: Aktif';
      SR_Utils.appendLog('[WebCodecs] ✅ Browser mendukung WebCodecs API — akselerasi hardware tersedia', 'success');
    } else {
      if (badge) {
        badge.className = 'status-badge warn';
        badge.textContent = '⚠️ WebCodecs Tidak Tersedia — Fallback Mode';
      }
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
    // BUG-M01 FIX: Muat Groq API key (bukan AssemblyAI yang sudah tidak digunakan)
    const groqKey = localStorage.getItem('sr_groq_key');
    if (groqKey) {
      const mainInput = document.getElementById('groq-api-key');
      const settingsInput = document.getElementById('settings-groq-key');
      if (mainInput) mainInput.value = groqKey;
      if (settingsInput) settingsInput.value = groqKey;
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
  // ── PRESET SYSTEM ──────────────────────────────────────────────
  window.PresetManager = {
    save: () => {
      const state = {};
      document.querySelectorAll('#panel-left input, #panel-left select, #panel-left textarea').forEach(el => {
        if (!el.id || el.type === 'file') return;
        state[el.id] = el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value;
      });
      const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(state));
      const dlAnchorElem = document.createElement('a');
      dlAnchorElem.setAttribute("href", dataStr);
      dlAnchorElem.setAttribute("download", "speedrender_preset.json");
      dlAnchorElem.click();
      SR_Utils.showToast('Preset berhasil disimpan', 'success');
    },
    load: (file) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const state = JSON.parse(e.target.result);
          for (const id in state) {
            const el = document.getElementById(id);
            if (el) {
              if (el.type === 'checkbox' || el.type === 'radio') {
                el.checked = state[id];
              } else {
                el.value = state[id];
              }
              el.dispatchEvent(new Event('input', {bubbles: true}));
              el.dispatchEvent(new Event('change', {bubbles: true}));
            }
          }
          SR_Utils.showToast('Preset berhasil dimuat!', 'success');
        } catch(err) {
          SR_Utils.showToast('Gagal memuat preset: file rusak', 'error');
        }
      };
      reader.readAsText(file);
    }
  };

  document.getElementById('btn-save-preset')?.addEventListener('click', () => window.PresetManager.save());
  document.getElementById('btn-load-preset')?.addEventListener('click', () => document.getElementById('input-load-preset')?.click());
  document.getElementById('input-load-preset')?.addEventListener('change', (e) => {
    if (e.target.files[0]) window.PresetManager.load(e.target.files[0]);
    e.target.value = '';
  });

  window.addEventListener('timeline-clip-updated', (e) => {
    const { track, id, clip } = e.detail;
    // Update data di mesin sesuai track
    if (track === 'subtitle') {
       const subs = SubtitleEngine.subtitles;
       const sub = subs.find(s => s.id === id);
       if (sub) { sub.start = clip.start; sub.end = clip.end; SubtitleEngine.updateStyle(); }
    } else if (track === 'overlay') {
       const ovs = CanvasRenderer.getOverlays();
       const ov = ovs.find(o => o.id === id);
       if (ov) { ov.startTime = clip.start; ov.endTime = clip.end; }
    } else if (track === 'audio') {
       // Support trim untuk audio
       const bufs = AudioEngine.audioBuffers;
       const buf = bufs.find(b => b.id === id);
       // Jika kita mau trimOffset
       if (buf) { buf.trimStart = clip.start; buf.trimEnd = clip.end; }
    }
    // Render ulang tampilan kalau diperlukan
  });

});

// ── GLOBAL HELPERS ───────────────────────────────────────────
function toggleKeyVisibility(inputId) {
  const input = document.getElementById(inputId);
  if (input) input.type = input.type === 'password' ? 'text' : 'password';
}
