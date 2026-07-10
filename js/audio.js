/* ============================================================
   audio.js — Web Audio API, Spectrum FFT, Beat Detection
   ============================================================ */

'use strict';

const AudioEngine = (() => {
  let audioCtx = null;
  let analyser = null;
  let gainNode = null;
  let sourceNodes = [];
  let audioBuffers = [];   // { id, name, buffer, duration }
  let currentIndex = 0;
  let isPlaying = false;
  let startTime = 0;
  let pauseOffset = 0;
  let spectrumAnimId = null;
  let spectrumCanvas = null;
  let spectrumCtx = null;
  let beatCallbacks = [];
  let lastBeatTime = 0;
  let beatSensitivity = 5;
  let bpmData = {};         // id -> bpm
  let peakHistory = new Float32Array(128);
  let beatDecay = 0;
  const FFT_SIZE = 2048;

  function ensureContext() {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0.8;
      gainNode = audioCtx.createGain();
      gainNode.gain.value = 1.0;
      analyser.connect(gainNode);
      gainNode.connect(audioCtx.destination);
    }
    return audioCtx;
  }

  async function loadAudioFile(file) {
    const ctx = ensureContext();
    const ab = await SR_Utils.readFileAsArrayBuffer(file);
    const buffer = await ctx.decodeAudioData(ab);
    const id = SR_Utils.genId();
    const item = { id, name: file.name, buffer, duration: buffer.duration };
    audioBuffers.push(item);
    // Detect BPM in background
    setTimeout(() => {
      const bpm = SR_Utils.detectBPM(buffer);
      bpmData[id] = bpm;
      SR_Utils.appendLog(`[Audio] "${file.name}" — durasi: ${SR_Utils.formatTime(buffer.duration)}, BPM terdeteksi: ~${bpm}`, 'info');
    }, 100);
    return item;
  }

  function removeAudio(id) {
    audioBuffers = audioBuffers.filter(a => a.id !== id);
  }

  function shuffleAudio() {
    audioBuffers = SR_Utils.shuffleArray(audioBuffers);
    currentIndex = 0;
    SR_Utils.appendLog('[Audio] Urutan audio diacak.', 'info');
  }

  function setVolume(pct) {
    ensureContext();
    gainNode.gain.value = pct / 100;
  }

  function stopAll() {
    sourceNodes.forEach(s => { try { s.stop(); } catch(e){} });
    sourceNodes = [];
    isPlaying = false;
  }

  function playFrom(audioId, offset = 0) {
    if (audioBuffers.length === 0) return;
    stopAll();
    ensureContext();
    const item = audioId ? audioBuffers.find(a => a.id === audioId) : audioBuffers[currentIndex];
    if (!item) return;
    const src = audioCtx.createBufferSource();
    src.buffer = item.buffer;
    src.connect(analyser);
    src.start(0, offset);
    sourceNodes.push(src);
    isPlaying = true;
    startTime = audioCtx.currentTime - offset;
    pauseOffset = 0;
    src.onended = () => { /* chain to next if needed */ };
  }

  function pause() {
    if (!isPlaying) return;
    pauseOffset = audioCtx.currentTime - startTime;
    stopAll();
  }

  function resume() {
    if (isPlaying) return;
    playFrom(null, pauseOffset);
  }

  function getCurrentTime() {
    if (!audioCtx) return 0;
    if (!isPlaying) return pauseOffset;
    return audioCtx.currentTime - startTime;
  }

  // ── SPECTRUM VISUALIZER ───────────────────────────────────────
  function startSpectrum(canvas, style = 'bars', color = '#7C3AED', position = 'bottom') {
    if (!analyser) return;
    spectrumCanvas = canvas;
    spectrumCtx = canvas.getContext('2d');
    cancelAnimationFrame(spectrumAnimId);

    const bufLen = analyser.frequencyBinCount;
    const dataArr = new Uint8Array(bufLen);
    const gradColor2 = '#2563EB';

    function drawFrame() {
      spectrumAnimId = requestAnimationFrame(drawFrame);
      analyser.getByteFrequencyData(dataArr);

      const W = canvas.width;
      const H = canvas.height;
      spectrumCtx.clearRect(0, 0, W, H);

      if (style === 'bars') drawBars(dataArr, W, H, color, gradColor2, position);
      else if (style === 'wave') drawWave(dataArr, W, H, color);
      else if (style === 'circle') drawCircle(dataArr, W, H, color);
      else if (style === 'mirror') drawMirror(dataArr, W, H, color, gradColor2);

      detectBeat(dataArr);
    }
    drawFrame();
  }

  function drawBars(data, W, H, col, col2, position) {
    const barCount = Math.floor(data.length / 2);
    const barW = W / barCount;
    const isBottom = position === 'bottom' || position === 'full';
    const maxH = position === 'full' ? H : H * 0.4;

    for (let i = 0; i < barCount; i++) {
      const val = data[i] / 255;
      const bH = val * maxH;
      const x = i * barW;
      const grad = spectrumCtx.createLinearGradient(0, 0, 0, maxH);
      grad.addColorStop(0, col2);
      grad.addColorStop(1, col);
      spectrumCtx.fillStyle = grad;
      spectrumCtx.globalAlpha = 0.85;
      if (isBottom) {
        spectrumCtx.fillRect(x, H - bH, barW - 1, bH);
      } else {
        spectrumCtx.fillRect(x, 0, barW - 1, bH);
      }
    }
    spectrumCtx.globalAlpha = 1;
  }

  function drawWave(data, W, H, col) {
    spectrumCtx.beginPath();
    spectrumCtx.strokeStyle = col;
    spectrumCtx.lineWidth = 2;
    spectrumCtx.shadowBlur = 8;
    spectrumCtx.shadowColor = col;
    const sliceW = W / data.length;
    let x = 0;
    for (let i = 0; i < data.length; i++) {
      const y = (data[i] / 255) * H;
      if (i === 0) spectrumCtx.moveTo(x, y);
      else spectrumCtx.lineTo(x, y);
      x += sliceW;
    }
    spectrumCtx.stroke();
    spectrumCtx.shadowBlur = 0;
  }

  function drawCircle(data, W, H, col) {
    const cx = W / 2, cy = H / 2;
    const radius = Math.min(W, H) * 0.25;
    spectrumCtx.strokeStyle = col;
    spectrumCtx.lineWidth = 2;
    spectrumCtx.shadowBlur = 12;
    spectrumCtx.shadowColor = col;
    spectrumCtx.beginPath();
    const step = data.length / 360;
    for (let angle = 0; angle < 360; angle++) {
      const i = Math.floor(angle * step);
      const len = (data[i] / 255) * radius;
      const rad = (angle * Math.PI) / 180;
      const x1 = cx + Math.cos(rad) * radius;
      const y1 = cy + Math.sin(rad) * radius;
      const x2 = cx + Math.cos(rad) * (radius + len);
      const y2 = cy + Math.sin(rad) * (radius + len);
      spectrumCtx.moveTo(x1, y1);
      spectrumCtx.lineTo(x2, y2);
    }
    spectrumCtx.stroke();
    spectrumCtx.shadowBlur = 0;
  }

  function drawMirror(data, W, H, col, col2) {
    const barCount = Math.floor(data.length / 2);
    const barW = W / barCount;
    const half = H / 2;
    for (let i = 0; i < barCount; i++) {
      const val = data[i] / 255;
      const bH = val * half;
      const x = i * barW;
      const grad = spectrumCtx.createLinearGradient(0, half - bH, 0, half + bH);
      grad.addColorStop(0, col);
      grad.addColorStop(0.5, col2);
      grad.addColorStop(1, col);
      spectrumCtx.fillStyle = grad;
      spectrumCtx.globalAlpha = 0.85;
      spectrumCtx.fillRect(x, half - bH, barW - 1, bH * 2);
    }
    spectrumCtx.globalAlpha = 1;
  }

  function stopSpectrum() {
    cancelAnimationFrame(spectrumAnimId);
    if (spectrumCtx && spectrumCanvas) {
      spectrumCtx.clearRect(0, 0, spectrumCanvas.width, spectrumCanvas.height);
    }
  }

  // ── BEAT DETECTION ────────────────────────────────────────────
  function detectBeat(freqData) {
    const bass = freqData.slice(0, 10);
    const energy = bass.reduce((a, b) => a + b, 0) / bass.length;
    const histAvg = peakHistory.reduce((a, b) => a + b, 0) / peakHistory.length;
    const threshold = histAvg * (1 + (beatSensitivity * 0.08));

    // Shift history
    peakHistory.copyWithin(1, 0);
    peakHistory[0] = energy;

    const now = performance.now();
    if (energy > threshold && energy > 60 && (now - lastBeatTime) > 300) {
      lastBeatTime = now;
      beatDecay = 1.0;
      beatCallbacks.forEach(cb => cb({ energy, normalized: energy / 255, bpm: bpmData[currentAudioId()] }));
    }

    // Decay
    beatDecay = Math.max(0, beatDecay - 0.04);
  }

  function onBeat(cb) { beatCallbacks.push(cb); }
  function offBeat(cb) { beatCallbacks = beatCallbacks.filter(c => c !== cb); }
  function getBeatDecay() { return beatDecay; }
  function setBeatSensitivity(v) { beatSensitivity = SR_Utils.clamp(v, 1, 10); }

  function currentAudioId() {
    return audioBuffers[currentIndex]?.id;
  }

  // ── REALTIME FREQ DATA (for canvas renderer) ──────────────────
  function getFreqData() {
    if (!analyser) return new Uint8Array(0);
    const arr = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(arr);
    return arr;
  }

  function getWaveData() {
    if (!analyser) return new Uint8Array(0);
    const arr = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(arr);
    return arr;
  }

  return {
    loadAudioFile, removeAudio, shuffleAudio, setVolume,
    stopAll, playFrom, pause, resume, getCurrentTime,
    startSpectrum, stopSpectrum,
    onBeat, offBeat, getBeatDecay, setBeatSensitivity,
    getFreqData, getWaveData,
    get audioBuffers() { return audioBuffers; },
    get isPlaying() { return isPlaying; },
    get currentIndex() { return currentIndex; },
    set currentIndex(v) { currentIndex = v; },
    get bpmData() { return bpmData; },
  };
})();

window.AudioEngine = AudioEngine;
