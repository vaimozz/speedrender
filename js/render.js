/* ============================================================
   render.js — Multi-Render Queue + Live Logs
   ============================================================ */

'use strict';

const RenderQueue = (() => {
  let queue = [];        // { id, name, config, status, progress }
  let isRunning = false;
  let currentJobId = null;

  // ── ADD JOB ───────────────────────────────────────────────────
  function addJob(config) {
    const id = SR_Utils.genId();
    const [w, h] = (config.resolution || '1280x720').split('x').map(Number);
    const job = {
      id,
      name: config.filename || `render_${Date.now()}`,
      config: {
        width: w, height: h,
        fps: parseInt(config.fps || 30),
        format: config.format || 'mp4',
        quality: config.quality || 'medium',
        duration: config.duration || 10,
        filename: config.filename || `speedrender_${id}`,
        resolution: config.resolution || '1280x720',
        hwAccel: config.hwAccel || 'prefer-hardware', // BUG-I FIX: hwAccel tidak pernah disimpan ke config
        fileHandle: config.fileHandle || null,
        trimStart: config.trimStart || 0,  // FIX: trimStart tidak tersimpan → encoder selalu mulai dari t=0
      },
      status: 'waiting',
      progress: 0,
      blob: null,
    };
    queue.push(job);
    renderQueueUI();
    SR_Utils.appendLog(`[Antrian] Job ditambahkan: "${job.name}" (${job.config.resolution} @ ${job.config.fps}fps)`, 'info');
    return id;
  }

  function removeJob(id) {
    queue = queue.filter(j => j.id !== id);
    renderQueueUI();
  }

  // ── RUN ALL ───────────────────────────────────────────────────
  async function runAll() {
    if (isRunning) {
      SR_Utils.showToast('Render sedang berjalan!', 'warn');
      return;
    }
    const pending = queue.filter(j => j.status === 'waiting');
    if (pending.length === 0) {
      SR_Utils.showToast('Tidak ada antrian yang menunggu', 'warn');
      return;
    }
    isRunning = true;
    SR_Utils.appendLog(`[Antrian] Memulai ${pending.length} job render...`, 'info');

    for (const job of pending) {
      if (!isRunning) break;
      await runJob(job);
    }

    isRunning = false;
    SR_Utils.appendLog('[Antrian] Semua job selesai! 🎉', 'success');
    SR_Utils.showToast('Semua render selesai!', 'success');
  }

  // ── RUN SINGLE JOB ────────────────────────────────────────────
  async function runJob(job) {
    currentJobId = job.id;
    job.status = 'running';
    renderQueueUI();
    updateStatPanel('Merender...', 0, '—', '—', `0 / ${Math.round(job.config.duration * job.config.fps)}`, job.config.format.toUpperCase());

    SR_Utils.appendLog(`[Job] "${job.name}" dimulai — ${job.config.width}×${job.config.height} @ ${job.config.fps}fps`, 'frame');

    // Show progress area in render modal
    const progArea = document.getElementById('render-progress-area');
    if (progArea) progArea.style.display = '';
    const progBar = document.getElementById('render-progress-bar');
    const progText = document.getElementById('render-progress-text');

    // Set canvas size for render
    if (window.CanvasRenderer) {
      CanvasRenderer.setSize(job.config.width, job.config.height);
    }

    // OPTIMASI: Hentikan spectrum analyser selama rendering
    // untuk membebaskan CPU dari overhead Web Audio processing
    if (window.AudioEngine?.stopSpectrum) {
      AudioEngine.stopSpectrum();
    }
    // Pause audio preview selama render (audio akan di-encode offline)
    if (window.AudioEngine?.isPlaying) {
      AudioEngine.pause();
    }

    const onProgress = (p) => {
      job.progress = p.percent;
      renderQueueUI();
      updateStatPanel('Merender...', p.percent, p.renderFps, p.eta, `${p.frame} / ${p.totalFrames}`, job.config.format.toUpperCase());
      if (progBar) progBar.style.width = p.percent + '%';
      if (progText) progText.textContent = `Frame ${p.frame} / ${p.totalFrames} — ${p.percent}% — ETA: ${p.eta} — ${p.renderFps} fps render`;

      // Live render log
      if (p.frame % 30 === 0) {
        SR_Utils.appendLog(`[Frame] ${p.frame}/${p.totalFrames} (${p.percent}%) | Render FPS: ${p.renderFps} | ETA: ${p.eta}`, 'frame');
      }

      // Update modal live stats
      const rlFps   = document.getElementById('rl-fps');
      const rlFrame  = document.getElementById('rl-frame');
      const rlEta   = document.getElementById('rl-eta');
      const rlSize  = document.getElementById('rl-size');
      if (rlFps)   rlFps.textContent   = p.renderFps;
      if (rlFrame) rlFrame.textContent = `${p.frame} / ${p.totalFrames}`;
      if (rlEta)   rlEta.textContent   = p.eta;
    };

    try {
      const renderStartTime = performance.now();
      const blob = await Encoder.encodeJob(job.config, onProgress);
      const renderEndTime = performance.now();
      const elapsedSec = (renderEndTime - renderStartTime) / 1000;
      
      job.status = 'done';
      job.progress = 100;
      job.blob = blob;
      renderQueueUI();
      updateStatPanel('Selesai ✅', 100, '—', '0:00', `${Math.round(job.config.duration * job.config.fps)} / ${Math.round(job.config.duration * job.config.fps)}`, job.config.format.toUpperCase());

      let fileSizeStr = 'Tersimpan ke Disk';
      if (blob) {
        fileSizeStr = SR_Utils.formatBytes(blob.size);
        SR_Utils.appendLog(`[Job] "${job.name}" selesai! Ukuran: ${fileSizeStr}`, 'success');
        // Auto download if not streamed
        downloadBlob(blob, `${job.config.filename}.${job.config.format}`);
      } else {
        SR_Utils.appendLog(`[Job] "${job.name}" selesai! (Tersimpan ke Disk)`, 'success');
      }
      
      SR_Utils.showToast(`"${job.name}" selesai dirender!`, 'success');
      
      // Tampilkan keterangan selesai
      const successMsg = `Render Selesai!\n\n` +
                         `Lama Waktu Render: ${SR_Utils.formatTime(elapsedSec)}\n` +
                         `Lama Waktu Video: ${SR_Utils.formatTime(job.config.duration)}\n` +
                         `Format Video: ${job.config.format.toUpperCase()}\n` +
                         `Resolusi: ${job.config.resolution}\n` +
                         `Ukuran: ${fileSizeStr}`;
      alert(successMsg);

    } catch(err) {
      job.status = 'error';
      job.progress = 0;
      renderQueueUI();
      updateStatPanel('Error ❌', 0, '—', '—', '—', '—');
      SR_Utils.appendLog(`[Job] Error pada "${job.name}": ${err.message}`, 'error');
      SR_Utils.showToast(`Render gagal: ${err.message}`, 'error');
    }

    currentJobId = null;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function abort() {
    if (window.Encoder) Encoder.abort();
    isRunning = false;
    queue.forEach(j => { if (j.status === 'running') j.status = 'waiting'; });
    renderQueueUI();
    SR_Utils.appendLog('[Antrian] Render dihentikan', 'warn');
  }

  // ── UI RENDER ─────────────────────────────────────────────────
  function renderQueueUI() {
    // Sidebar queue
    const sideQ = document.getElementById('render-queue');
    // Modal queue
    const modalQ = document.getElementById('render-modal-queue');

    const html = queue.length === 0
      ? '<p class="empty-hint">Belum ada antrian render.</p>'
      : queue.map(job => {
          // BUG-FIX: Escape nama job untuk mencegah XSS
          const safeName = SR_Utils.escapeHtml(job.name);
          const safeRes = SR_Utils.escapeHtml(job.config.resolution);
          const safeFmt = SR_Utils.escapeHtml(job.config.format.toUpperCase());
          const safeQuality = SR_Utils.escapeHtml(job.config.quality);
          return `
          <div class="render-job" data-id="${job.id}">
            <div class="render-job-info">
              <div class="render-job-name">${safeName}</div>
              <div class="render-job-meta">${safeRes} • ${job.config.fps}fps • ${safeFmt} • ${safeQuality}</div>
              ${job.status === 'running' ? `<div class="progress-bar-wrap" style="margin-top:4px"><div class="progress-bar" style="width:${job.progress}%"></div></div>` : ''}
            </div>
            <span class="render-job-status status-${job.status}">${statusLabel(job.status)}</span>
            ${job.status === 'done' ? `<button class="btn-icon-sm" data-render-action="download" data-job-id="${job.id}">⬇</button>` : ''}
            ${['waiting','error'].includes(job.status) ? `<button class="btn-icon-sm" style="color:#ef4444" data-render-action="remove" data-job-id="${job.id}">✕</button>` : ''}
          </div>
        `;
        }).join('');

    if (sideQ) sideQ.innerHTML = html;
    if (modalQ) modalQ.innerHTML = html;
    [sideQ, modalQ].forEach(bindQueueActions);
  }

  function bindQueueActions(container) {
    if (!container) return;
    container.querySelectorAll('[data-render-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.jobId;
        if (btn.dataset.renderAction === 'download') reDownload(id);
        if (btn.dataset.renderAction === 'remove') removeJob(id);
      });
    });
  }

  function statusLabel(s) {
    const map = { waiting: 'Menunggu', running: 'Merender...', done: 'Selesai', error: 'Error' };
    return map[s] || s;
  }

  function updateStatPanel(status, pct, fps, eta, frame, codec) {
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    set('stat-status', status);
    set('stat-progress', pct + '%');
    set('stat-fps', fps);
    set('stat-eta', eta);
    set('stat-frame', frame);
    set('stat-codec', codec);
  }

  function reDownload(id) {
    const job = queue.find(j => j.id === id);
    if (job?.blob) downloadBlob(job.blob, `${job.config.filename}.${job.config.format}`);
  }

  function getQueue() { return queue; }
  function stop() { isRunning = false; }

  return {
    addJob, removeJob, runAll, runJob, abort, reDownload,
    renderQueueUI, getQueue, stop,
    get isRunning() { return isRunning; },
  };
})();

window.RenderQueue = RenderQueue;
