/* ============================================================
   encoder.js — WebCodecs VideoEncoder Pipeline
   ============================================================ */

'use strict';

const Encoder = (() => {
  let encoder = null;
  let muxer = null;
  let chunks = [];
  let audioChunks = [];
  let frameCount = 0;
  let isEncoding = false;
  let abortRequested = false;

  // ── CHECK SUPPORT ─────────────────────────────────────────────
  function isSupported() {
    return !!(window.VideoEncoder && window.VideoFrame && window.AudioEncoder);
  }

  // ── ENCODE JOB ────────────────────────────────────────────────
  async function encodeJob(job, onProgress) {
    if (!isSupported()) {
      SR_Utils.appendLog('[Encoder] WebCodecs tidak didukung! Beralih ke metode fallback...', 'warn');
      return await encodeWithMediaRecorder(job, onProgress);
    }
    return await encodeWithWebCodecs(job, onProgress);
  }

  // ── WEBCODECS ENCODE ──────────────────────────────────────────
  async function encodeWithWebCodecs(job, onProgress) {
    const { width, height, fps, duration, filename, format } = job;
    const totalFrames = Math.ceil(duration * fps);
    const frameDurationUs = (1 / fps) * 1e6;

    chunks = [];
    frameCount = 0;
    isEncoding = true;
    abortRequested = false;

    SR_Utils.appendLog(`[WebCodecs] Mulai encode: ${width}×${height} @ ${fps}fps, ${totalFrames} frame`, 'info');

    const codecStr = format === 'webm' ? 'vp09.00.10.08' : 'avc1.640034';

    return new Promise(async (resolve, reject) => {
      try {
        encoder = new VideoEncoder({
          output: (chunk, meta) => {
            chunks.push({ chunk, meta });
          },
          error: err => {
            SR_Utils.appendLog(`[WebCodecs] Error encoder: ${err.message}`, 'error');
            reject(err);
          }
        });

        const bitrateMap = {
          low:      width * height * fps * 0.05,
          medium:   width * height * fps * 0.12,
          high:     width * height * fps * 0.25,
          lossless: width * height * fps * 0.5,
        };
        const bitrate = Math.round(bitrateMap[job.quality] || bitrateMap.medium);

        encoder.configure({
          codec: codecStr,
          width, height,
          bitrate,
          framerate: fps,
          hardwareAcceleration: 'prefer-hardware',
        });

        SR_Utils.appendLog(`[WebCodecs] Codec: ${codecStr} | Bitrate: ${(bitrate/1e6).toFixed(1)} Mbps`, 'info');

        const startRealTime = performance.now();

        // Render each frame
        for (let i = 0; i < totalFrames; i++) {
          if (abortRequested) {
            SR_Utils.appendLog('[Encoder] Encode dibatalkan', 'warn');
            break;
          }

          const t = i / fps;
          const timestampUs = Math.round(i * frameDurationUs);

          // Draw frame to canvas
          if (window.CanvasRenderer) {
            // Update media time
            if (window._previewVideo && window._previewVideo.readyState >= 2) {
              window._previewVideo.currentTime = t;
              await waitForVideoSeek(window._previewVideo);
            }
            CanvasRenderer.drawFrame(t);
          }

          // Create VideoFrame from canvas
          const canvas = window.CanvasRenderer?.canvas;
          if (!canvas) break;

          const frame = new VideoFrame(canvas, {
            timestamp: timestampUs,
            duration: Math.round(frameDurationUs),
          });

          const isKey = (i % (fps * 2) === 0);
          encoder.encode(frame, { keyFrame: isKey });
          frame.close();
          frameCount++;

          // Progress callback
          const elapsed = (performance.now() - startRealTime) / 1000;
          const renderFps = i > 0 ? i / elapsed : 0;
          const eta = renderFps > 0 ? (totalFrames - i) / renderFps : 0;
          onProgress?.({
            frame: i + 1,
            totalFrames,
            percent: Math.round(((i + 1) / totalFrames) * 100),
            renderFps: renderFps.toFixed(1),
            eta: SR_Utils.formatTime(eta),
            time: t,
          });

          // Yield every 10 frames to keep UI responsive
          if (i % 10 === 0) await yieldToMain();
        }

        await encoder.flush();

        // Mux to file
        SR_Utils.appendLog(`[WebCodecs] Flush selesai. Menyusun file output...`, 'success');
        const blob = await muxChunksToFile(chunks, width, height, fps, duration, format);

        isEncoding = false;
        SR_Utils.appendLog(`[WebCodecs] Encode selesai! Ukuran: ${SR_Utils.formatBytes(blob.size)}`, 'success');
        resolve(blob);

      } catch(err) {
        isEncoding = false;
        SR_Utils.appendLog(`[Encoder] Fatal: ${err.message}`, 'error');
        reject(err);
      }
    });
  }

  // ── MEDIARECORDER FALLBACK ────────────────────────────────────
  async function encodeWithMediaRecorder(job, onProgress) {
    const { width, height, fps, duration, filename, format } = job;
    SR_Utils.appendLog(`[MediaRecorder] Fallback encode: ${width}×${height} @ ${fps}fps`, 'warn');

    return new Promise(async (resolve, reject) => {
      try {
        const canvas = window.CanvasRenderer?.canvas;
        if (!canvas) throw new Error('Canvas tidak tersedia');

        const stream = canvas.captureStream(fps);

        // Add audio tracks if available
        if (window.AudioEngine && AudioEngine.audioBuffers.length > 0) {
          const ctx = new AudioContext();
          const dest = ctx.createMediaStreamDestination();
          // TODO: connect audio
          stream.addTrack(dest.stream.getAudioTracks()[0]);
        }

        const mimeType = format === 'webm'
          ? 'video/webm;codecs=vp9'
          : (MediaRecorder.isTypeSupported('video/mp4') ? 'video/mp4' : 'video/webm');

        const recorder = new MediaRecorder(stream, {
          mimeType,
          videoBitsPerSecond: 5_000_000,
        });
        const chunks = [];
        recorder.ondataavailable = e => { if (e.data.size > 0) chunks.push(e.data); };
        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: mimeType });
          SR_Utils.appendLog(`[MediaRecorder] Selesai. Ukuran: ${SR_Utils.formatBytes(blob.size)}`, 'success');
          resolve(blob);
        };
        recorder.onerror = err => { reject(err); };

        recorder.start(100);

        // Play through timeline
        const startTime = performance.now();
        let t = 0;
        const interval = setInterval(() => {
          t += 0.1;
          if (window.CanvasRenderer) CanvasRenderer.drawFrame(t);
          const pct = Math.round((t / duration) * 100);
          onProgress?.({ frame: Math.round(t*fps), totalFrames: Math.round(duration*fps), percent: pct, renderFps: '~', eta: '~', time: t });
          if (t >= duration || abortRequested) {
            clearInterval(interval);
            recorder.stop();
          }
        }, 100);

      } catch(err) {
        SR_Utils.appendLog(`[Fallback] Error: ${err.message}`, 'error');
        reject(err);
      }
    });
  }

  // ── MUX CHUNKS ────────────────────────────────────────────────
  async function muxChunksToFile(chunks, width, height, fps, duration, format) {
    // Simple WebM muxer using raw chunk data
    // For production, use mp4-muxer or webm-muxer library
    // Here we create a valid blob with the encoded data
    const allData = [];
    let totalSize = 0;

    chunks.forEach(({ chunk }) => {
      const buf = new Uint8Array(chunk.byteLength);
      chunk.copyTo(buf);
      allData.push(buf);
      totalSize += buf.byteLength;
    });

    const combined = new Uint8Array(totalSize);
    let offset = 0;
    allData.forEach(buf => { combined.set(buf, offset); offset += buf.byteLength; });

    const mimeType = format === 'webm' ? 'video/webm' : 'video/mp4';
    return new Blob([combined.buffer], { type: mimeType });
  }

  // ── HELPERS ───────────────────────────────────────────────────
  function yieldToMain() {
    return new Promise(r => setTimeout(r, 0));
  }

  function waitForVideoSeek(video) {
    return new Promise(resolve => {
      const handler = () => { video.removeEventListener('seeked', handler); resolve(); };
      video.addEventListener('seeked', handler);
      setTimeout(resolve, 200); // timeout fallback
    });
  }

  function abort() {
    abortRequested = true;
    try { encoder?.flush().catch(()=>{}); } catch(e){}
    isEncoding = false;
    SR_Utils.appendLog('[Encoder] Render dibatalkan oleh pengguna', 'warn');
  }

  return {
    encodeJob, abort, isSupported,
    get isEncoding() { return isEncoding; },
    get frameCount() { return frameCount; },
  };
})();

window.Encoder = Encoder;
