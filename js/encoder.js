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
    const { width, height, fps, duration, filename, format, hwAccel } = job;
    const totalFrames = Math.ceil(duration * fps);
    const frameDurationUs = (1 / fps) * 1e6;

    chunks = [];
    frameCount = 0;
    isEncoding = true;
    abortRequested = false;

    // OPTIMASI: Hentikan preview animation loop selama encoding
    // agar CPU tidak dibagi antara rAF preview dan encoder
    const wasPreviewPlaying = !!(window.CanvasRenderer?.playing); // BUG-L07 FIX: cek apakah preview SEDANG bermain
    if (window.CanvasRenderer?.stopPreview) {
      window.CanvasRenderer.stopPreview();
    }

    SR_Utils.appendLog(`[WebCodecs] Mulai encode: ${width}×${height} @ ${fps}fps, ${totalFrames} frame (HW: ${hwAccel || 'auto'})`, 'info');

    const codecStr = format === 'webm' ? 'vp09.00.10.08' : 'avc1.640034';

    // Generate Audio Mix Offline
    let offlineAudioBuffer = null;
    let audioEncoder = null;
    if (window.AudioEngine && AudioEngine.audioBuffers.length > 0) {
      try {
        offlineAudioBuffer = await AudioEngine.generateOfflineMix(duration, job.trimStart || 0);
      } catch(e) {
        SR_Utils.appendLog('[Audio] Gagal merender offline mix, render akan dilanjutkan tanpa audio.', 'warn');
      }
    }

    return new Promise(async (resolve, reject) => {
      try {
        let target;
        let fileStream = null;
        if (job.fileHandle) {
          fileStream = await job.fileHandle.createWritable();
          target = new Mp4Muxer.FileSystemWritableFileStreamTarget(fileStream);
          SR_Utils.appendLog(`[WebCodecs] Mode Streaming Disk Aktif. Memori aman!`, 'success');
        } else {
          target = new Mp4Muxer.ArrayBufferTarget();
          SR_Utils.appendLog(`[WebCodecs] Mode Memori Aktif (Beresiko crash untuk video panjang)`, 'warn');
        }

        // BUG-C02 FIX: Hapus 'let' agar tidak shadow variabel outer muxer
        // BUG-WEBM FIX: Tentukan codec muxer berdasarkan format output
        const videoCodecForMuxer = format === 'webm' ? 'vp9' : 'avc';
        muxer = new Mp4Muxer.Muxer({
          target: target,
          video: {
            codec: videoCodecForMuxer,
            width: width,
            height: height
          },
          audio: offlineAudioBuffer ? {
            codec: 'aac',
            sampleRate: offlineAudioBuffer.sampleRate,
            numberOfChannels: offlineAudioBuffer.numberOfChannels
          } : undefined,
          fastStart: job.fileHandle ? false : 'in-memory',
        });

        if (offlineAudioBuffer) {
          audioEncoder = new AudioEncoder({
            output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
            error: err => reject(err)
          });
          audioEncoder.configure({
            codec: 'mp4a.40.2',
            sampleRate: offlineAudioBuffer.sampleRate,
            numberOfChannels: offlineAudioBuffer.numberOfChannels,
            bitrate: 128000
          });
        }

        encoder = new VideoEncoder({
          output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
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
          hardwareAcceleration: hwAccel || 'prefer-hardware'
        });

        SR_Utils.appendLog(`[WebCodecs] Codec: ${codecStr} | Bitrate: ${(bitrate/1e6).toFixed(1)} Mbps`, 'info');

        const startRealTime = performance.now();
        // Ambil canvas SEKALI di luar loop (bukan tiap frame)
        const canvas = window.CanvasRenderer?.canvas;
        if (!canvas) throw new Error('Canvas tidak tersedia untuk render');

        if (window.AudioEngine?.resetBeatState) window.AudioEngine.resetBeatState();
        if (window.CanvasRenderer?.resetEffectsState) window.CanvasRenderer.resetEffectsState();
        if (window.CanvasRenderer?.resetPRNG) window.CanvasRenderer.resetPRNG();

        let lastYieldTime = performance.now();

        // Render each frame
        for (let i = 0; i < totalFrames; i++) {
          if (abortRequested) {
            SR_Utils.appendLog('[Encoder] Encode dibatalkan', 'warn');
            break;
          }

          const t = (job.trimStart || 0) + (i / fps);
          const timestampUs = Math.round(i * frameDurationUs);

          // Draw frame to canvas
          if (window.CanvasRenderer) {
            if (window._previewVideo && window._previewVideo.readyState >= 2) {
              window._previewVideo.currentTime = t;
              await waitForVideoSeek(window._previewVideo);
            }
            if (window.SubtitleEngine) {
              window.SubtitleEngine.updateCurrentSubtitle(t);
            }
            CanvasRenderer.drawFrame(t);
          }

          // Create VideoFrame from canvas
          const frame = new VideoFrame(canvas, { timestamp: timestampUs, duration: Math.round(frameDurationUs) });

          const isKey = (i % (fps * 2) === 0);
          encoder.encode(frame, { keyFrame: isKey });
          frame.close(); // PENTING: tutup frame segera agar memori dibebaskan
          frameCount++;

          while (encoder.encodeQueueSize >= 60) {
            await yieldToMain();
            lastYieldTime = performance.now();
          }

          // TURBO RENDER: Beri waktu UI untuk bernapas hanya jika lebih dari 200ms terlewati (5fps limit untuk UI saat render)
          if (performance.now() - lastYieldTime > 200) {
            await yieldToMain();
            lastYieldTime = performance.now();
          }

          // OPTIMASI GC: Hapus pause sinkronisasi antrian bersih.
          // Cukup batasi maksimal antrian 60 di atas.
          if (i > 0 && i % 300 === 0) {
            SR_Utils.appendLog(`[Frame] ${i}/${totalFrames} checkpoint dilewati`, 'frame');
          }

          // OPTIMASI PROGRESS: panggil UI update hanya setiap 30 frame (bukan tiap frame)
          // Mengurangi DOM manipulation overhead secara drastis
          if (i % 30 === 0) {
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
          }
          // YIELD DIHAPUS
        }

        // Kirim progress final
        {
          const elapsed = (performance.now() - startRealTime) / 1000;
          const renderFps = totalFrames / elapsed;
          onProgress?.({
            frame: totalFrames,
            totalFrames,
            percent: 100,
            renderFps: renderFps.toFixed(1),
            eta: SR_Utils.formatTime(0),
            time: totalFrames / fps,
          });
        }

        // Encode Audio
        if (audioEncoder && offlineAudioBuffer) {
          SR_Utils.appendLog(`[WebCodecs] Meng-encode Audio Data...`, 'info');
          const sampleRate = offlineAudioBuffer.sampleRate;
          const numChannels = offlineAudioBuffer.numberOfChannels;
          const totalSamples = offlineAudioBuffer.length;
          const chunkSize = sampleRate; // 1 second chunks

          for (let offset = 0; offset < totalSamples; offset += chunkSize) {
            if (abortRequested) break;
            const frames = Math.min(chunkSize, totalSamples - offset);
            
            // BUG-008 FIX: Format f32-planar menyimpan tiap channel dalam blok terpisah
            // Ukuran buffer harus frames * numChannels, dengan layout: [ch0_s0..s_n, ch1_s0..s_n]
            const planarData = new Float32Array(frames * numChannels);
            for (let c = 0; c < numChannels; c++) {
              const channelData = offlineAudioBuffer.getChannelData(c).subarray(offset, offset + frames);
              // Tempatkan channel c pada offset c * frames dalam buffer planar
              planarData.set(channelData, c * frames);
            }

            const audioData = new AudioData({
              format: 'f32-planar',
              sampleRate: sampleRate,
              numberOfFrames: frames,
              numberOfChannels: numChannels,
              timestamp: Math.round((offset / sampleRate) * 1e6),
              data: planarData
            });

            audioEncoder.encode(audioData);
            audioData.close();

            while (audioEncoder.encodeQueueSize >= 30) {
              await yieldToMain();
            }
          }
          await audioEncoder.flush();
        }

        await encoder.flush();
        // BUG-010 FIX: Hanya finalize jika tidak di-abort
        if (!abortRequested) {
          muxer.finalize();
          SR_Utils.appendLog(`[WebCodecs] Flush selesai. Menyusun file output...`, 'success');
          
          if (fileStream) {
            await fileStream.close();
            isEncoding = false;
            if (wasPreviewPlaying && window.CanvasRenderer?.startPreview) {
              window.CanvasRenderer.startPreview();
            }
            resolve(null); // No blob needed, file is saved directly
          } else {
            // BUG-C03 FIX: Gunakan mimeType yang sesuai format output
            // BUG-BUFFER FIX: 'buffer' tidak terdefinisi — harus muxer.target.buffer
            const outputMimeType = format === 'webm' ? 'video/webm' : 'video/mp4';
            const blob = new Blob([muxer.target.buffer], { type: outputMimeType });

            isEncoding = false;
            if (wasPreviewPlaying && window.CanvasRenderer?.startPreview) {
              window.CanvasRenderer.startPreview();
            }
            resolve(blob);
          }
        } else {
          isEncoding = false;
          // Restart preview loop setelah render dibatalkan
          if (wasPreviewPlaying && window.CanvasRenderer?.startPreview) {
            window.CanvasRenderer.startPreview();
          }
          SR_Utils.appendLog('[Encoder] Render dibatalkan, file tidak disimpan.', 'warn');
          reject(new Error('Render dibatalkan'));
        }

      } catch(err) {
        isEncoding = false;
        // BUG-4 FIX: Restart preview jika sebelumnya berjalan
        if (wasPreviewPlaying && window.CanvasRenderer?.startPreview) {
          window.CanvasRenderer.startPreview();
        }
        SR_Utils.appendLog(`[Encoder] Fatal: ${err.message}`, 'error');
        reject(err);
      } finally {
        // PENTING: Tutup resource native untuk menghindari memory leak
        try { if (encoder && encoder.state !== 'closed') encoder.close(); } catch (e) {}
        try { if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close(); } catch (e) {}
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

        // BUG-F FIX: Sebelumnya membuat AudioContext baru tanpa menghubungkan audio apapun
        // (ada TODO yang belum selesai), mengakibatkan audio track kosong/silent ditambahkan ke stream.
        // MediaRecorder fallback = video only. Untuk audio, gunakan WebCodecs (Chrome/Edge 94+).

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
          // BUG-9 FIX: Restart canvas preview setelah MediaRecorder selesai
          if (window.CanvasRenderer?.startPreview) {
            window.CanvasRenderer.startPreview();
          }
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
  // Removed custom muxChunksToFile, using mp4-muxer instead.

  // ── HELPERS ───────────────────────────────────────────────────
  // BUG-10 FIX: Gunakan counter unik agar setiap promise yield tidak saling overwrite handler.
  // Sebelumnya satu channel dipakai bersama tanpa sinkronisasi — risk race condition.
  // BUG-FIX: Menggunakan setTimeout untuk memastikan event loop browser
  // (termasuk I/O WebCodecs dan UI render) benar-benar mendapat giliran,
  // mencegah deadlock pada encodeQueueSize yang selalu penuh.
  function yieldToMain() {
    return new Promise(resolve => setTimeout(resolve, 1));
  }

  // BUG-004 FIX: Gunakan flag `resolved` agar Promise tidak di-resolve dua kali
  // (seeked event + setTimeout timeout bisa keduanya terpicu hampir bersamaan)
  function waitForVideoSeek(video) {
    return new Promise(resolve => {
      let resolved = false;
      const handler = () => {
        if (resolved) return;
        resolved = true;
        video.removeEventListener('seeked', handler);
        resolve();
      };
      video.addEventListener('seeked', handler);
      setTimeout(() => {
        if (!resolved) {
          resolved = true;
          video.removeEventListener('seeked', handler);
          resolve();
        }
      }, 200); // timeout fallback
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
