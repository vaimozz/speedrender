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
  let beatSensitivity = 5;  // 1-10
  let bpmData = {};         // id -> bpm
  let peakHistory = new Float32Array(128);
  let beatDecay = 0;
  let engineLoopId = null;

  // Deklarasi di sini agar resetBeatState() bisa mengakses (BUG-5 FIX)
  let offlineSpectrumSmoothing = null;
  let lastOfflineTime = -1;
  let lastOfflineData = null; // Cache to prevent double FFT per frame
  let offlineFreqBuffer = null;
  let fftReBuffer = null;
  let fftImBuffer = null;
  let fftPlan = null;

  // Mastering settings
  let masteringBass = 0;
  let masteringTreble = 0;
  let masteringReverb = 0; // 0-1
  let masteringCompressor = false;
  let masteringPan = 0; // -1 to 1
  let masteringPreset = 'default';
  
  let bassEQ, trebleEQ, compressor, convolver, reverbDry, reverbWet, pannerNode;
  
  let globalStartOffset = 0; // Where in the total playlist we started playing
  let contextTimeAtStart = 0;
  let loopEnabled = false;

  const FFT_SIZE = 2048;

  function ensureContext() {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0.8;
      
      // -- Mastering Nodes Setup --
      bassEQ = audioCtx.createBiquadFilter();
      bassEQ.type = 'lowshelf';
      bassEQ.frequency.value = 250;
      bassEQ.gain.value = masteringBass;

      trebleEQ = audioCtx.createBiquadFilter();
      trebleEQ.type = 'highshelf';
      trebleEQ.frequency.value = 4000;
      trebleEQ.gain.value = masteringTreble;

      compressor = audioCtx.createDynamicsCompressor();
      compressor.knee.value = 40;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.25;
      compressor.threshold.value = masteringCompressor ? -24 : 0;
      compressor.ratio.value = masteringCompressor ? 4 : 1;

      // Stereo Panner for 8D Audio
      pannerNode = audioCtx.createStereoPanner();
      pannerNode.pan.value = masteringPan;

      convolver = audioCtx.createConvolver();
      // Generate simple impulse response
      const length = audioCtx.sampleRate * 2;
      const impulse = audioCtx.createBuffer(2, length, audioCtx.sampleRate);
      for (let i = 0; i < length; i++) {
        const decay = Math.pow(1 - i / length, 3);
        impulse.getChannelData(0)[i] = (Math.random() * 2 - 1) * decay;
        impulse.getChannelData(1)[i] = (Math.random() * 2 - 1) * decay;
      }
      convolver.buffer = impulse;

      reverbWet = audioCtx.createGain();
      reverbWet.gain.value = masteringReverb;
      reverbDry = audioCtx.createGain();
      reverbDry.gain.value = 1 - (masteringReverb * 0.5);

      gainNode = audioCtx.createGain();
      gainNode.gain.value = 1.0;

      // Connect: analyser -> EQ -> Comp -> Panner -> Split(Dry/Wet) -> gainNode -> destination
      analyser.connect(bassEQ);
      bassEQ.connect(trebleEQ);
      trebleEQ.connect(compressor);

      compressor.connect(pannerNode);

      pannerNode.connect(reverbDry);
      pannerNode.connect(convolver);
      convolver.connect(reverbWet);

      reverbDry.connect(gainNode);
      reverbWet.connect(gainNode);

      gainNode.connect(audioCtx.destination);

      if (!engineLoopId) {
        audioEngineLoop();
      }
    }
    return audioCtx;
  }

  function resetOfflineAnalysisCache() {
    offlineSpectrumSmoothing = null;
    lastOfflineTime = -1;
    lastOfflineData = null;
  }

  function audioEngineLoop() {
    engineLoopId = requestAnimationFrame(audioEngineLoop);
    if (!analyser || !isPlaying) return;
    
    // 8D Audio Realtime Pan (Oscillate every 8 seconds)
    if (masteringPreset === '8d' && pannerNode) {
      const t = getCurrentTime();
      pannerNode.pan.value = Math.sin((t / 8) * Math.PI * 2);
    }
    
    const bufLen = analyser.frequencyBinCount;
    const dataArr = new Uint8Array(bufLen);
    analyser.getByteFrequencyData(dataArr);
    
    detectBeat(dataArr);
  }

  async function loadAudioFile(file) {
    const ctx = ensureContext();
    const ab = await SR_Utils.readFileAsArrayBuffer(file);
    const buffer = await ctx.decodeAudioData(ab);
    const id = SR_Utils.genId();
    const item = { id, name: file.name, buffer, duration: buffer.duration };
    audioBuffers.push(item);
    resetOfflineAnalysisCache();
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
    resetOfflineAnalysisCache();
  }

  function shuffleAudio() {
    audioBuffers = SR_Utils.shuffleArray(audioBuffers);
    currentIndex = 0;
    resetOfflineAnalysisCache();
    SR_Utils.appendLog('[Audio] Urutan audio diacak.', 'info');
  }

  function setVolume(pct) {
    ensureContext();
    // BUG-015 FIX: Pastikan gainNode sudah ada sebelum akses property
    if (gainNode) gainNode.gain.value = pct / 100;
  }

  let _isMuted = false;
  let _savedVolume = 1.0;

  function setMuted(muted) {
    ensureContext();
    if (!gainNode) return;
    _isMuted = muted;
    if (muted) {
      _savedVolume = gainNode.gain.value;
      gainNode.gain.value = 0;
    } else {
      gainNode.gain.value = _savedVolume;
    }
  }

  function stopAll() {
    sourceNodes.forEach(s => { try { s.stop(); s.disconnect(); } catch(e){} });
    sourceNodes = [];
    isPlaying = false;
  }

  function getTotalDuration() {
    return audioBuffers.reduce((acc, a) => acc + a.duration, 0) || 0;
  }

  function getPlaylistLocalTime(globalOffset, shouldLoop = loopEnabled) {
    if (audioBuffers.length === 0) return null;
    const total = getTotalDuration();
    if (total <= 0) return null;

    let t = Math.max(0, Number(globalOffset) || 0);
    if (t >= total) {
      if (!shouldLoop) return null;
      t = t % total;
    }

    let idx = 0;
    while (idx < audioBuffers.length) {
      if (t < audioBuffers[idx].duration) break;
      t -= audioBuffers[idx].duration;
      idx++;
    }
    if (idx >= audioBuffers.length) {
      if (!shouldLoop) return null;
      idx = 0;
      t = 0;
    }
    return { idx, localOffset: t };
  }

  function playFrom(globalOffset = 0) {
    if (audioBuffers.length === 0) return;
    stopAll();
    ensureContext();

    const playlistTime = getPlaylistLocalTime(globalOffset, loopEnabled);
    if (!playlistTime) {
      pauseOffset = getTotalDuration();
      return;
    }

    const { idx, localOffset } = playlistTime;
    currentIndex = idx;
    const item = audioBuffers[idx];
    
    const src = audioCtx.createBufferSource();
    src.buffer = item.buffer;
    src.connect(analyser);
    src.start(0, localOffset);
    sourceNodes.push(src);
    
    isPlaying = true;
    globalStartOffset = globalOffset;
    contextTimeAtStart = audioCtx.currentTime;
    pauseOffset = globalOffset;

    src.onended = () => {
      const sourceIndex = sourceNodes.indexOf(src);
      if (sourceIndex !== -1) sourceNodes.splice(sourceIndex, 1);
      try { src.disconnect(); } catch(e){}
      if (!isPlaying || sourceIndex === -1) return; // Stopped manually or another track playing
      const nextGlobalOffset = globalStartOffset + (audioCtx.currentTime - contextTimeAtStart);
      const total = getTotalDuration();
      if (!loopEnabled && nextGlobalOffset >= total - 0.02) {
        isPlaying = false;
        pauseOffset = total;
        return;
      }
      // BUG-N FIX: Guard agar tidak infinite loop jika offset tidak maju (floating point / audio pendek)
      if (nextGlobalOffset < globalStartOffset + 0.05) return;
      playFrom(nextGlobalOffset);
    };
  }

  function pause() {
    if (!isPlaying) return;
    pauseOffset = getCurrentTime();
    stopAll();
  }

  function setPauseOffset(t) {
    pauseOffset = Math.max(0, t);
  }

  function setLoop(v) {
    loopEnabled = !!v;
    resetOfflineAnalysisCache();
    if (!loopEnabled && getTotalDuration() > 0 && getCurrentTime() >= getTotalDuration()) {
      pauseOffset = getTotalDuration();
      stopAll();
    }
  }

  function resume() {
    if (isPlaying) return;
    // BUG-L10 FIX: Jika semua audio dihapus, reset state daripada crash
    if (audioBuffers.length === 0) {
      isPlaying = false;
      pauseOffset = 0;
      return;
    }
    playFrom(pauseOffset);
  }

  function getCurrentTime() {
    if (!audioCtx) return 0;
    if (!isPlaying) return pauseOffset;
    return globalStartOffset + (audioCtx.currentTime - contextTimeAtStart);
  }

  function setMastering(bass, treble, reverbPct, useCompressor, pan, preset) {
    masteringBass = bass;
    masteringTreble = treble;
    masteringReverb = reverbPct / 100;
    masteringCompressor = useCompressor;
    masteringPan = pan / 100;
    masteringPreset = preset || 'default';

    if (bassEQ) bassEQ.gain.value = bass;
    if (trebleEQ) trebleEQ.gain.value = treble;
    
    if (compressor) {
      if (useCompressor) {
        compressor.threshold.value = -24;
        compressor.ratio.value = 4;
      } else {
        compressor.threshold.value = 0;
        compressor.ratio.value = 1;
      }
    }
    
    if (pannerNode) {
      // If not 8d, set manual pan
      if (masteringPreset !== '8d') {
        pannerNode.pan.value = masteringPan;
      }
    }
    
    if (reverbWet && reverbDry) {
      reverbWet.gain.value = masteringReverb;
      reverbDry.gain.value = 1 - (masteringReverb * 0.5);
    }
  }

  // ── OFFLINE AUDIO RENDERER (For Video Export) ───────────────────
  async function generateOfflineMix(targetDurationSeconds, trimStart = 0, shouldLoop = loopEnabled) {
    if (audioBuffers.length === 0 || targetDurationSeconds <= 0) return null;
    
    const sampleRate = audioBuffers[0].buffer.sampleRate;
    const channels = audioBuffers[0].buffer.numberOfChannels || 2;
    const length = Math.ceil(targetDurationSeconds * sampleRate);
    
    const offlineCtx = new OfflineAudioContext(channels, length, sampleRate);
    
    // Create mix gain and apply mastering chain
    const mixGain = offlineCtx.createGain();
    mixGain.gain.value = 1.0;

    const oBassEQ = offlineCtx.createBiquadFilter();
    oBassEQ.type = 'lowshelf';
    oBassEQ.frequency.value = 250;
    oBassEQ.gain.value = masteringBass;

    const oTrebleEQ = offlineCtx.createBiquadFilter();
    oTrebleEQ.type = 'highshelf';
    oTrebleEQ.frequency.value = 4000;
    oTrebleEQ.gain.value = masteringTreble;

    const oComp = offlineCtx.createDynamicsCompressor();
    oComp.knee.value = 40;
    oComp.attack.value = 0.003;
    oComp.release.value = 0.25;
    oComp.threshold.value = masteringCompressor ? -24 : 0;
    oComp.ratio.value = masteringCompressor ? 4 : 1;

    const oPanNode = offlineCtx.createStereoPanner();
    if (masteringPreset === '8d') {
      // Create a sine wave curve for the 8D audio pan throughout the entire render
      const curveLength = Math.ceil(targetDurationSeconds * 2); // 2 points per second is enough
      const panCurve = new Float32Array(curveLength);
      for (let i = 0; i < curveLength; i++) {
        // time at this point
        const t = (i / (curveLength - 1)) * targetDurationSeconds;
        panCurve[i] = Math.sin((t / 8) * Math.PI * 2);
      }
      oPanNode.pan.setValueCurveAtTime(panCurve, 0, targetDurationSeconds);
    } else {
      oPanNode.pan.value = masteringPan;
    }

    const oConv = offlineCtx.createConvolver();
    const ilength = sampleRate * 2;
    const iBuf = offlineCtx.createBuffer(2, ilength, sampleRate);
    for (let i = 0; i < ilength; i++) {
      const decay = Math.pow(1 - i / ilength, 3);
      iBuf.getChannelData(0)[i] = (Math.random() * 2 - 1) * decay;
      iBuf.getChannelData(1)[i] = (Math.random() * 2 - 1) * decay;
    }
    oConv.buffer = iBuf;

    const oRWet = offlineCtx.createGain();
    oRWet.gain.value = masteringReverb;
    const oRDry = offlineCtx.createGain();
    oRDry.gain.value = 1 - (masteringReverb * 0.5);

    mixGain.connect(oBassEQ);
    oBassEQ.connect(oTrebleEQ);
    oTrebleEQ.connect(oComp);
    oComp.connect(oPanNode);
    oPanNode.connect(oRDry);
    oPanNode.connect(oConv);
    oConv.connect(oRWet);
    oRDry.connect(offlineCtx.destination);
    oRWet.connect(offlineCtx.destination);
    
    const totalPlaylistDuration = getTotalDuration();
    let globalOffset = Math.max(0, Number(trimStart) || 0);
    if (totalPlaylistDuration <= 0) return null;
    if (globalOffset >= totalPlaylistDuration) {
      if (!shouldLoop) {
        SR_Utils.appendLog(`[Audio] Merender OfflineMix silence: ${targetDurationSeconds} detik dari offset ${trimStart}s...`, 'info');
        return offlineCtx.startRendering();
      }
      globalOffset %= totalPlaylistDuration;
    }
    
    let currentLocalOffset = 0;
    let idx = 0;
    
    // Find starting track and local offset
    let temp = globalOffset;
    while (idx < audioBuffers.length) {
       if (temp < audioBuffers[idx].duration) {
          currentLocalOffset = temp;
          break;
       }
       temp -= audioBuffers[idx].duration;
       idx++;
    }

    let currentTime = 0;

    // Loop audios until targetDuration is reached, only when the UI loop mode is enabled.
    let skippedTracks = 0;
    while (currentTime < targetDurationSeconds) {
      const listIndex = shouldLoop ? (idx % audioBuffers.length) : idx;
      if (listIndex >= audioBuffers.length) break;

      const item = audioBuffers[listIndex];
      if (!item.buffer || item.duration <= 0) {
        idx++;
        skippedTracks++;
        if (skippedTracks >= audioBuffers.length) break;
        continue;
      }
      skippedTracks = 0;

      const src = offlineCtx.createBufferSource();
      src.buffer = item.buffer;
      src.connect(mixGain);
      
      const playDuration = Math.min(item.duration - currentLocalOffset, targetDurationSeconds - currentTime);
      if (playDuration > 0) {
        src.start(currentTime, currentLocalOffset, playDuration);
      }
      
      currentTime += playDuration;
      currentLocalOffset = 0; // reset for next tracks
      idx++;
      if (!shouldLoop && idx >= audioBuffers.length) break;
    }

    SR_Utils.appendLog(`[Audio] Merender OfflineMix: ${targetDurationSeconds} detik dari offset ${trimStart}s...`, 'info');
    const renderedBuffer = await offlineCtx.startRendering();
    return renderedBuffer;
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
    detectBeatInternal(freqData, performance.now());
  }

  function detectBeatOffline(freqData, timeMs) {
    detectBeatInternal(freqData, timeMs);
  }

  function detectBeatInternal(freqData, now) {
    const bass = freqData.slice(0, 10);
    const energy = bass.reduce((a, b) => a + b, 0) / bass.length;
    const histAvg = peakHistory.reduce((a, b) => a + b, 0) / peakHistory.length;
    const threshold = histAvg * (1 + (beatSensitivity * 0.08));

    // Shift history
    peakHistory.copyWithin(1, 0);
    peakHistory[0] = energy;

    if (energy > threshold && energy > 60 && (now - lastBeatTime) > 300) {
      lastBeatTime = now;
      beatDecay = 1.0;
      const curId = audioBuffers[currentIndex]?.id;
      beatCallbacks.forEach(cb => cb({ energy, normalized: energy / 255, bpm: bpmData[curId] }));
    }

    // Decay
    beatDecay = Math.max(0, beatDecay - 0.04);
  }

  function onBeat(cb) { beatCallbacks.push(cb); }
  function offBeat(cb) { beatCallbacks = beatCallbacks.filter(c => c !== cb); }
  function getBeatDecay() { return beatDecay; }
  function setBeatSensitivity(v) { beatSensitivity = SR_Utils.clamp(v, 1, 10); }
  function resetBeatState() {
    lastBeatTime = 0;
    beatDecay = 0;
    peakHistory.fill(0);
    resetOfflineAnalysisCache();
  }

  // BUG-19 FIX: Hentikan engine loop saat tidak diperlukan agar tidak buang CPU
  function stopEngineLoop() {
    if (engineLoopId) {
      cancelAnimationFrame(engineLoopId);
      engineLoopId = null;
    }
  }

  function currentAudioId() {
    return audioBuffers[currentIndex]?.id;
  }

  // ── FAST FOURIER TRANSFORM (For Offline Render) ────────────────
  function getFFTPlan(N) {
    if (fftPlan && fftPlan.N === N) return fftPlan;

    const bits = Math.round(Math.log2(N));
    const reverse = new Uint16Array(N);
    const hann = new Float32Array(N);
    const stages = [];

    for (let i = 0; i < N; i++) {
      let rev = 0;
      for (let j = 0, x = i; j < bits; j++, x >>= 1) {
        rev = (rev << 1) | (x & 1);
      }
      reverse[i] = rev;
      hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
    }

    let k = N;
    const thetaT = Math.PI / N;
    while (k > 1) {
      const n = k;
      k >>= 1;
      const phiT = thetaT * k;
      const cos = new Float32Array(k);
      const sin = new Float32Array(k);
      for (let j = 0; j < k; j++) {
        cos[j] = Math.cos(phiT * j);
        sin[j] = -Math.sin(phiT * j);
      }
      stages.push({ n, k, cos, sin });
    }

    fftPlan = { N, reverse, hann, stages };
    return fftPlan;
  }

  function miniFFT(re, im) {
    const N = re.length;
    const plan = getFFTPlan(N);

    for (const stage of plan.stages) {
      for (let i = 0; i < N; i += stage.n) {
        for (let j = 0; j < stage.k; j++) {
          const wr = stage.cos[j];
          const wi = stage.sin[j];
          const tr = re[i + j + stage.k] * wr - im[i + j + stage.k] * wi;
          const ti = re[i + j + stage.k] * wi + im[i + j + stage.k] * wr;
          re[i + j + stage.k] = re[i + j] - tr;
          im[i + j + stage.k] = im[i + j] - ti;
          re[i + j] += tr;
          im[i + j] += ti;
        }
      }
    }

    for (let i = 0; i < N; i++) {
      const rev = plan.reverse[i];
      if (rev > i) {
        let t = re[i]; re[i] = re[rev]; re[rev] = t;
        t = im[i]; im[i] = im[rev]; im[rev] = t;
      }
    }
  }

  // Variabel-variabel ini sudah dipindahkan ke atas (baris ~27) — BUG-5 FIX

  function getOfflineFreqData(t) {
    if (t === lastOfflineTime && lastOfflineData) return lastOfflineData;
    
    const binCount = FFT_SIZE / 2; // 1024 bins like realtime analyser
    if (!offlineFreqBuffer || offlineFreqBuffer.length !== binCount) {
      offlineFreqBuffer = new Uint8Array(binCount);
    }
    const arr = offlineFreqBuffer;
    arr.fill(0);

    if (audioBuffers.length === 0) return arr;

    const playlistTime = getPlaylistLocalTime(t, loopEnabled);
    if (!playlistTime) return arr;

    const { idx, localOffset } = playlistTime;
    const buf = audioBuffers[idx].buffer;
    const sr = buf.sampleRate;
    const startSample = Math.floor(localOffset * sr);
    const N = FFT_SIZE; // FFT size 2048
    if (startSample + N > buf.length) return arr;

    const data = buf.getChannelData(0);
    const plan = getFFTPlan(N);
    if (!fftReBuffer || fftReBuffer.length !== N) {
      fftReBuffer = new Float32Array(N);
      fftImBuffer = new Float32Array(N);
    }
    const re = fftReBuffer;
    const im = fftImBuffer;
    re.fill(0);
    im.fill(0);
    
    // Apply Hanning window
    for (let i = 0; i < N; i++) {
      re[i] = data[startSample + i] * plan.hann[i];
    }

    miniFFT(re, im);

    // Compute magnitude and scale to 0-255
    for (let i = 0; i < binCount; i++) {
      const mag = Math.sqrt(re[i]*re[i] + im[i]*im[i]);
      // Normalize by N/2
      const normalizedMag = mag / (N / 2);
      const db = 20 * Math.log10(Math.max(normalizedMag, 1e-10));
      // Map [-100, -30] to [0, 255]
      let val = (db - (-100)) * (255 / ( -30 - (-100) ));
      arr[i] = Math.min(255, Math.max(0, val));
    }

    // Apply smoothing like AnalyserNode (smoothingTimeConstant = 0.8)
    if (!offlineSpectrumSmoothing || t < lastOfflineTime) {
      offlineSpectrumSmoothing = new Float32Array(binCount);
    }
    lastOfflineTime = t;

    for (let i = 0; i < binCount; i++) {
      offlineSpectrumSmoothing[i] = offlineSpectrumSmoothing[i] * 0.8 + arr[i] * 0.2;
      arr[i] = offlineSpectrumSmoothing[i];
    }

    lastOfflineData = arr;
    return arr;
  }

  // ── REALTIME & OFFLINE FREQ DATA (for canvas renderer) ───────────
  function getFreqData(t) {
    if (t !== undefined) {
      return getOfflineFreqData(t);
    }
    if (!analyser) return new Uint8Array(0);
    const arr = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(arr);
    return arr;
  }

  function getWaveData(t) {
    if (t !== undefined) {
      // Basic offline wave
      const arr = new Uint8Array(256);
      if (audioBuffers.length === 0) return arr;
      const playlistTime = getPlaylistLocalTime(t, loopEnabled);
      if (!playlistTime) return arr;
      const { idx, localOffset } = playlistTime;
      const buf = audioBuffers[idx].buffer;
      const startSample = Math.floor(localOffset * buf.sampleRate);
      if (startSample + 256 <= buf.length) {
        const data = buf.getChannelData(0);
        for(let i=0; i<256; i++) arr[i] = 128 + data[startSample + i] * 128;
      }
      return arr;
    }
    if (!analyser) return new Uint8Array(0);
    const arr = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(arr);
    return arr;
  }

  return {
    loadAudioFile, removeAudio, shuffleAudio, setVolume, setMuted,
    playFrom, pause, resume, stopAll, getCurrentTime, getTotalDuration, setPauseOffset, setLoop,
    startSpectrum, stopSpectrum, getFreqData, getWaveData, setBeatSensitivity,
    onBeat, offBeat, getBeatDecay,
    generateOfflineMix, detectBeatOffline, setMastering,
    resetBeatState, stopEngineLoop, // BUG-5 & BUG-19 FIX
    get audioBuffers() { return audioBuffers; },
    get bpmData() { return bpmData; },
    get isPlaying() { return isPlaying; },
    get currentIndex() { return currentIndex; },
    get loopEnabled() { return loopEnabled; },
    get isMuted() { return _isMuted; }
  };
})();

window.AudioEngine = AudioEngine;
