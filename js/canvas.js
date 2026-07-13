/* ============================================================
   canvas.js — Canvas Compositor + Beat Effects + Preview
   ============================================================ */

'use strict';

const CanvasRenderer = (() => {
  let canvas = null;
  let ctx = null;
  let spectrumCanvas = null;

  // State
  let mediaSrc = null;     // { type:'video'|'image', el: HTMLElement }
  let overlays = [];       // overlay items
  let textItems = [];
  let logoItem = null;
  let subtitles = [];
  let currentSubtitle = null;

  // Beat/FX state
  let beatBgEnabled = false;
  let beatBgEffect = 'zoom';
  let beatScale = 1.0;
  let beatFlash = 0;
  let beatShakeX = 0;
  let beatShakeY = 0;
  let beatColorShift = 0;
  let beatBlurVal = 0;
  let beatVignette = 0;
  let beatInvert = 0;
  let beatChromatic = 0;
  let beatOldFilm = 0;
  let beatGrayscale = 0;
  let beatGlowBurst = 0;

  let logoEnabled = false;
  let logoBeatReactive = true;
  let logoBeatEffect = 'scale';
  let logoScale = 1.0;
  let logoGlow = 0;
  let logoRotation = 0;

  // Filter / adjustments
  let filterName = 'none';
  let brightness = 100;
  let contrast = 100;
  let saturation = 100;

  // Spectrum overlay
  let spectrumEnabled = false;
  let spectrumStyle = 'bars';
  let spectrumColor = '#7C3AED';
  let spectrumPosition = 'bottom';
  let spectrumHeight = 0.35;   // fraction of canvas height
  let spectrumOpacity = 0.80;  // 0-1
  let spectrumGlow = true;

  // Spectrum Custom Bounds & Interaction
  let spectrumRect = { x: 0, y: 0.65, w: 1, h: 0.35 };
  let isDraggingSpectrum = false;
  let isResizingSpectrum = false;
  let resizeHandle = null;
  let dragStartX = 0;
  let dragStartY = 0;
  let initialRect = null;
  let hoverState = null;

  // Particle system
  let particlesEnabled = false;
  let particleSystem = [];
  let particleConfig = { type: 'star', count: 50, color: '#7C3AED', beatSync: true };

  // Demo beat interval (fires when no audio)
  let beatDemoInterval = null;

  // Playback
  let currentTime = 0;
  let duration = 0;
  let playing = false;
  let animId = null;
  let lastFrameTime = 0;

  let outputWidth = 1280;
  let outputHeight = 720;

  // ── INIT ──────────────────────────────────────────────────────
  function init(canvasEl) {
    canvas = canvasEl;
    ctx = canvas.getContext('2d');
    setSize(1280, 720);
    setupInteractions();
  }

  function getCanvasPos(e) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    };
  }

  function getSpectrumPixelRect() {
    const W = canvas.width;
    const H = canvas.height;
    if (spectrumPosition === 'custom') {
      return { x: spectrumRect.x * W, y: spectrumRect.y * H, w: spectrumRect.w * W, h: spectrumRect.h * H };
    } else {
      const maxSpecH = H * spectrumHeight;
      if (spectrumPosition === 'bottom') return { x: 0, y: H - maxSpecH, w: W, h: maxSpecH };
      if (spectrumPosition === 'top') return { x: 0, y: 0, w: W, h: maxSpecH };
      if (spectrumPosition === 'center') return { x: 0, y: H/2 - maxSpecH/2, w: W, h: maxSpecH };
      if (spectrumPosition === 'full') return { x: 0, y: 0, w: W, h: H };
    }
    return {x:0, y:0, w:0, h:0};
  }

  function hitTest(x, y) {
    if (!spectrumEnabled || window.Encoder?.isEncoding) return null;
    const rect = getSpectrumPixelRect();
    const handleSize = 20; 
    
    const isLeft = Math.abs(x - rect.x) < handleSize;
    const isRight = Math.abs(x - (rect.x + rect.w)) < handleSize;
    const isTop = Math.abs(y - rect.y) < handleSize;
    const isBottom = Math.abs(y - (rect.y + rect.h)) < handleSize;
    
    if (isLeft && isTop) return 'nw';
    if (isRight && isTop) return 'ne';
    if (isLeft && isBottom) return 'sw';
    if (isRight && isBottom) return 'se';
    if (isLeft) return 'w';
    if (isRight) return 'e';
    if (isTop) return 'n';
    if (isBottom) return 's';
    
    if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) {
      return 'move';
    }
    return null;
  }

  function onPointerDown(e) {
    const pos = getCanvasPos(e);
    const hit = hitTest(pos.x, pos.y);
    if (hit) {
      if (spectrumPosition !== 'custom') {
        const pxRect = getSpectrumPixelRect();
        spectrumRect = {
          x: pxRect.x / canvas.width,
          y: pxRect.y / canvas.height,
          w: pxRect.w / canvas.width,
          h: pxRect.h / canvas.height
        };
        spectrumPosition = 'custom';
        
        // Let app know if possible
        if (window.app && window.app.setCustomSpectrumUI) window.app.setCustomSpectrumUI();
      }
      
      dragStartX = pos.x;
      dragStartY = pos.y;
      initialRect = { ...spectrumRect };
      
      if (hit === 'move') {
        isDraggingSpectrum = true;
      } else {
        isResizingSpectrum = true;
        resizeHandle = hit;
      }
      e.preventDefault();
    }
  }

  function onPointerMove(e) {
    const pos = getCanvasPos(e);
    
    if (!isDraggingSpectrum && !isResizingSpectrum) {
      hoverState = hitTest(pos.x, pos.y);
      if (hoverState === 'move') canvas.style.cursor = 'move';
      else if (hoverState === 'nw' || hoverState === 'se') canvas.style.cursor = 'nwse-resize';
      else if (hoverState === 'ne' || hoverState === 'sw') canvas.style.cursor = 'nesw-resize';
      else if (hoverState === 'n' || hoverState === 's') canvas.style.cursor = 'ns-resize';
      else if (hoverState === 'e' || hoverState === 'w') canvas.style.cursor = 'ew-resize';
      else canvas.style.cursor = 'default';
      return;
    }
    
    const dx = (pos.x - dragStartX) / canvas.width;
    const dy = (pos.y - dragStartY) / canvas.height;
    
    if (isDraggingSpectrum) {
      spectrumRect.x = initialRect.x + dx;
      spectrumRect.y = initialRect.y + dy;
    } else if (isResizingSpectrum) {
      if (resizeHandle.includes('e')) spectrumRect.w = initialRect.w + dx;
      if (resizeHandle.includes('w')) {
        spectrumRect.x = initialRect.x + dx;
        spectrumRect.w = initialRect.w - dx;
      }
      if (resizeHandle.includes('s')) spectrumRect.h = initialRect.h + dy;
      if (resizeHandle.includes('n')) {
        spectrumRect.y = initialRect.y + dy;
        spectrumRect.h = initialRect.h - dy;
      }
      
      if (spectrumRect.w < 0.05) { spectrumRect.x -= (0.05 - spectrumRect.w); spectrumRect.w = 0.05; }
      if (spectrumRect.h < 0.05) { spectrumRect.y -= (0.05 - spectrumRect.h); spectrumRect.h = 0.05; }
    }
    e.preventDefault();
  }

  function onPointerUp(e) {
    isDraggingSpectrum = false;
    isResizingSpectrum = false;
  }

  function setupInteractions() {
    canvas.addEventListener('mousedown', onPointerDown);
    window.addEventListener('mousemove', onPointerMove);
    window.addEventListener('mouseup', onPointerUp);
    canvas.addEventListener('touchstart', e => { if (e.touches.length > 0) onPointerDown(e.touches[0]); }, {passive: false});
    window.addEventListener('touchmove', e => { if (e.touches.length > 0) onPointerMove(e.touches[0]); }, {passive: false});
    window.addEventListener('touchend', onPointerUp);
  }

  function setSize(w, h) {
    outputWidth = w;
    outputHeight = h;
    canvas.width = w;
    canvas.height = h;
    // Maintain aspect ratio in CSS
    const maxW = canvas.parentElement?.clientWidth || w;
    const maxH = canvas.parentElement?.clientHeight - 60 || h;
    const scale = Math.min(maxW / w, maxH / h, 1);
    canvas.style.width = (w * scale) + 'px';
    canvas.style.height = (h * scale) + 'px';
  }

  // ── MEDIA ─────────────────────────────────────────────────────
  function setMediaSource(type, element) {
    mediaSrc = { type, el: element };
    if (type === 'video') {
      duration = element.duration || 0;
      element.addEventListener('durationchange', () => { duration = element.duration; });
      element.addEventListener('timeupdate', () => { currentTime = element.currentTime; });
    }
  }

  // ── BEAT HOOKS ────────────────────────────────────────────────
  function onBeatHit(beatData) {
    const strength = beatData.normalized || 0.8;

    if (beatBgEnabled) {
      switch (beatBgEffect) {
        case 'zoom':     beatScale = 1 + strength * 0.06; break;
        case 'shake':    beatShakeX = (Math.random()-0.5)*16*strength; beatShakeY = (Math.random()-0.5)*10*strength; break;
        case 'flash':    beatFlash = strength; break;
        case 'color':    beatColorShift = strength; break;
        case 'blur':     beatBlurVal = strength * 6; break;
        case 'vignette': beatVignette = strength; break;
        case 'invert':   beatInvert = strength; break;
        case 'chromatic': beatChromatic = strength; break;
        case 'old-film': beatOldFilm = strength; break;
        case 'grayscale': beatGrayscale = strength; break;
        case 'glow-burst': beatGlowBurst = strength; break;
      }
    }

    if (logoEnabled && logoBeatReactive && logoItem) {
      switch (logoBeatEffect) {
        case 'scale':  logoScale = 1 + strength * 0.35; break;
        case 'glow':   logoGlow = strength * 20; break;
        case 'rotate': logoRotation += strength * 15; break;
        case 'shake':  logoItem._shakeX = (Math.random()-0.5)*16*strength; break;
      }
    }

    // Burst particles on beat
    if (particlesEnabled && particleConfig.beatSync) {
      burstParticles(Math.round(8 + strength * 15));
    }
  }

  // ── MAIN RENDER LOOP ──────────────────────────────────────────
  function startPreview() {
    playing = true;
    lastFrameTime = performance.now();
    function frame(now) {
      if (!playing) return;
      lastFrameTime = now;
      drawFrame(currentTime);

      // Decay beat effects
      beatScale     = SR_Utils.lerp(beatScale, 1.0, 0.12);
      beatFlash     = Math.max(0, beatFlash - 0.06);
      beatShakeX    = SR_Utils.lerp(beatShakeX, 0, 0.25);
      beatShakeY    = SR_Utils.lerp(beatShakeY, 0, 0.25);
      beatColorShift= Math.max(0, beatColorShift - 0.04);
      beatBlurVal   = Math.max(0, beatBlurVal - 0.3);
      beatVignette  = Math.max(0, beatVignette - 0.04);
      logoScale     = SR_Utils.lerp(logoScale, 1.0, 0.14);
      logoGlow      = Math.max(0, logoGlow - 1.5);

      // Update particles
      updateParticles();

      animId = requestAnimationFrame(frame);
    }
    animId = requestAnimationFrame(frame);
  }

  function stopPreview() {
    playing = false;
    cancelAnimationFrame(animId);
  }

  // ── DRAW SINGLE FRAME ─────────────────────────────────────────
  function drawFrame(t = 0) {
    const isEncoding = window.Encoder?.isEncoding;
    if (isEncoding) {
      if (window.AudioEngine && window.AudioEngine.detectBeatOffline) {
        const data = window.AudioEngine.getFreqData(t);
        window.AudioEngine.detectBeatOffline(data, t * 1000);
      }
      // Simulate 60fps updates for decay and particles during offline render
      // Assuming render fps is usually 30, we run it twice to match preview speed
      for (let k = 0; k < 2; k++) {
        beatScale     = SR_Utils.lerp(beatScale, 1.0, 0.12);
        beatFlash     = Math.max(0, beatFlash - 0.06);
        beatShakeX    = SR_Utils.lerp(beatShakeX, 0, 0.25);
        beatShakeY    = SR_Utils.lerp(beatShakeY, 0, 0.25);
        beatColorShift= Math.max(0, beatColorShift - 0.04);
        beatBlurVal   = Math.max(0, beatBlurVal - 0.3);
        beatVignette  = Math.max(0, beatVignette - 0.04);
        beatInvert    = Math.max(0, beatInvert - 0.08);
        beatChromatic = Math.max(0, beatChromatic - 0.1);
        beatOldFilm   = Math.max(0, beatOldFilm - 0.05);
        beatGrayscale = Math.max(0, beatGrayscale - 0.1);
        beatGlowBurst = Math.max(0, beatGlowBurst - 0.15);
        logoScale     = SR_Utils.lerp(logoScale, 1.0, 0.14);
        logoGlow      = Math.max(0, logoGlow - 1.5);
        updateParticles();
      }
    }

    const W = canvas.width;
    const H = canvas.height;
    ctx.save();

    // Beat: shake transform
    ctx.translate(beatShakeX, beatShakeY);

    // CSS filter for brightness/contrast/saturation + blur + invert + old-film + grayscale + glow-burst
    if (brightness !== 100 || contrast !== 100 || saturation !== 100 || beatBlurVal > 0.1 || beatInvert > 0.01 || beatOldFilm > 0.01 || beatGrayscale > 0.01 || beatGlowBurst > 0.01) {
      let filterStr = '';
      
      let b = brightness, c = contrast, s = saturation;
      if (beatGlowBurst > 0.01) b += beatGlowBurst * 100;
      if (beatOldFilm > 0.01) {
        filterStr += `sepia(${Math.round(beatOldFilm * 80)}%) `;
        s = Math.max(0, s - beatOldFilm * 50);
      }
      if (beatGrayscale > 0.01) {
        filterStr += `grayscale(${Math.round(beatGrayscale * 100)}%) `;
      }
      
      if (b !== 100 || c !== 100 || s !== 100) {
        filterStr += `brightness(${b}%) contrast(${c}%) saturate(${s}%) `;
      }
      if (beatBlurVal > 0.1) {
        filterStr += `blur(${beatBlurVal.toFixed(1)}px) `;
      }
      if (beatInvert > 0.01) {
        filterStr += `invert(${Math.round(beatInvert * 100)}%) `;
      }
      ctx.filter = filterStr.trim();
    } else {
      ctx.filter = 'none';
    }

    // Beat: zoom
    if (beatScale !== 1.0) {
      ctx.translate(W/2, H/2);
      ctx.scale(beatScale, beatScale);
      ctx.translate(-W/2, -H/2);
    }

    // ── Draw background / video / image ──
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);

    if (mediaSrc) {
      if (beatChromatic > 0.05) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.filter = 'sepia(1) hue-rotate(-50deg) saturate(3)';
        ctx.translate(-beatChromatic * 15, 0);
        drawMedia(W, H);
        ctx.filter = 'sepia(1) hue-rotate(50deg) saturate(3)';
        ctx.translate(beatChromatic * 30, 0);
        drawMedia(W, H);
        ctx.restore();
        ctx.globalAlpha = 1.0 - beatChromatic * 0.6;
        drawMedia(W, H);
        ctx.globalAlpha = 1.0;
      } else {
        drawMedia(W, H);
      }
      
      // Old Film scratches
      if (beatOldFilm > 0.05) {
        if (Math.random() < beatOldFilm) {
          ctx.fillStyle = `rgba(0,0,0,${beatOldFilm * 0.5})`;
          ctx.fillRect(Math.random() * W, 0, 1 + Math.random() * 3, H);
        }
      }
    } else {
      drawEmptyBg(W, H);
    }

    // Apply filter overlays
    applyFilterOverlay(W, H);

    // Beat: color shift flash
    if (beatColorShift > 0) {
      const hue = (currentTime * 30) % 360;
      ctx.fillStyle = `hsla(${hue}, 80%, 60%, ${beatColorShift * 0.18})`;
      ctx.fillRect(0, 0, W, H);
    }

    // Beat: vignette
    if (beatVignette > 0) {
      const vg = ctx.createRadialGradient(W/2,H/2,H*0.25,W/2,H/2,H*0.85);
      vg.addColorStop(0, 'transparent');
      vg.addColorStop(1, `rgba(80,0,180,${beatVignette * 0.6})`);
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, W, H);
    }

    // Beat: white flash
    if (beatFlash > 0) {
      ctx.fillStyle = `rgba(255,255,255,${beatFlash * 0.35})`;
      ctx.fillRect(0, 0, W, H);
    }

    ctx.filter = 'none';
    ctx.restore();

    // ── Draw overlays (no beat transform) ──
    overlays.forEach(ov => drawOverlayItem(ov, t, W, H));

    // ── Spectrum visualizer ──
    if (spectrumEnabled) {
      drawSpectrum(W, H, t);
    }

    // ── Text items ──
    textItems.forEach(item => drawTextItem(item, t, W, H));

    // ── Subtitle ──
    if (currentSubtitle) {
      drawSubtitle(currentSubtitle, W, H);
    }

    // ── Logo / Watermark ──
    if (logoEnabled && logoItem) {
      drawLogo(W, H);
    }

    // ── Particles (drawn last, on top) ──
    if (particlesEnabled) {
      drawParticles(W, H);
    }
  }

  function drawMedia(W, H) {
    const el = mediaSrc.el;
    try {
      const ew = el.videoWidth || el.naturalWidth || W;
      const eh = el.videoHeight || el.naturalHeight || H;
      const scale = Math.max(W / ew, H / eh);
      const sw = ew * scale;
      const sh = eh * scale;
      const sx = (W - sw) / 2;
      const sy = (H - sh) / 2;
      ctx.drawImage(el, sx, sy, sw, sh);
    } catch(e) {}
  }

  function drawEmptyBg(W, H) {
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#0d0d1a');
    grad.addColorStop(0.5, '#1a0a2e');
    grad.addColorStop(1, '#0a0f1a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Grid pattern
    ctx.strokeStyle = 'rgba(124,58,237,0.07)';
    ctx.lineWidth = 1;
    const step = 40;
    for (let x = 0; x < W; x += step) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 0; y < H; y += step) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    // Center logo hint
    ctx.fillStyle = 'rgba(124,58,237,0.3)';
    ctx.font = `bold ${Math.floor(W*0.025)}px Inter`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Import video atau gambar untuk memulai', W/2, H/2);
  }

  function applyFilterOverlay(W, H) {
    if (filterName === 'none') return;
    const filters = {
      grayscale: () => {
        const id = ctx.getImageData(0, 0, W, H);
        const d = id.data;
        for (let i = 0; i < d.length; i += 4) {
          const g = d[i]*0.299 + d[i+1]*0.587 + d[i+2]*0.114;
          d[i] = d[i+1] = d[i+2] = g;
        }
        ctx.putImageData(id, 0, 0);
      },
      sepia: () => {
        const id = ctx.getImageData(0, 0, W, H);
        const d = id.data;
        for (let i = 0; i < d.length; i += 4) {
          const r=d[i],g=d[i+1],b=d[i+2];
          d[i]   = Math.min(255, r*0.393+g*0.769+b*0.189);
          d[i+1] = Math.min(255, r*0.349+g*0.686+b*0.168);
          d[i+2] = Math.min(255, r*0.272+g*0.534+b*0.131);
        }
        ctx.putImageData(id, 0, 0);
      },
      invert: () => {
        ctx.save();
        ctx.globalCompositeOperation = 'difference';
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      },
      vintage: () => {
        ctx.fillStyle = 'rgba(255,200,100,0.12)';
        ctx.fillRect(0, 0, W, H);
        // Vignette
        const vg = ctx.createRadialGradient(W/2,H/2,H*0.3,W/2,H/2,H*0.8);
        vg.addColorStop(0, 'transparent');
        vg.addColorStop(1, 'rgba(80,40,0,0.35)');
        ctx.fillStyle = vg;
        ctx.fillRect(0, 0, W, H);
      },
      cool: () => {
        ctx.fillStyle = 'rgba(0,100,200,0.12)';
        ctx.fillRect(0, 0, W, H);
      },
      warm: () => {
        ctx.fillStyle = 'rgba(255,120,0,0.12)';
        ctx.fillRect(0, 0, W, H);
      },
      vivid: () => {
        // Boost saturation visually with multiply
        ctx.save();
        ctx.globalCompositeOperation = 'overlay';
        const vg = ctx.createLinearGradient(0,0,W,H);
        vg.addColorStop(0,'rgba(200,0,200,0.08)');
        vg.addColorStop(1,'rgba(0,200,255,0.08)');
        ctx.fillStyle = vg;
        ctx.fillRect(0,0,W,H);
        ctx.restore();
      }
    };
    if (filters[filterName]) filters[filterName]();
  }

  // ── SPECTRUM ON CANVAS ────────────────────────────────────────
  function drawSpectrum(W, H, t) {
    let data;
    if (window.AudioEngine) {
      // FIX SPECTRUM: Saat preview real-time, gunakan live analyser (tanpa argumen t)
      // agar spektrum bergerak sinkron dengan audio yang sedang diputar.
      // Offline FFT (dengan t) hanya digunakan saat Encoder sedang merender frame-by-frame.
      const isEncoding = window.Encoder?.isEncoding;
      data = isEncoding
        ? window.AudioEngine.getFreqData(t)      // offline FFT untuk render
        : window.AudioEngine.getFreqData();       // live analyser untuk preview
    }
    // If no real data, create animated demo bars
    if (!data || data.length === 0) {
      data = new Uint8Array(128);
      const demoT = performance.now() / 1000;
      for (let i = 0; i < 128; i++) {
        data[i] = Math.abs(Math.sin(demoT * 2 + i * 0.15) * 120 + Math.sin(demoT * 3.7 + i * 0.3) * 60 + 40);
      }
    }


    const barCount = Math.floor(data.length / 3);
    const alpha = spectrumOpacity;

    let sX = 0;
    let sY = H - (H * spectrumHeight);
    let sW = W;
    let sH = H * spectrumHeight;

    if (spectrumPosition === 'custom') {
      sX = spectrumRect.x * W;
      sY = spectrumRect.y * H;
      sW = spectrumRect.w * W;
      sH = spectrumRect.h * H;
    } else {
      if (spectrumPosition === 'top') sY = 0;
      else if (spectrumPosition === 'center') sY = H/2 - sH/2;
      else if (spectrumPosition === 'full') { sY = 0; sH = H; }
    }

    ctx.save();

    if ((isDraggingSpectrum || isResizingSpectrum || hoverState) && spectrumEnabled && !window.Encoder?.isEncoding) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 2;
      ctx.strokeRect(sX, sY, sW, sH);
      ctx.setLineDash([]);
      
      const hS = 10;
      ctx.fillStyle = '#fff';
      ctx.fillRect(sX - hS/2, sY - hS/2, hS, hS); 
      ctx.fillRect(sX + sW - hS/2, sY - hS/2, hS, hS); 
      ctx.fillRect(sX - hS/2, sY + sH - hS/2, hS, hS); 
      ctx.fillRect(sX + sW - hS/2, sY + sH - hS/2, hS, hS); 
    }

    if (spectrumStyle === 'bars') {
      const barW = sW / barCount;
      const grad = ctx.createLinearGradient(0, sY + sH, 0, sY);
      grad.addColorStop(0, spectrumColor);
      grad.addColorStop(1, '#2563EB');
      ctx.fillStyle = grad;

      for (let i = 0; i < barCount; i++) {
        const val = data[i] / 255;
        const bH = Math.max(2, val * sH);
        const x = sX + i * barW;
        ctx.globalAlpha = alpha;
        if (spectrumGlow) {
          ctx.shadowBlur = 6;
          ctx.shadowColor = spectrumColor;
        }
        ctx.fillRect(x, sY + sH - bH, barW - 1, bH);
      }
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;

    } else if (spectrumStyle === 'wave') {
      ctx.beginPath();
      ctx.strokeStyle = spectrumColor;
      ctx.lineWidth = 3;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 14; ctx.shadowColor = spectrumColor; }
      const sliceW = sW / data.length;
      for (let i = 0; i < data.length; i++) {
        const amp = (data[i] / 255) * sH;
        const y = sY + sH - amp;
        if (i === 0) ctx.moveTo(sX, y); else ctx.lineTo(sX + i * sliceW, y);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;

    } else if (spectrumStyle === 'circle') {
      const cx = sX + sW/2, cy = sY + sH/2;
      const baseR = Math.min(sW, sH) * 0.2;
      ctx.strokeStyle = spectrumColor;
      ctx.lineWidth = 2;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 16; ctx.shadowColor = spectrumColor; }
      for (let i = 0; i < 256; i++) {
        const angle = (i / 256) * Math.PI * 2 - Math.PI / 2;
        const len = (data[Math.floor(i * data.length / 256)] / 255) * sH * 0.4;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle)*baseR, cy + Math.sin(angle)*baseR);
        ctx.lineTo(cx + Math.cos(angle)*(baseR+len), cy + Math.sin(angle)*(baseR+len));
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;

    } else if (spectrumStyle === 'mirror') {
      const barW = sW / barCount;
      const half = sY + sH / 2;
      if (spectrumGlow) { ctx.shadowBlur = 8; ctx.shadowColor = spectrumColor; }
      
      const grad = ctx.createLinearGradient(0, sY, 0, sY + sH);
      grad.addColorStop(0, spectrumColor);
      grad.addColorStop(0.5, '#2563EB');
      grad.addColorStop(1, spectrumColor);
      ctx.fillStyle = grad;
      ctx.globalAlpha = alpha;

      for (let i = 0; i < barCount; i++) {
        const val = data[i] / 255;
        const bH = Math.max(2, val * (sH/2));
        ctx.fillRect(sX + i * barW, half - bH, barW - 1, bH * 2);
      }
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;

    } else if (spectrumStyle === 'dots') {
      const dotRadius = Math.max(2, (sW / barCount) * 0.4);
      const gap = sW / barCount;
      ctx.fillStyle = spectrumColor;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 10; ctx.shadowColor = spectrumColor; }
      
      for (let i = 0; i < barCount; i++) {
        const val = data[i] / 255;
        const yOffset = val * sH;
        ctx.beginPath();
        ctx.arc(sX + i * gap + gap/2, sY + sH - yOffset - dotRadius, dotRadius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;

    } else if (spectrumStyle === 'lines') {
      const gap = sW / barCount;
      ctx.strokeStyle = spectrumColor;
      ctx.lineWidth = Math.max(1, gap * 0.3);
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 8; ctx.shadowColor = spectrumColor; }
      
      ctx.beginPath();
      for (let i = 0; i < barCount; i++) {
        const val = data[i] / 255;
        const bH = val * sH;
        const x = sX + i * gap + gap/2;
        ctx.moveTo(x, sY + sH);
        ctx.lineTo(x, sY + sH - bH);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      
    } else if (spectrumStyle === 'double-wave') {
      ctx.beginPath();
      ctx.strokeStyle = spectrumColor;
      ctx.lineWidth = 2;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 10; ctx.shadowColor = spectrumColor; }
      const sliceW = sW / data.length;
      for (let i = 0; i < data.length; i++) {
        const amp = (data[i] / 255) * (sH / 2);
        const y = sY + sH/2 - amp;
        if (i === 0) ctx.moveTo(sX, y); else ctx.lineTo(sX + i * sliceW, y);
      }
      ctx.stroke();
      ctx.beginPath();
      for (let i = 0; i < data.length; i++) {
        const amp = (data[i] / 255) * (sH / 2);
        const y = sY + sH/2 + amp;
        if (i === 0) ctx.moveTo(sX, y); else ctx.lineTo(sX + i * sliceW, y);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;

    } else if (spectrumStyle === 'blocks') {
      const barW = sW / barCount;
      const blockH = Math.max(2, sH / 10);
      const gap = Math.max(1, blockH * 0.2);
      ctx.fillStyle = spectrumColor;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 6; ctx.shadowColor = spectrumColor; }
      
      for (let i = 0; i < barCount; i++) {
        const val = data[i] / 255;
        const blocks = Math.max(1, Math.floor((val * sH) / (blockH + gap)));
        const x = sX + i * barW;
        for (let j = 0; j < blocks; j++) {
          ctx.fillRect(x, sY + sH - (j + 1) * (blockH + gap), barW - 2, blockH);
        }
      }
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;

    } else if (spectrumStyle === 'hollow-bars') {
      const barW = sW / barCount;
      ctx.strokeStyle = spectrumColor;
      ctx.lineWidth = 2;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 6; ctx.shadowColor = spectrumColor; }
      
      for (let i = 0; i < barCount; i++) {
        const val = data[i] / 255;
        const bH = Math.max(2, val * sH);
        const x = sX + i * barW;
        ctx.strokeRect(x, sY + sH - bH, barW - 2, bH);
      }
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;

    } else if (spectrumStyle === 'dash') {
      const barW = sW / barCount;
      ctx.fillStyle = spectrumColor;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 8; ctx.shadowColor = spectrumColor; }
      
      for (let i = 0; i < barCount; i++) {
        const val = data[i] / 255;
        const bH = val * sH;
        const x = sX + i * barW;
        ctx.fillRect(x, sY + sH - bH, barW - 2, Math.max(2, sH * 0.05));
      }
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;

    } else if (spectrumStyle === 'radial-bars') {
      const cx = sX + sW/2, cy = sY + sH/2;
      const baseR = Math.min(sW, sH) * 0.15;
      ctx.strokeStyle = spectrumColor;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 10; ctx.shadowColor = spectrumColor; }
      
      const bars = Math.min(data.length, 128);
      for (let i = 0; i < bars; i++) {
        const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
        const val = data[Math.floor(i * data.length / bars)] / 255;
        const len = val * sH * 0.35;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle)*baseR, cy + Math.sin(angle)*baseR);
        ctx.lineTo(cx + Math.cos(angle)*(baseR+len), cy + Math.sin(angle)*(baseR+len));
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;

    } else if (spectrumStyle === 'pulse') {
      const cx = sX + sW/2, cy = sY + sH/2;
      let sum = 0;
      for(let i=0; i<data.length; i++) sum += data[i];
      const avg = sum / data.length / 255;
      
      const r = Math.min(sW, sH) * 0.1 + (avg * Math.min(sW, sH) * 0.3);
      
      ctx.fillStyle = spectrumColor;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 30; ctx.shadowColor = spectrumColor; }
      
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;

    } else if (spectrumStyle === 'curves') {
      ctx.beginPath();
      ctx.strokeStyle = spectrumColor;
      ctx.lineWidth = 3;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 14; ctx.shadowColor = spectrumColor; }
      
      const sliceW = sW / data.length;
      let prevX = sX, prevY = sY + sH - ((data[0] / 255) * sH);
      ctx.moveTo(prevX, prevY);
      
      for (let i = 1; i < data.length; i++) {
        const x = sX + i * sliceW;
        const y = sY + sH - ((data[i] / 255) * sH);
        const xc = (prevX + x) / 2;
        const yc = (prevY + y) / 2;
        ctx.quadraticCurveTo(prevX, prevY, xc, yc);
        prevX = x; prevY = y;
      }
      ctx.lineTo(prevX, prevY);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;

    } else if (spectrumStyle === 'star') {
      const cx = sX + sW/2, cy = sY + sH/2;
      const points = 5;
      
      let sum = 0;
      for(let i=0; i<data.length; i++) sum += data[i];
      const avg = sum / data.length / 255;
      
      const outerR = Math.min(sW, sH) * 0.2 + (avg * Math.min(sW, sH) * 0.3);
      const innerR = outerR * 0.4;
      
      ctx.strokeStyle = spectrumColor;
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 20; ctx.shadowColor = spectrumColor; }
      
      ctx.beginPath();
      for (let i = 0; i < points * 2; i++) {
        const r = (i % 2 === 0) ? outerR : innerR;
        const angle = (i * Math.PI) / points - Math.PI / 2;
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
      
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;

    } else if (spectrumStyle === 'double-dash') {
      const barW = sW / barCount;
      ctx.fillStyle = spectrumColor;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 8; ctx.shadowColor = spectrumColor; }
      
      for (let i = 0; i < barCount; i++) {
        const val = data[i] / 255;
        const bH = val * (sH/2);
        const x = sX + i * barW;
        ctx.fillRect(x, sY + sH/2 - bH, barW - 2, Math.max(2, sH * 0.03));
        ctx.fillRect(x, sY + sH/2 + bH, barW - 2, Math.max(2, sH * 0.03));
      }
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;

    } else if (spectrumStyle === 'steps') {
      ctx.beginPath();
      ctx.strokeStyle = spectrumColor;
      ctx.lineWidth = 3;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 10; ctx.shadowColor = spectrumColor; }
      
      const sliceW = sW / barCount;
      let currentX = sX;
      for (let i = 0; i < barCount; i++) {
        const val = data[i] / 255;
        const y = sY + sH - (val * sH);
        
        if (i === 0) {
          ctx.moveTo(currentX, y);
        } else {
          ctx.lineTo(currentX, y);
        }
        ctx.lineTo(currentX + sliceW, y);
        currentX += sliceW;
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  // ── TEXT ITEMS ────────────────────────────────────────────────
  function drawTextItem(item, t, W, H) {
    if (!item.visible) return;
    const { text, font, size, color, bgColor, bgOpacity, shadow, align, animIn, x, y } = item;

    let tx = x * W, ty = y * H;
    let alpha = 1;
    const age = t - (item.startTime || 0);

    if (animIn === 'fade' && age < 0.5) alpha = age / 0.5;
    if (animIn === 'slide-up' && age < 0.4) ty -= (1 - age/0.4) * 40;
    if (animIn === 'slide-left' && age < 0.4) tx -= (1 - age/0.4) * 60;
    if (animIn === 'zoom' && age < 0.4) {
      // BUG-012 FIX: Simpan ctx.save() dan pastikan di-restore setelah scale
      // Sebelumnya save() tanpa restore() menyebabkan transform terakumulasi
      ctx.save();
      const s = 0.5 + (age/0.4)*0.5;
      ctx.translate(tx, ty);
      ctx.scale(s, s);
      ctx.translate(-tx, -ty);
      ctx.restore(); // Restore transform zoom, lanjutkan dengan ctx.save() di bawah
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `bold ${size}px "${font}", Inter, sans-serif`;
    ctx.textAlign = align || 'center';
    ctx.textBaseline = 'middle';

    if (bgOpacity > 0) {
      const metrics = ctx.measureText(text);
      const pad = size * 0.2;
      ctx.fillStyle = bgColor;
      ctx.globalAlpha = alpha * (bgOpacity / 100);
      ctx.fillRect(tx - metrics.width/2 - pad, ty - size/2 - pad/2, metrics.width + pad*2, size + pad);
      ctx.globalAlpha = alpha;
    }

    if (shadow) {
      ctx.shadowBlur = size * 0.15;
      ctx.shadowColor = 'rgba(0,0,0,0.8)';
    }

    // Typewriter effect
    let displayText = text;
    if (animIn === 'typewriter') {
      const chars = Math.floor(age * 15);
      displayText = text.slice(0, chars);
    }

    ctx.fillStyle = color;
    ctx.fillText(displayText, tx, ty);
    ctx.shadowBlur = 0;
    ctx.restore();
  }

  // ── OVERLAY ITEMS ─────────────────────────────────────────────
  function drawOverlayItem(ov, t, W, H) {
    if (!ov.visible || !ov.el) return;
    ctx.save();
    ctx.globalAlpha = ov.opacity ?? 1;
    const x = ov.x * W;
    const y = ov.y * H;
    const w = ov.width * W;
    const h = ov.height * H;
    ctx.drawImage(ov.el, x, y, w, h);
    ctx.restore();
  }

  // ── SUBTITLE ─────────────────────────────────────────────────
  function drawSubtitle(sub, W, H) {
    if (sub.active === false) return;
    const { text, style, size, color, position, posY } = sub;
    const fontSize = size || 36;
    ctx.save();
    ctx.font = `bold ${fontSize}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';

    const metrics = ctx.measureText(text);
    const pad = fontSize * 0.3;
    const x = W / 2;
    let y = H - fontSize; // default bottom
    if (posY === 'top') y = fontSize * 2;
    if (posY === 'middle') y = H / 2;

    if (style === 'box' || style === 'box-blur') {
      ctx.fillStyle = style === 'box-blur' ? 'rgba(0,0,0,0.65)' : 'rgba(0,0,0,0.82)';
      ctx.fillRect(x - metrics.width/2 - pad, y - fontSize - pad/2, metrics.width + pad*2, fontSize + pad);
    }
    if (style === 'shadow' || style === 'outline' || style === 'box' || style === 'box-blur') {
      ctx.shadowBlur = style === 'outline' ? 0 : 10;
      ctx.shadowColor = 'black';
      if (style === 'outline') {
        ctx.strokeStyle = 'black';
        ctx.lineWidth = fontSize * 0.08;
        ctx.strokeText(text, x, y);
      }
    }
    ctx.fillStyle = color || 'white';
    ctx.fillText(text, x, y);
    ctx.shadowBlur = 0;
    ctx.restore();
  }

  // ── LOGO ─────────────────────────────────────────────────────
  function drawLogo(W, H) {
    if (!logoItem?.img) return;
    const size = (logoItem.size || 120) * logoScale;
    const [lx, ly] = SR_Utils.resolvePosition(logoItem.position || 'br', W, H, size, size);

    ctx.save();
    ctx.globalAlpha = (logoItem.opacity || 80) / 100;

    const ox = lx + size/2 + (logoItem._shakeX || 0);
    const oy = ly + size/2;

    if (logoGlow > 0) {
      ctx.shadowBlur = logoGlow;
      ctx.shadowColor = '#7C3AED';
    }

    ctx.translate(ox, oy);
    if (logoRotation !== 0) {
      ctx.rotate((logoRotation * Math.PI) / 180);
    }
    ctx.translate(-size/2, -size/2);
    ctx.drawImage(logoItem.img, 0, 0, size, size);
    ctx.shadowBlur = 0;
    if (logoItem._shakeX) logoItem._shakeX *= 0.8;
    ctx.restore();
  }

  // ── SETTERS ───────────────────────────────────────────────────
  function setFilter(name) { filterName = name; }
  function setAdjustments(b, c, s) { brightness = b; contrast = c; saturation = s; }
  function setSpectrumEnabled(v, style, color, pos, height, opacity, glow) {
    spectrumEnabled = v;
    if (style !== undefined)   spectrumStyle    = style;
    if (color !== undefined)   spectrumColor    = color;
    if (pos !== undefined)     spectrumPosition = pos;
    if (height !== undefined)  spectrumHeight   = height / 100;
    if (opacity !== undefined) spectrumOpacity  = opacity / 100;
    if (glow !== undefined)    spectrumGlow     = glow;
  }
  function setBeatBg(enabled, effect) {
    beatBgEnabled = enabled;
    if (effect) beatBgEffect = effect;

    // Demo interval — fire simulated beats so effect visible without audio
    if (enabled) {
      if (!beatDemoInterval) {
        beatDemoInterval = setInterval(() => {
          const isAudioPlaying = window.AudioEngine?.isPlaying;
          if (!isAudioPlaying) {
            onBeatHit({ normalized: 0.55 + Math.random() * 0.45 });
          }
        }, 550);
      }
    } else {
      clearInterval(beatDemoInterval);
      beatDemoInterval = null;
      // Reset all beat states
      beatScale = 1.0; beatFlash = 0; beatShakeX = 0; beatShakeY = 0;
       beatColorShift = 0; beatBlurVal = 0; beatVignette = 0; beatInvert = 0; beatChromatic = 0; beatOldFilm = 0; beatGrayscale = 0; beatGlowBurst = 0;
    }
  }
  function setLogo(imgEl, config) {
    logoItem = { img: imgEl, ...config };
    logoEnabled = !!imgEl;
  }
  function setLogoEnabled(v) { logoEnabled = v; }
  function setLogoConfig(cfg) { if (logoItem) Object.assign(logoItem, cfg); }
  function setTextItems(items) { textItems = items; }
  function setOverlays(items) { overlays = items; }
  function setCurrentSubtitle(sub) { currentSubtitle = sub; }
  function setCurrentTime(t) { currentTime = t; }
  function setLogoBeatReactive(v, effect) { logoBeatReactive = v; logoBeatEffect = effect || logoBeatEffect; }

  // ── PARTICLE SYSTEM ───────────────────────────────────────────
  function createParticle(W, H, burst) {
    return {
      x: burst ? W * (0.1 + Math.random() * 0.8) : Math.random() * W,
      y: burst ? H * (0.2 + Math.random() * 0.6) : Math.random() * H,
      vx: (Math.random() - 0.5) * (burst ? 10 : 1.5),
      vy: burst ? -(Math.random() * 7 + 2) : (Math.random() - 0.7) * 1.5,
      size: Math.random() * (burst ? 5 : 3) + 1.5,
      life: burst ? 1 : Math.random(),
      decay: (burst ? 0.025 : 0.003) + Math.random() * 0.01,
      rotation: Math.random() * Math.PI * 2,
      rotSpeed: (Math.random() - 0.5) * 0.12,
    };
  }

  function initParticles() {
    if (!canvas) return;
    const W = canvas.width, H = canvas.height;
    particleSystem = Array.from({ length: particleConfig.count }, () => createParticle(W, H, false));
  }

  function updateParticles() {
    if (!particlesEnabled) return;
    const W = canvas.width, H = canvas.height;
    for (let i = 0; i < particleSystem.length; i++) {
      const p = particleSystem[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.06; // gravity
      p.life -= p.decay;
      p.rotation += p.rotSpeed;
      if (p.life <= 0 || p.y > H + 20) {
        particleSystem[i] = createParticle(W, H, false);
      }
    }
  }

  function burstParticles(count) {
    if (!canvas) return;
    const W = canvas.width, H = canvas.height;
    for (let i = 0; i < count; i++) {
      particleSystem.push(createParticle(W, H, true));
    }
    // Cap total
    if (particleSystem.length > particleConfig.count * 4) {
      particleSystem.splice(0, particleSystem.length - particleConfig.count * 2);
    }
  }

  function drawParticles(W, H) {
    if (!particlesEnabled || particleSystem.length === 0) return;
    ctx.save();
    const colors = ['#ff6b6b','#ffd93d','#6bcb77','#4d96ff','#ff6bff','#ffb347'];
    particleSystem.forEach(p => {
      if (p.life <= 0) return;
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      const s = p.size;
      ctx.fillStyle = particleConfig.color;

      switch (particleConfig.type) {
        case 'star': {
          ctx.beginPath();
          for (let i = 0; i < 5; i++) {
            const a = (i * Math.PI * 2) / 5 - Math.PI / 2;
            const a2 = a + Math.PI / 5;
            if (i === 0) ctx.moveTo(Math.cos(a)*s, Math.sin(a)*s);
            else ctx.lineTo(Math.cos(a)*s, Math.sin(a)*s);
            ctx.lineTo(Math.cos(a2)*s*0.4, Math.sin(a2)*s*0.4);
          }
          ctx.closePath();
          ctx.fill();
          break;
        }
        case 'circle': {
          ctx.beginPath();
          ctx.arc(0, 0, s, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'snow': {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1;
          for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.moveTo(-s, 0); ctx.lineTo(s, 0);
            ctx.stroke();
            ctx.rotate(Math.PI / 3);
          }
          ctx.beginPath();
          ctx.arc(0, 0, s * 0.2, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          break;
        }
        case 'confetti': {
          ctx.fillStyle = colors[Math.floor(Math.abs(p.x * p.y) % colors.length)];
          ctx.fillRect(-s, -s * 0.4, s * 2, s * 0.8);
          break;
        }
        case 'fire': {
          const fg = ctx.createRadialGradient(0, 0, 0, 0, 0, s * 2.5);
          fg.addColorStop(0, 'rgba(255,255,180,0.95)');
          fg.addColorStop(0.4, 'rgba(255,120,0,0.8)');
          fg.addColorStop(1, 'rgba(255,0,0,0)');
          ctx.fillStyle = fg;
          ctx.beginPath();
          ctx.arc(0, 0, s * 2.5, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
      }
      ctx.restore();
    });
    ctx.restore();
  }

  // BUG-009 FIX: Simpan ID interval partikel agar bisa di-clearInterval
  let particleDemoIntervalId = null;

  function setParticles(enabled, type, count, color, beatSync) {
    particlesEnabled = enabled;
    particleConfig = {
      type:     type     || 'star',
      count:    count    || 50,
      color:    color    || '#7C3AED',
      beatSync: beatSync !== false,
    };
    if (enabled) initParticles();
    else {
      particleSystem = [];
      // Bersihkan interval demo yang lama
      if (particleDemoIntervalId) {
        clearInterval(particleDemoIntervalId);
        particleDemoIntervalId = null;
      }
    }

    // Demo interval for particles without audio
    if (enabled) {
      // Bersihkan interval lama sebelum buat yang baru
      if (particleDemoIntervalId) clearInterval(particleDemoIntervalId);
      if (!beatBgEnabled) {
        particleDemoIntervalId = setInterval(() => {
          if (!window.AudioEngine?.isPlaying && particlesEnabled && particleConfig.beatSync) {
            burstParticles(5);
          }
        }, 400);
      }
    }
  }

  // ── SINGLE FRAME EXPORT (for encoder) ─────────────────────────
  function renderFrameAt(t) {
    drawFrame(t);
    return canvas;
  }

  return {
    init, setSize, setMediaSource,
    onBeatHit, startPreview, stopPreview,
    drawFrame, renderFrameAt,
    setFilter, setAdjustments,
    setSpectrumEnabled, setBeatBg,
    setParticles,
    setLogo, setLogoEnabled, setLogoConfig, setLogoBeatReactive,
    setTextItems, setOverlays, setCurrentSubtitle,
    setCurrentTime,
    get canvas() { return canvas; },
    get ctx() { return ctx; },
    get outputWidth() { return outputWidth; },
    get outputHeight() { return outputHeight; },
  };
})();

window.CanvasRenderer = CanvasRenderer;
