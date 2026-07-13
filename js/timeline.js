/* ============================================================
   timeline.js — Multi-track Timeline UI
   ============================================================ */

'use strict';

const Timeline = (() => {
  let clips = {
    video: [],
    overlay: [],
    audio: [],
    text: [],
    subtitle: [],
  };
  let totalDuration = 0;
  let currentTime = 0;
  let zoom = 1;          // px per second
  let pxPerSec = 80;
  let dragging = null;

  function setDuration(sec) {
    totalDuration = sec;
    renderRuler();
    renderAllTracks();
  }

  function setCurrentTime(t) {
    currentTime = t;
    updatePlayhead();
  }

  function addClip(track, clip) {
    if (!clips[track]) return;
    clips[track].push(clip);
    renderTrack(track);
  }

  function removeClip(track, id) {
    if (!clips[track]) return;
    clips[track] = clips[track].filter(c => c.id !== id);
    renderTrack(track);
  }

  // ── RULER ─────────────────────────────────────────────────────
  function renderRuler() {
    const ruler = document.getElementById('timeline-ruler');
    if (!ruler) return;
    ruler.innerHTML = '';
    const totalPx = Math.max(totalDuration * pxPerSec, 1000);
    ruler.style.width = totalPx + 'px';

    const step = pxPerSec >= 80 ? 1 : (pxPerSec >= 40 ? 2 : 5);
    for (let s = 0; s <= Math.ceil(totalDuration) + 10; s += step) {
      const tick = document.createElement('div');
      tick.style.cssText = `
        position: absolute;
        left: ${s * pxPerSec}px;
        top: 0;
        height: 100%;
        display: flex;
        align-items: center;
        padding-left: 3px;
        font-size: 9px;
        color: rgba(136,136,170,0.7);
        border-left: 1px solid rgba(255,255,255,0.06);
        white-space: nowrap;
        pointer-events: none;
      `;
      tick.textContent = SR_Utils.formatTime(s);
      ruler.appendChild(tick);
    }
  }

  // ── TRACK RENDER ──────────────────────────────────────────────
  function renderTrack(trackName) {
    const track = document.getElementById(`track-${trackName}`);
    if (!track) return;
    track.innerHTML = '';
    const totalPx = Math.max(totalDuration * pxPerSec, 1000);
    track.style.width = totalPx + 'px';

    const colorMap = {
      video: 'clip-video', overlay: 'clip-overlay',
      audio: 'clip-audio', text: 'clip-text', subtitle: 'clip-subtitle'
    };

    (clips[trackName] || []).forEach(clip => {
      const el = document.createElement('div');
      el.className = `track-clip ${colorMap[trackName] || ''}`;
      el.style.left = (clip.start * pxPerSec) + 'px';
      el.style.width = ((clip.end - clip.start) * pxPerSec) + 'px';
      el.title = clip.name || '';
      
      const label = document.createElement('span');
      label.textContent = clip.name || '';
      label.style.pointerEvents = 'none';
      el.appendChild(label);

      el.dataset.id = clip.id;
      el.dataset.track = trackName;

      // Handles for trimming
      const handleLeft = document.createElement('div');
      handleLeft.className = 'clip-handle-left';
      handleLeft.dataset.handle = 'left';
      handleLeft.addEventListener('mousedown', startTrim);
      el.appendChild(handleLeft);

      const handleRight = document.createElement('div');
      handleRight.className = 'clip-handle-right';
      handleRight.dataset.handle = 'right';
      handleRight.addEventListener('mousedown', startTrim);
      el.appendChild(handleRight);

      // Drag to move
      el.addEventListener('mousedown', startDrag);
      track.appendChild(el);
    });
  }

  function renderAllTracks() {
    Object.keys(clips).forEach(t => renderTrack(t));
  }

  // ── PLAYHEAD ─────────────────────────────────────────────────
  function updatePlayhead() {
    const ph = document.getElementById('timeline-playhead');
    if (!ph) return;
    const x = currentTime * pxPerSec;
    ph.style.left = x + 'px';
    // Auto scroll if needed
    const content = document.getElementById('tracks-content');
    if (content && x > content.scrollLeft + content.clientWidth - 40) {
      content.scrollLeft = x - 100;
    }
  }

  // ── DRAG ─────────────────────────────────────────────────────
  function startDrag(e) {
    if (e.target.classList.contains('clip-handle-left') || e.target.classList.contains('clip-handle-right')) return;
    e.preventDefault();
    const el = e.currentTarget;
    const trackName = el.dataset.track;
    const id = el.dataset.id;
    const clip = clips[trackName]?.find(c => c.id === id);
    if (!clip) return;

    const startX = e.clientX;
    const origStart = clip.start;
    const duration = clip.end - clip.start;

    function onMove(e2) {
      const dx = e2.clientX - startX;
      const dt = dx / pxPerSec;
      clip.start = Math.max(0, origStart + dt);
      clip.end = clip.start + duration;
      el.style.left = (clip.start * pxPerSec) + 'px';
    }
    function onUp() {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      window.dispatchEvent(new CustomEvent('timeline-clip-updated', { detail: { track: trackName, id: clip.id, clip } }));
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  function startTrim(e) {
    e.preventDefault();
    e.stopPropagation();
    const handle = e.target;
    const isLeft = handle.dataset.handle === 'left';
    const el = handle.parentElement;
    
    const trackName = el.dataset.track;
    const id = el.dataset.id;
    const clip = clips[trackName]?.find(c => c.id === id);
    if (!clip) return;

    const startX = e.clientX;
    const origStart = clip.start;
    const origEnd = clip.end;

    function onMove(e2) {
      const dx = e2.clientX - startX;
      const dt = dx / pxPerSec;
      
      if (isLeft) {
        clip.start = Math.max(0, Math.min(origStart + dt, origEnd - 0.1));
        el.style.left = (clip.start * pxPerSec) + 'px';
        el.style.width = ((clip.end - clip.start) * pxPerSec) + 'px';
      } else {
        clip.end = Math.max(origStart + 0.1, origEnd + dt);
        el.style.width = ((clip.end - clip.start) * pxPerSec) + 'px';
      }
    }
    function onUp() {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      window.dispatchEvent(new CustomEvent('timeline-clip-updated', { detail: { track: trackName, id: clip.id, clip } }));
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  // ── ZOOM ─────────────────────────────────────────────────────
  function zoomIn() {
    pxPerSec = Math.min(pxPerSec * 1.5, 400);
    document.getElementById('tl-zoom-val').textContent = Math.round(pxPerSec / 0.8) + '%';
    renderRuler(); renderAllTracks(); updatePlayhead();
  }
  function zoomOut() {
    pxPerSec = Math.max(pxPerSec / 1.5, 20);
    document.getElementById('tl-zoom-val').textContent = Math.round(pxPerSec / 0.8) + '%';
    renderRuler(); renderAllTracks(); updatePlayhead();
  }
  function fitToWindow() {
    const content = document.getElementById('tracks-content');
    if (!content || totalDuration <= 0) return;
    pxPerSec = Math.floor(content.clientWidth / totalDuration);
    document.getElementById('tl-zoom-val').textContent = Math.round(pxPerSec / 0.8) + '%';
    renderRuler(); renderAllTracks(); updatePlayhead();
  }

  // Click on ruler to seek
  function initSeek() {
    const content = document.getElementById('tracks-content');
    if (!content) return;
    const ruler = document.getElementById('timeline-ruler');
    ruler.addEventListener('click', e => {
      const rect = ruler.getBoundingClientRect();
      const x = e.clientX - rect.left + content.scrollLeft;
      const t = x / pxPerSec;
      window.dispatchEvent(new CustomEvent('timeline-seek', { detail: { time: t } }));
    });
  }

  return {
    setDuration, setCurrentTime, addClip, removeClip,
    renderAllTracks, renderRuler, updatePlayhead,
    zoomIn, zoomOut, fitToWindow, initSeek,
    get clips() { return clips; },
    get pxPerSec() { return pxPerSec; },
  };
})();

window.Timeline = Timeline;
