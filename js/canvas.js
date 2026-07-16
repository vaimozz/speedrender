/* ============================================================
   canvas.js — Canvas Compositor + Beat Effects + Preview
   ============================================================ */

'use strict';

const CanvasRenderer = (() => {
  let canvas = null;
  let ctx = null;
  let spectrumCanvas = null;

  // PRNG (Pseudo-Random Number Generator) for deterministic offline rendering
  let prngState = 12345;
  function mulberry32() {
    var t = prngState += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
  function getRand() {
    if (window.Encoder && window.Encoder.isEncoding) return mulberry32();
    return Math.random();
  }
  function resetPRNG() { prngState = 12345; }

  // State
  let mediaSrc = null;     // { type:'video'|'image', el: HTMLElement }
  let slideshowEnabled = false;
  let slideshowItems = [];
  let slideshowDuration = 5;
  let slideshowTransition = 'fade';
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
  let beatShakeVx = 0;
  let beatShakeVy = 0;
  let beatColorShift = 0;
  let beatBlurVal = 0;
  let beatVignette = 0;
  let beatInvert = 0;
  let beatChromatic = 0;
  let beatOldFilm = 0;
  let beatGrayscale = 0;
  let beatGlowBurst = 0;
  let beatRain = 0;
  let beatSmoke = 0;
  let _rainBase  = 0;  // Persistent base level ketika efek 'rain' aktif (non-zero = selalu terlihat)
  let _smokeBase = 0;  // Persistent base level ketika efek 'smoke' aktif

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
  let spectrumColor2 = '#2563EB';  // BUG-A FIX: warna gradient kedua (sebelumnya tidak dideklarasikan → ReferenceError)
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
  let hoverTargetId = null;

  // Logo & Overlay Interaction State
  let isDraggingLogo = false;
  let isResizingLogo = false;
  let isDraggingOverlay = null; // ID
  let isResizingOverlay = null; // ID
  let resizeHandleItem = null;
  let initialLogoConfig = null;
  let initialOverlayConfig = null;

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
    ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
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

  // --- INTERACTION STATE ---
  let isDraggingSubtitle = false;
  let isResizingSubtitle = false;
  let initialSubtitleOffsetX = 0; // BUG-C01 FIX: Deklarasi variabel yang hilang
  let initialSubtitleOffsetY = 0; // BUG-C01 FIX: Deklarasi variabel yang hilang
  let initialSubtitleX = 0.5;
  let initialSubtitleY = 0.8;
  let initialSubtitleSize = 36;
  
  let isDraggingPlaylist = false;
  let initialPlaylistX = 0;
  let initialPlaylistY = 0;

  let hoverTarget = null;

  function getPlaylistPixelRect() {
    if (!window.PlaylistConfig || !window.PlaylistConfig.active) return null;
    if (!window.AudioEngine || !window.AudioEngine.audioBuffers || window.AudioEngine.audioBuffers.length === 0) return null;
    
    const conf = window.PlaylistConfig;
    const px = conf.x;
    const py = conf.y;
    const fontSize = conf.fontSize;
    const lineSpacing = fontSize * 1.5;
    
    const buffers = window.AudioEngine.audioBuffers;
    const itemsToDraw = (conf.style === 'track') ? 1 : buffers.length;
    
    ctx.save();
    ctx.font = `600 ${fontSize}px ${conf.fontFamily || 'Inter'}, sans-serif`;
    
    let maxW = 0;
    for (let i = 0; i < buffers.length; i++) {
      const name = buffers[i].name || `Audio Track ${i+1}`;
      const w = ctx.measureText(name).width + (fontSize * 1.5); // Add icon width roughly
      if (w > maxW) maxW = w;
    }
    ctx.restore();

    let rectX = px;
    if (conf.align === 'center') rectX = px - maxW/2;
    if (conf.align === 'right') rectX = px - maxW;

    return {
      x: rectX - 10,
      y: py - fontSize,
      w: maxW + 20,
      h: itemsToDraw * lineSpacing + 10
    };
  }

  function getSubtitlePixelRect() {
    if (!currentSubtitle || currentSubtitle.active === false) return null;
    const sub = currentSubtitle;
    const text = sub.activeSub?.text || sub.text || "Teks Lirik Preview";
    if (!text && (!sub.allSubs || sub.allSubs.length === 0)) return null;
    
    const fontSize = sub.size || 36;
    let baseX = canvas.width / 2;
    let alignVal = sub.align || 'center';
    let padX = fontSize * 1.5;
    if (alignVal === 'left') baseX = padX;
    if (alignVal === 'right') baseX = canvas.width - padX;

    let baseY = canvas.height - fontSize;
    const isScrolling = sub.transformMode === 'scroll-up';
    if (isScrolling) {
       baseY = canvas.height / 2;
    }

    baseX += (sub.offsetX || 0);
    baseY += (sub.offsetY || 0);

    ctx.save();
    const fontName = sub.font || 'Inter';
    const fontStyle = `${sub.isItalic ? 'italic ' : ''}${sub.isBold ? 'bold ' : 'normal '}`;
    ctx.font = `${fontStyle}${fontSize}px "${fontName}", sans-serif`;
    const metrics = ctx.measureText(text || "Sample");
    ctx.restore();
    
    let rectX = baseX;
    if (alignVal === 'center') rectX = baseX - metrics.width/2;
    if (alignVal === 'right') rectX = baseX - metrics.width;
    
    const pad = fontSize * 0.3;
    let h = fontSize + pad * 2;
    let y = baseY - fontSize - pad;
    if (sub.transformMode && sub.transformMode !== 'normal') {
       h = fontSize * 4; 
       y = baseY - fontSize * 2;
    }
    
    return {
      x: rectX,
      y: y,
      w: metrics.width,
      h: h,
      baseX: baseX,
      baseY: baseY,
      rotation: sub.rotation || 0
    };
  }

  function getHitAction(rect, x, y) {
    if (!rect) return null;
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

  function hitTestSubtitle(sRect, px, py) {
    const rot = sRect.rotation * Math.PI / 180;
    const dx = px - sRect.baseX;
    const dy = py - sRect.baseY;
    const lx = dx * Math.cos(-rot) - dy * Math.sin(-rot);
    const ly = dx * Math.sin(-rot) + dy * Math.cos(-rot);
    
    const bx = sRect.x - sRect.baseX;
    const by = sRect.y - sRect.baseY;
    const bw = sRect.w;
    const bh = sRect.h;

    // Cek handles
    const hS = 20; // Hitbox handle
    if (lx >= bx - hS/2 && lx <= bx + hS/2 && ly >= by - hS/2 && ly <= by + hS/2) return { hit: true, action: 'nw', target: 'subtitle' };
    if (lx >= bx + bw - hS/2 && lx <= bx + bw + hS/2 && ly >= by - hS/2 && ly <= by + hS/2) return { hit: true, action: 'ne', target: 'subtitle' };
    if (lx >= bx - hS/2 && lx <= bx + hS/2 && ly >= by + bh - hS/2 && ly <= by + bh + hS/2) return { hit: true, action: 'sw', target: 'subtitle' };
    if (lx >= bx + bw - hS/2 && lx <= bx + bw + hS/2 && ly >= by + bh - hS/2 && ly <= by + bh + hS/2) return { hit: true, action: 'se', target: 'subtitle' };

    // Rotation handle (above the top-middle)
    const rotHandleY = by - 30;
    const rotHandleX = bx + bw/2;
    if (Math.abs(lx - rotHandleX) < hS && Math.abs(ly - rotHandleY) < hS) {
      return { hit: true, action: 'rotate', target: 'subtitle' };
    }

    // Middle handles
    if (lx >= bx - hS/2 && lx <= bx + hS/2 && ly >= by + bh/2 - hS/2 && ly <= by + bh/2 + hS/2) return { hit: true, action: 'w', target: 'subtitle' };
    if (lx >= bx + bw - hS/2 && lx <= bx + bw + hS/2 && ly >= by + bh/2 - hS/2 && ly <= by + bh/2 + hS/2) return { hit: true, action: 'e', target: 'subtitle' };

    // Body
    if (lx >= bx && lx <= bx + bw && ly >= by && ly <= by + bh) {
      return { hit: true, action: 'move', target: 'subtitle' };
    }
    return null;
  }

  function hitTest(x, y) {
    // 0. Try Playlist
    const pRect = getPlaylistPixelRect();
    if (pRect) {
      const pAction = getHitAction({ x: pRect.x, y: pRect.y, w: pRect.w, h: pRect.h }, x, y);
      if (pAction === 'move') return { target: 'playlist', action: 'move' };
    }

    // 1. Try Subtitle
    const sRect = getSubtitlePixelRect();
    if (sRect) {
      const res = hitTestSubtitle(sRect, x, y);
      if (res) return { target: 'subtitle', action: res.action };
    }
    
    // 2. Try Overlays (from top to bottom)
    if (overlays && overlays.length > 0 && !window.Encoder?.isEncoding) {
      for (let i = overlays.length - 1; i >= 0; i--) {
        const ov = overlays[i];
        if (!ov.visible) continue;
        const rect = { x: ov.x * canvas.width, y: ov.y * canvas.height, w: ov.width * canvas.width, h: ov.height * canvas.height };
        const specAction = getHitAction(rect, x, y);
        if (specAction) return { target: 'overlay', action: specAction, id: ov.id };
      }
    }

    // 3. Try Logo
    if (logoEnabled && logoItem && !window.Encoder?.isEncoding) {
      const baseSize = logoItem.size || 120;
      let lx, ly;
      if (logoItem.position === 'custom') {
        lx = (logoItem.customX || 0) * canvas.width;
        ly = (logoItem.customY || 0) * canvas.height;
      } else {
        [lx, ly] = SR_Utils.resolvePosition(logoItem.position || 'br', canvas.width, canvas.height, baseSize, baseSize);
      }
      const rect = { x: lx, y: ly, w: baseSize, h: baseSize };
      const specAction = getHitAction(rect, x, y);
      if (specAction) return { target: 'logo', action: specAction };
    }

    // 4. Try Spectrum
    if (spectrumEnabled && !window.Encoder?.isEncoding) {
      const specAction = getHitAction(getSpectrumPixelRect(), x, y);
      if (specAction) return { target: 'spectrum', action: specAction };
    }
    return null;
  }

  function onPointerDown(e) {
    const pos = getCanvasPos(e);
    const hit = hitTest(pos.x, pos.y);
    if (hit) {
      dragStartX = pos.x;
      dragStartY = pos.y;

      if (hit.target === 'playlist') {
        isDraggingPlaylist = true;
        initialPlaylistX = window.PlaylistConfig.x;
        initialPlaylistY = window.PlaylistConfig.y;
      }
      else if (hit.target === 'spectrum') {
        if (spectrumPosition !== 'custom') {
          const pxRect = getSpectrumPixelRect();
          spectrumRect = {
            x: pxRect.x / canvas.width,
            y: pxRect.y / canvas.height,
            w: pxRect.w / canvas.width,
            h: pxRect.h / canvas.height
          };
          spectrumPosition = 'custom';
          if (window.app && window.app.setCustomSpectrumUI) window.app.setCustomSpectrumUI();
        }
        initialRect = { ...spectrumRect };
        if (hit.action === 'move') isDraggingSpectrum = true;
        else { isResizingSpectrum = true; resizeHandle = hit.action; }
      } 
      else if (hit.target === 'subtitle') {
        initialSubtitleOffsetX = currentSubtitle?.offsetX || 0;
        initialSubtitleOffsetY = currentSubtitle?.offsetY || 0;
        initialSubtitleSize = currentSubtitle?.size || 36;
        
        if (hit.action === 'move') {
          isDraggingSubtitle = true;
          if (window.SubtitleEngine) {
            // Force redraw start
          }
        } else if (hit.action === 'rotate') {
          isResizingSubtitle = true;
          resizeHandle = 'rotate';
        } else {
          isResizingSubtitle = true;
          resizeHandle = hit.action;
        }
      }
      else if (hit.target === 'overlay') {
        isDraggingOverlay = hit.action === 'move' ? hit.id : null;
        isResizingOverlay = hit.action !== 'move' ? hit.id : null;
        if (hit.action !== 'move') resizeHandleItem = hit.action;
        const ov = overlays.find(o => o.id === hit.id);
        if (ov) initialOverlayConfig = { x: ov.x, y: ov.y, w: ov.width, h: ov.height };
      }
      else if (hit.target === 'logo') {
        if (logoItem.position !== 'custom') {
          const baseSize = logoItem.size || 120;
          const [lx, ly] = SR_Utils.resolvePosition(logoItem.position || 'br', canvas.width, canvas.height, baseSize, baseSize);
          logoItem.customX = lx / canvas.width;
          logoItem.customY = ly / canvas.height;
          logoItem.position = 'custom';
          if (window.app && window.app.setCustomLogoUI) window.app.setCustomLogoUI();
        }
        initialLogoConfig = { x: logoItem.customX, y: logoItem.customY, size: logoItem.size || 120 };
        if (hit.action === 'move') isDraggingLogo = true;
        else { isResizingLogo = true; resizeHandleItem = hit.action; }
      }
      e.preventDefault();
    }
  }

  function onPointerMove(e) {
    const pos = getCanvasPos(e);
    
    if (!isDraggingSpectrum && !isResizingSpectrum && !isDraggingSubtitle && !isResizingSubtitle && !isDraggingLogo && !isResizingLogo && !isDraggingOverlay && !isResizingOverlay && !isDraggingPlaylist) {
      const hit = hitTest(pos.x, pos.y);
      hoverState = hit ? hit.action : null;
      hoverTarget = hit ? hit.target : null;
      hoverTargetId = hit ? hit.id : null;
      if (hoverState === 'move') canvas.style.cursor = 'move';
      else if (hoverState === 'rotate') canvas.style.cursor = 'crosshair';
      else if (hoverState === 'nw' || hoverState === 'se') canvas.style.cursor = 'nwse-resize';
      else if (hoverState === 'ne' || hoverState === 'sw') canvas.style.cursor = 'nesw-resize';
      else if (hoverState === 'n' || hoverState === 's') canvas.style.cursor = 'ns-resize';
      else if (hoverState === 'e' || hoverState === 'w') canvas.style.cursor = 'ew-resize';
      else canvas.style.cursor = 'default';
      return;
    }
    
    const dx = (pos.x - dragStartX) / canvas.width;
    const dy = (pos.y - dragStartY) / canvas.height;
    
    if (isDraggingPlaylist) {
      const pDx = pos.x - dragStartX;
      const pDy = pos.y - dragStartY;
      window.PlaylistConfig.x = initialPlaylistX + pDx;
      window.PlaylistConfig.y = initialPlaylistY + pDy;
      
      const elX = document.getElementById('playlist-pos-x');
      const elY = document.getElementById('playlist-pos-y');
      if (elX) elX.value = Math.round(window.PlaylistConfig.x);
      if (elY) elY.value = Math.round(window.PlaylistConfig.y);
    } else if (isDraggingSpectrum) {
      spectrumRect.x = initialRect.x + dx;
      spectrumRect.y = initialRect.y + dy;
    } else if (isResizingSpectrum) {
      if (resizeHandle.includes('e')) spectrumRect.w = initialRect.w + dx;
      if (resizeHandle.includes('w')) { spectrumRect.x = initialRect.x + dx; spectrumRect.w = initialRect.w - dx; }
      if (resizeHandle.includes('s')) spectrumRect.h = initialRect.h + dy;
      if (resizeHandle.includes('n')) { spectrumRect.y = initialRect.y + dy; spectrumRect.h = initialRect.h - dy; }
      if (spectrumRect.w < 0.05) { spectrumRect.x -= (0.05 - spectrumRect.w); spectrumRect.w = 0.05; }
      if (spectrumRect.h < 0.05) { spectrumRect.y -= (0.05 - spectrumRect.h); spectrumRect.h = 0.05; }
    } else if (isDraggingSubtitle) {
      if (window.SubtitleEngine) {
        const newOffsetX = Math.round(initialSubtitleOffsetX + dx * canvas.width);
        const newOffsetY = Math.round(initialSubtitleOffsetY + dy * canvas.height);
        window.SubtitleEngine.updateStyle({ 
          offsetX: newOffsetX, 
          offsetY: newOffsetY
        });
        
        const sliderX = document.getElementById('sub-offset-x');
        const sliderY = document.getElementById('sub-offset-y');
        if (sliderX) { sliderX.value = newOffsetX; document.getElementById('sub-offset-x-val').textContent = newOffsetX; }
        if (sliderY) { sliderY.value = newOffsetY; document.getElementById('sub-offset-y-val').textContent = newOffsetY; }
      }
    } else if (isResizingSubtitle) {
      if (resizeHandle === 'rotate') {
        const subRect = getSubtitlePixelRect();
        if (subRect) {
          const cx = subRect.baseX;
          const cy = subRect.baseY;
          const rot = Math.atan2(pos.y - cy, pos.x - cx) * 180 / Math.PI + 90;
          if (window.SubtitleEngine) {
             window.SubtitleEngine.updateStyle({ rotation: Math.round(rot) });
             const rotSlider = document.getElementById('sub-rotation');
             if (rotSlider) {
               rotSlider.value = Math.round(rot);
               const rotVal = document.getElementById('sub-rotation-val');
               if (rotVal) rotVal.textContent = Math.round(rot) + '°';
             }
          }
        }
      } else {
        let sizeDelta = 0;
        if (resizeHandle.includes('e')) sizeDelta += dx;
        if (resizeHandle.includes('w')) sizeDelta -= dx;
        if (resizeHandle.includes('s')) sizeDelta += dy;
        if (resizeHandle.includes('n')) sizeDelta -= dy;
        
        let newSize = Math.max(10, Math.min(200, initialSubtitleSize + (sizeDelta * canvas.width * 0.4)));
        if (window.SubtitleEngine) {
          window.SubtitleEngine.updateStyle({ size: newSize });
          const sizeSlider = document.getElementById('sub-size');
          if (sizeSlider) {
            sizeSlider.value = newSize;
            const sizeVal = document.getElementById('sub-size-val');
            if (sizeVal) sizeVal.textContent = Math.round(newSize) + 'px';
          }
        }
      }
    } else if (isDraggingOverlay) {
      const ov = overlays.find(o => o.id === isDraggingOverlay);
      if (ov) {
        ov.x = initialOverlayConfig.x + dx;
        ov.y = initialOverlayConfig.y + dy;
      }
    } else if (isResizingOverlay) {
      const ov = overlays.find(o => o.id === isResizingOverlay);
      if (ov) {
        if (resizeHandleItem.includes('e')) ov.width = initialOverlayConfig.w + dx;
        if (resizeHandleItem.includes('w')) { ov.x = initialOverlayConfig.x + dx; ov.width = initialOverlayConfig.w - dx; }
        if (resizeHandleItem.includes('s')) ov.height = initialOverlayConfig.h + dy;
        if (resizeHandleItem.includes('n')) { ov.y = initialOverlayConfig.y + dy; ov.height = initialOverlayConfig.h - dy; }
        if (ov.width < 0.05) { ov.x -= (0.05 - ov.width); ov.width = 0.05; }
        if (ov.height < 0.05) { ov.y -= (0.05 - ov.height); ov.height = 0.05; }
      }
    } else if (isDraggingLogo) {
      logoItem.customX = initialLogoConfig.x + dx;
      logoItem.customY = initialLogoConfig.y + dy;
    } else if (isResizingLogo) {
      let sizeDelta = 0;
      if (resizeHandleItem.includes('e')) sizeDelta += dx;
      if (resizeHandleItem.includes('w')) sizeDelta -= dx;
      if (resizeHandleItem.includes('s')) sizeDelta += dy;
      if (resizeHandleItem.includes('n')) sizeDelta -= dy;
      
      const newSize = Math.max(20, Math.min(800, initialLogoConfig.size + (sizeDelta * canvas.width * 0.5)));
      logoItem.size = newSize;
      
      const sizeSlider = document.getElementById('logo-size');
      if (sizeSlider) {
         sizeSlider.value = newSize;
         const val = document.getElementById('logo-size-val');
         if (val) val.textContent = Math.round(newSize) + 'px';
      }
    }
    e.preventDefault();
  }

  function onPointerUp(e) {
    isDraggingSpectrum = false;
    isResizingSpectrum = false;
    isDraggingSubtitle = false;
    isResizingSubtitle = false;
    isDraggingLogo = false;
    isResizingLogo = false;
    isDraggingOverlay = null;
    isResizingOverlay = null;
    isDraggingPlaylist = false;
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
    // BUG-L01 FIX: Invalidate cached offscreen canvas saat resolusi berubah
    window._cachedBgCanvas = null;
    window._cachedBgImg = null;
    window._filmGrainCanvas = null;
    window._filmGrainPattern = null;
    window._glowCanvas = null;
    window._glowCtx = null;
    window._mainBlurCanvas = null;
    window._mainBlurCtx = null;
    const maxW = canvas.parentElement?.clientWidth || w;
    const maxH = Math.max(1, (canvas.parentElement?.clientHeight || h) - 60);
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

  function onBeatHit(beatData) {
    const strength = beatData.normalized || 0.8;

    if (beatBgEnabled) {
      switch (beatBgEffect) {
        case 'zoom':     beatScale = 1 + strength * 0.06; break;
        case 'shake':    
          beatShakeVx += (getRand()-0.5) * 60 * strength; 
          beatShakeVy += (getRand()-0.5) * 45 * strength; 
          break;
        case 'flash':    beatFlash = strength; break;
        case 'color':    beatColorShift = strength; break;
        case 'blur':     beatBlurVal = strength * 6; break;
        case 'vignette': beatVignette = strength; break;
        case 'invert':   beatInvert = strength; break;
        case 'chromatic': beatChromatic = strength; break;
        case 'old-film': beatOldFilm = strength; break;
        case 'grayscale': beatGrayscale = strength; break;
        case 'glow-burst': beatGlowBurst = strength; break;
        case 'rain':     beatRain = strength; break;
        case 'smoke':    beatSmoke = strength; break;
      }
    }

    if (logoEnabled && logoBeatReactive && logoItem) {
      switch (logoBeatEffect) {
        case 'scale':  logoScale = 1 + strength * 0.65; break;
        case 'glow':   logoGlow = strength * 30; break;
        case 'rotate': logoRotation += strength * 25; break;
        case 'shake':  logoItem._shakeX = (getRand()-0.5)*16*strength; break;
      }
    }

    // Burst particles on beat
    if (particlesEnabled && particleConfig.beatSync) {
      burstParticles(Math.round(8 + strength * 15));
    }
  }

  // ── UPDATE DECAY / PHYSICS ──
  function _updateDecays() {
    beatScale     = SR_Utils.lerp(beatScale, 1.0, 0.12);
    beatFlash     = Math.max(0, beatFlash - 0.06);
    
    // Cinematic Spring Shake Physics
    const tension = 0.25;
    const damping = 0.65;
    beatShakeVx += -tension * beatShakeX;
    beatShakeVy += -tension * beatShakeY;
    beatShakeVx *= damping;
    beatShakeVy *= damping;
    beatShakeX += beatShakeVx;
    beatShakeY += beatShakeVy;

    beatColorShift= Math.max(0, beatColorShift - 0.04);
    beatBlurVal   = Math.max(0, beatBlurVal - 0.3);
    beatVignette  = Math.max(0, beatVignette - 0.04);
    beatInvert    = Math.max(0, beatInvert - 0.08);
    beatChromatic = Math.max(0, beatChromatic - 0.1);
    beatOldFilm   = Math.max(0, beatOldFilm - 0.05);
    beatGrayscale = Math.max(0, beatGrayscale - 0.1);
    beatGlowBurst = Math.max(0, beatGlowBurst - 0.15);
    beatRain      = Math.max(_rainBase,  beatRain  - 0.05);
    beatSmoke     = Math.max(_smokeBase, beatSmoke - 0.02);
    logoScale     = SR_Utils.lerp(logoScale, 1.0, 0.14);
    logoGlow      = Math.max(0, logoGlow - 1.5);

    updateParticles();
  }

  // ── MAIN RENDER LOOP ──────────────────────────────────────────
  function startPreview() {
    playing = true;
    lastFrameTime = performance.now();
    function frame(now) {
      if (!playing) return;
      lastFrameTime = now;
      drawFrame(currentTime);
      _updateDecays();
      animId = requestAnimationFrame(frame);
    }
    animId = requestAnimationFrame(frame);
  }

  function stopPreview() {
    playing = false;
    cancelAnimationFrame(animId);
  }

  // ── DRAW SINGLE FRAME ─────────────────────────────────────────
  const drawHelperLines = (cx, cy, W, H) => {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 0, 0.7)';
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, H); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, cy); ctx.lineTo(W, cy); ctx.stroke();
    ctx.restore();
  };

  function drawFrame(t = 0) {
    const isEncoding = window.Encoder?.isEncoding;
    if (isEncoding) {
      if (window.AudioEngine && window.AudioEngine.detectBeatOffline) {
        const data = window.AudioEngine.getFreqData(t);
        window.AudioEngine.detectBeatOffline(data, t * 1000);
      }
      // Simulate 60fps updates for decay and particles during offline render
      for (let k = 0; k < 2; k++) {
        _updateDecays();
      }
    }

    const W = canvas.width;
    const H = canvas.height;
    ctx.save();

    // Beat: shake transform
    ctx.translate(beatShakeX, beatShakeY);

    // CSS filter for brightness/contrast/saturation + blur + invert + old-film + grayscale + glow-burst + basic overlays
    let isFilterCSS = (filterName === 'grayscale' || filterName === 'sepia' || filterName === 'blur');
    
    // Inject window.FilterConfig
    let fb = brightness, fc = contrast, fs = saturation;
    if (window.FilterConfig) {
      fb += window.FilterConfig.brightness;
      fc = (fc / 100) * window.FilterConfig.contrast;
      fs = (fs / 100) * window.FilterConfig.saturation;
    }

    if (fb !== 100 || fc !== 100 || fs !== 100 || beatBlurVal > 0.1 || beatInvert > 0.01 || beatOldFilm > 0.01 || beatGrayscale > 0.01 || beatGlowBurst > 0.01 || isFilterCSS) {
      let filterStr = '';
      
      let b = fb, c = fc, s = fs;
      if (beatGlowBurst > 0.01) b += beatGlowBurst * 100;
      if (beatOldFilm > 0.01) {
        filterStr += `sepia(${Math.round(beatOldFilm * 80)}%) `;
        s = Math.max(0, s - beatOldFilm * 50);
      }
      if (beatGrayscale > 0.01) {
        filterStr += `grayscale(${Math.round(beatGrayscale * 100)}%) `;
      }

      if (filterName === 'grayscale') filterStr += 'grayscale(100%) ';
      if (filterName === 'sepia') filterStr += 'sepia(100%) ';
      
      if (b !== 100 || c !== 100 || s !== 100) {
        filterStr += `brightness(${Math.round(b)}%) contrast(${Math.round(c)}%) saturate(${Math.round(s)}%) `;
      }
      
      let totalBlur = beatBlurVal;
      if (filterName === 'blur') totalBlur += (8 + Math.sin((t || (performance.now() / 1000))*2)*2);
      
      if (totalBlur > 0.1) {
        filterStr += `blur(${totalBlur.toFixed(1)}px) `;
      }
      
      if (beatInvert > 0.01) {
        filterStr += `invert(${Math.round(beatInvert * 100)}%) `;
      }
      ctx.filter = filterStr.trim() || 'none';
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
        const dist = beatChromatic * 40;
        
        // Red shift
        ctx.filter = 'sepia(1) hue-rotate(-60deg) saturate(4) brightness(1.2)';
        ctx.translate(-dist, beatChromatic * 10);
        drawMedia(W, H);
        
        // Cyan shift
        ctx.filter = 'sepia(1) hue-rotate(100deg) saturate(4) brightness(1.2)';
        ctx.translate(dist * 2, -beatChromatic * 20);
        drawMedia(W, H);
        
        ctx.restore();
        
        ctx.globalAlpha = Math.max(0, 1.0 - beatChromatic * 0.7);
        drawMedia(W, H);
        ctx.globalAlpha = 1.0;
      } else {
        drawMedia(W, H);
      }
      
      // Cinematic Light Leak (Glow Burst)
      if (beatGlowBurst > 0.05) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const lg = ctx.createRadialGradient(W*0.2, H*0.2, 0, W*0.3, H*0.3, W*1.5);
        lg.addColorStop(0, `rgba(255, 200, 150, ${beatGlowBurst * 0.8})`);
        lg.addColorStop(0.3, `rgba(255, 100, 50, ${beatGlowBurst * 0.4})`);
        lg.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = lg;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }
      
      // Old Film scratches
      if (beatOldFilm > 0.05) {
        if (getRand() < beatOldFilm) {
          ctx.fillStyle = `rgba(0,0,0,${beatOldFilm * 0.5})`;
          ctx.fillRect(getRand() * W, 0, 1 + getRand() * 3, H);
        }
      }
    } else {
      drawEmptyBg(W, H);
    }

    // Reset filter agar efek filter latar tidak terbawa ke efek overlay (seperti Glitch/VHS/Partikel)
    ctx.filter = 'none';

    // Apply filter overlays langsung setelah background agar tidak mengenai partikel/UI
    applyFilterOverlay(W, H);

    // Rain and Smoke Effects
    if (beatSmoke > 0) {
      ctx.save();
      const tSec = (t || (performance.now() / 1000));
      const smokeIntensity = Math.max(_smokeBase, beatSmoke);
      const puffs    = Math.round(5 + smokeIntensity * 8);
      const baseAlpha= 0.04 + smokeIntensity * 0.18;
      const blurPx   = Math.round(22 + smokeIntensity * 38);

      ctx.filter = `blur(${blurPx}px)`;
      for (let i = 0; i < puffs; i++) {
        // Gerak naik perlahan + ayunan lambat
        const driftY = ((i * 0.19 + tSec * (0.03 + i * 0.005)) % 1);
        const normY  = driftY < 0 ? driftY + 1 : driftY;
        const sx = ((i * 0.18 + 0.05 + Math.sin(tSec * 0.07 + i * 1.3) * 0.12) % 1) * W;
        const sy = (0.25 + normY * 0.8) * H;
        // Variasi ukuran deterministik (tanpa Math.random)
        const sizeMult = 0.55 + ((i * 17 + 3) % 10) / 10 * 0.9;
        const gray = Math.round(175 + smokeIntensity * 75);
        ctx.globalAlpha = baseAlpha * (0.5 + 0.5 * Math.sin(tSec * 0.25 + i * 0.8));
        ctx.fillStyle = `rgb(${gray},${gray},${gray})`;
        ctx.beginPath();
        ctx.arc(sx, sy, W * 0.18 * sizeMult, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    if (beatRain > 0) {
      ctx.save();
      const tSec = (t || (performance.now() / 1000));
      const rainIntensity = Math.max(_rainBase, beatRain);
      const rainCount = Math.round(50 + rainIntensity * 120);
      const rainLen   = 40 + rainIntensity * 70;
      const rainSpd   = 2.5 + rainIntensity * 3.5;
      const rainAngle = 18 * Math.PI / 180;  // miring 18° ke kanan
      const dx = Math.sin(rainAngle) * rainLen;
      const dy = Math.cos(rainAngle) * rainLen;

      // Latar langit hujan tipis
      ctx.fillStyle = `rgba(15, 40, 90, ${rainIntensity * 0.14})`;
      ctx.fillRect(0, 0, W, H);

      ctx.strokeStyle = `rgba(180, 220, 255, ${0.3 + rainIntensity * 0.55})`;
      ctx.lineWidth = 0.8 + rainIntensity * 0.9;
      ctx.beginPath();
      for (let i = 0; i < rainCount; i++) {
        const seed = i * 13.71;
        const rx = ((seed * 0.047 + tSec * rainSpd * 0.05) % 1.2 - 0.1) * W;
        const ry = ((seed * 0.031 + tSec * rainSpd * 0.4)  % 1) * H;
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx + dx, ry + dy);
      }
      ctx.stroke();
      ctx.restore();
    }

    // (Filter overlay dipindah ke atas agar hanya mengenai background)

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

    // Draw Overlay Bounding Box (Interaction)
    if ((isDraggingOverlay || isResizingOverlay || (hoverState && hoverTarget === 'overlay')) && !window.Encoder?.isEncoding) {
      const tgtId = isDraggingOverlay || isResizingOverlay || hoverTargetId;
      const ov = overlays.find(o => o.id === tgtId);
      if (ov) {
        ctx.save();
        ctx.strokeStyle = 'rgba(16, 185, 129, 0.8)';
        ctx.setLineDash([5, 5]);
        ctx.lineWidth = 2;
        const lx = ov.x * W, ly = ov.y * H, lw = ov.width * W, lh = ov.height * H;
        ctx.strokeRect(lx, ly, lw, lh);
        ctx.setLineDash([]);
        const hS = 10;
        ctx.fillStyle = '#10b981';
        ctx.fillRect(lx - hS/2, ly - hS/2, hS, hS);
        ctx.fillRect(lx + lw - hS/2, ly - hS/2, hS, hS);
        ctx.fillRect(lx - hS/2, ly + lh - hS/2, hS, hS);
        ctx.fillRect(lx + lw - hS/2, ly + lh - hS/2, hS, hS);
        ctx.restore();
        drawHelperLines(lx + lw/2, ly + lh/2, W, H);
      }
    }

    // ── Spectrum visualizer ──
    if (spectrumEnabled) {
      drawSpectrum(W, H, t);
    }

    // ── Text items ──
    textItems.forEach(item => drawTextItem(item, t, W, H));

    // ── Subtitle ──
    if (currentSubtitle) {
      drawSubtitle(currentSubtitle, W, H, t);
      
      // Subtitle Interaction Overlay
      if ((isDraggingSubtitle || isResizingSubtitle || (hoverState && hoverTarget === 'subtitle')) && !window.Encoder?.isEncoding) {
         const sRect = getSubtitlePixelRect();
         if (sRect) {
           ctx.save();
           ctx.translate(sRect.baseX, sRect.baseY);
           if (sRect.rotation) ctx.rotate(sRect.rotation * Math.PI / 180);
           
           const lx = sRect.x - sRect.baseX;
           const ly = sRect.y - sRect.baseY;

           ctx.strokeStyle = 'rgba(16, 185, 129, 0.8)'; // emerald green
           ctx.setLineDash([5, 5]);
           ctx.lineWidth = 2;
           ctx.strokeRect(lx, ly, sRect.w, sRect.h);
           ctx.setLineDash([]);
           const hS = 10;
           ctx.fillStyle = '#10b981';
           ctx.fillRect(lx - hS/2, ly - hS/2, hS, hS); 
           ctx.fillRect(lx + sRect.w - hS/2, ly - hS/2, hS, hS); 
           ctx.fillRect(lx - hS/2, ly + sRect.h - hS/2, hS, hS); 
           ctx.fillRect(lx + sRect.w - hS/2, ly + sRect.h - hS/2, hS, hS); 
           
           ctx.fillRect(lx - hS/2, ly + sRect.h/2 - hS/2, hS, hS);
           ctx.fillRect(lx + sRect.w - hS/2, ly + sRect.h/2 - hS/2, hS, hS);
           
           // Draw rotation handle
           ctx.beginPath();
           ctx.moveTo(lx + sRect.w/2, ly);
           ctx.lineTo(lx + sRect.w/2, ly - 30);
           ctx.stroke();
           ctx.beginPath();
           ctx.arc(lx + sRect.w/2, ly - 30, 5, 0, Math.PI*2);
           ctx.fill();
           ctx.stroke();

           ctx.restore();
           // Draw helper line from the un-rotated base center
           drawHelperLines(sRect.baseX, sRect.baseY - (sRect.h/2), W, H);
         }
      }
    }

    // ⭕ Circular Progress Ring
    if (window.ProgressRingConfig && window.ProgressRingConfig.enabled) {
      drawProgressRing(W, H, t);
    }

    // ── Logo / Watermark ──
    if (logoEnabled && logoItem) {
      drawLogo(W, H, t);

      // Draw Logo Bounding Box (Interaction)
      if ((isDraggingLogo || isResizingLogo || (hoverState && hoverTarget === 'logo')) && !window.Encoder?.isEncoding) {
         const baseSize = logoItem.size || 120;
         let lx, ly;
         if (logoItem.position === 'custom') {
           lx = (logoItem.customX || 0) * W;
           ly = (logoItem.customY || 0) * H;
         } else {
           [lx, ly] = SR_Utils.resolvePosition(logoItem.position || 'br', W, H, baseSize, baseSize);
         }
         ctx.save();
         ctx.strokeStyle = 'rgba(16, 185, 129, 0.8)';
         ctx.setLineDash([5, 5]);
         ctx.lineWidth = 2;
         ctx.strokeRect(lx, ly, baseSize, baseSize);
         ctx.setLineDash([]);
         const hS = 10;
         ctx.fillStyle = '#10b981';
         ctx.fillRect(lx - hS/2, ly - hS/2, hS, hS);
         ctx.fillRect(lx + baseSize - hS/2, ly - hS/2, hS, hS);
         ctx.fillRect(lx - hS/2, ly + baseSize - hS/2, hS, hS);
         ctx.fillRect(lx + baseSize - hS/2, ly + baseSize - hS/2, hS, hS);
         ctx.restore();
         drawHelperLines(lx + baseSize/2, ly + baseSize/2, W, H);
      }
    }

    // ── Playlist Visual ──
    if (window.PlaylistConfig && window.PlaylistConfig.active) {
      drawPlaylist(W, H, t);
      
      // Draw Playlist Bounding Box (Interaction)
      if ((isDraggingPlaylist || (hoverState && hoverTarget === 'playlist')) && !window.Encoder?.isEncoding) {
         const pRect = getPlaylistPixelRect();
         if (pRect) {
           ctx.save();
           ctx.strokeStyle = 'rgba(16, 185, 129, 0.8)';
           ctx.setLineDash([5, 5]);
           ctx.lineWidth = 2;
           ctx.strokeRect(pRect.x, pRect.y, pRect.w, pRect.h);
           ctx.restore();
         }
      }
    }

    // ── Particles (drawn last, on top) ──
    if (particlesEnabled) {
      drawParticles(W, H, t);
    }
  }

  function drawPlaylist(W, H, t) {
    if (!window.AudioEngine || !window.AudioEngine.audioBuffers) return;
    const buffers = window.AudioEngine.audioBuffers;
    if (buffers.length === 0) return;

    const conf = window.PlaylistConfig;
    const px = conf.x;
    const py = conf.y;
    
    let cumulative = 0;
    let activeIdx = 0;
    let trackProgress = 0;
    let trackDuration = 1;
    
    const currentTime = window.Encoder?.isEncoding ? t : window.AudioEngine.getCurrentTime();

    for (let i = 0; i < buffers.length; i++) {
      const dur = buffers[i].duration || 0;
      if (currentTime >= cumulative && currentTime < cumulative + dur) {
        activeIdx = i;
        trackDuration = dur;
        trackProgress = currentTime - cumulative;
        break;
      }
      cumulative += dur;
      if (i === buffers.length - 1 && currentTime >= cumulative) {
         activeIdx = i;
         trackDuration = dur;
         trackProgress = dur; // Finished
      }
    }

    ctx.save();
    ctx.textAlign = conf.align || 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${conf.fontSize}px ${conf.fontFamily || 'Inter'}, sans-serif`;

    let yOffset = py;
    const lineSpacing = conf.fontSize * 1.5;
    
    // Check style: 'album' (all tracks) or 'track' (only active)
    const itemsToDraw = (conf.style === 'track') ? [activeIdx] : buffers.map((_, i) => i);
    
    // Blink effect calculation
    const blinkAlpha = conf.blink ? (Math.sin(currentTime * Math.PI * 2) * 0.5 + 0.5) : 1;

    for (let i of itemsToDraw) {
      if (i < 0 || i >= buffers.length) continue;
      const name = buffers[i].name || `Audio Track ${i+1}`;
      const isActive = (i === activeIdx);
      
      ctx.globalAlpha = (isActive && conf.blink) ? blinkAlpha : 1;
      ctx.fillStyle = isActive ? conf.hlColor : conf.color;
      
      let textX = px;
      let iconX = px - conf.fontSize * 1.2;
      
      if (conf.align === 'center') {
         iconX = px - (ctx.measureText(name).width / 2) - conf.fontSize * 1.2;
      } else if (conf.align === 'right') {
         iconX = px - ctx.measureText(name).width - conf.fontSize * 1.2;
      }
      
      if (isActive) {
         ctx.shadowBlur = 10;
         ctx.shadowColor = conf.hlColor;
         const icon = conf.icon || '▶';
         ctx.textAlign = 'center';
         ctx.fillText(icon, iconX + conf.fontSize/2, yOffset);
         ctx.textAlign = conf.align || 'left';
      } else {
         ctx.shadowBlur = 0;
      }

      ctx.fillText(name, textX, yOffset);
      
      // Progress Bar
      if (isActive && conf.progressBar) {
         const barW = ctx.measureText(name).width;
         const barH = Math.max(2, conf.fontSize * 0.1);
         let barX = textX;
         if (conf.align === 'center') barX = textX - barW/2;
         if (conf.align === 'right') barX = textX - barW;
         
         ctx.shadowBlur = 0;
         ctx.fillStyle = 'rgba(255,255,255,0.2)';
         ctx.fillRect(barX, yOffset + conf.fontSize * 0.8, barW, barH);
         
         ctx.fillStyle = conf.hlColor;
         ctx.shadowBlur = 5;
         ctx.shadowColor = conf.hlColor;
         const pct = Math.min(1, Math.max(0, trackProgress / trackDuration));
         ctx.fillRect(barX, yOffset + conf.fontSize * 0.8, barW * pct, barH);
      }
      
      yOffset += lineSpacing;
    }
    
    ctx.restore();
    
    // 🎛️ POST-PROCESSING (Filter Config)
    if (window.FilterConfig) {
      const f = window.FilterConfig;
      
      // Warmth
      if (f.warmth !== 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'overlay';
        ctx.fillStyle = f.warmth > 0 ? `rgba(255, 120, 0, ${f.warmth / 200})` : `rgba(0, 150, 255, ${-f.warmth / 200})`;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }
      
      // Vignette
      if (f.vignette > 0) {
        ctx.save();
        const grad = ctx.createRadialGradient(W/2, H/2, Math.min(W,H)*0.4, W/2, H/2, Math.max(W,H)*0.8);
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(1, `rgba(0,0,0,${f.vignette / 100})`);
        ctx.fillStyle = grad;
        ctx.globalCompositeOperation = 'multiply';
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }

      // Fast Atmosphere Blur
      if (f.blur > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'copy';
        
        if (!window._mainBlurCanvas) {
           window._mainBlurCanvas = document.createElement('canvas');
           window._mainBlurCtx = window._mainBlurCanvas.getContext('2d');
        }
        
        // Optimize: scale down based on blur to boost speed. 
        // Max blur 50 -> scale 1/6 (~320x180), which blurs naturally via bilinear filtering
        const scale = 1 / (1 + (f.blur * 0.15)); 
        window._mainBlurCanvas.width = W * scale;
        window._mainBlurCanvas.height = H * scale;
        
        // Apply a small native blur to smooth out the pixels
        window._mainBlurCtx.filter = `blur(${f.blur * 0.1}px)`; 
        window._mainBlurCtx.drawImage(canvas, 0, 0, W * scale, H * scale);
        
        ctx.drawImage(window._mainBlurCanvas, 0, 0, W, H);
        ctx.restore();
      }
      
      // Glow / Bloom
      if (f.glow > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = f.glow / 100;
        
        if (!window._glowCanvas) {
           window._glowCanvas = document.createElement('canvas');
           window._glowCtx = window._glowCanvas.getContext('2d');
        }
        
        // Optimize: Downscale for fast blur
        const scale = 0.25; 
        window._glowCanvas.width = W * scale;
        window._glowCanvas.height = H * scale;
        
        window._glowCtx.filter = 'blur(4px)';
        window._glowCtx.drawImage(canvas, 0, 0, W * scale, H * scale);
        
        // Draw back scaled up
        ctx.drawImage(window._glowCanvas, 0, 0, W, H);
        ctx.restore();
      }
      
      // Film Grain
      if (f.grain > 0) {
         if (!window._filmGrainCanvas) {
            const gCanvas = document.createElement('canvas');
            gCanvas.width = 256; gCanvas.height = 256;
            const gCtx = gCanvas.getContext('2d');
            const imgData = gCtx.createImageData(256, 256);
            for(let i=0; i<imgData.data.length; i+=4) {
               const v = getRand() * 255;
               imgData.data[i] = imgData.data[i+1] = imgData.data[i+2] = v;
               imgData.data[i+3] = 40;
            }
            gCtx.putImageData(imgData, 0, 0);
            window._filmGrainCanvas = gCanvas;
            window._filmGrainPattern = ctx.createPattern(gCanvas, 'repeat');
         }
         ctx.save();
         ctx.translate(getRand() * 256, getRand() * 256);
         ctx.globalCompositeOperation = 'overlay';
         ctx.globalAlpha = f.grain / 100;
         ctx.fillStyle = window._filmGrainPattern;
         ctx.fillRect(-256, -256, W + 256, H + 256);
         ctx.restore();
      }
    }
  }

  function drawMedia(W, H) {
    if (slideshowEnabled && slideshowItems.length > 0) {
      // Logic for slideshow
      const t = currentTime;
      const totalSlides = slideshowItems.length;
      const totalDuration = totalSlides * slideshowDuration;
      // Loop slideshow if t > totalDuration, or just clamp? Just loop
      const activeT = t % totalDuration;
      const slideIndex = Math.floor(activeT / slideshowDuration);
      const nextIndex = (slideIndex + 1) % totalSlides;
      const timeInSlide = activeT % slideshowDuration;

      let alpha1 = 1;
      let alpha2 = 0;

      // Handle transition
      const fadeTime = Math.min(1.0, slideshowDuration / 2); // 1 sec fade max
      if (slideshowTransition === 'fade' && timeInSlide > slideshowDuration - fadeTime) {
        alpha2 = (timeInSlide - (slideshowDuration - fadeTime)) / fadeTime;
        alpha1 = 1 - alpha2;
      }

      const drawItem = (item, alpha) => {
        if (!item || !item.el || alpha <= 0) return;
        const el = item.el;
        if (item.type === 'video' && el.readyState >= 2) {
          // Sync video time if needed (simplified, assuming it loops or plays continuously)
          el.currentTime = t % (el.duration || 10);
        }
        ctx.globalAlpha = alpha;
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
        ctx.globalAlpha = 1;
      };

      drawItem(slideshowItems[slideIndex], alpha1);
      if (alpha2 > 0) {
        drawItem(slideshowItems[nextIndex], alpha2);
      }

    } else if (mediaSrc && mediaSrc.el) {
      const el = mediaSrc.el;
      if (mediaSrc.type === 'image') {
        if (!el.complete || !el.naturalWidth) {
          // Gambar belum termuat sepenuhnya, gambar langsung saja tanpa cache (atau fallback)
          try {
            ctx.drawImage(el, 0, 0, W, H);
          } catch(e) {}
        } else {
          if (!window._cachedBgCanvas || window._cachedBgImg !== el || window._cachedBgW !== W || window._cachedBgH !== H) {
            window._cachedBgCanvas = document.createElement('canvas');
            window._cachedBgCanvas.width = W; window._cachedBgCanvas.height = H;
            const bgCtx = window._cachedBgCanvas.getContext('2d', { alpha: false });
            try {
              const ew = el.naturalWidth;
              const eh = el.naturalHeight;
              const scale = Math.max(W / ew, H / eh);
              const sw = ew * scale;
              const sh = eh * scale;
              bgCtx.drawImage(el, (W - sw) / 2, (H - sh) / 2, sw, sh);
            } catch(e) {}
            window._cachedBgImg = el; window._cachedBgW = W; window._cachedBgH = H;
          }
          ctx.drawImage(window._cachedBgCanvas, 0, 0);
        }
      } else {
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
    }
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

  // Cache pattern offscreen untuk VHS agar tidak render ulang garis per frame
  let vhsPattern = null;
  function getVhsPattern() {
    if (vhsPattern) return vhsPattern;
    const off = document.createElement('canvas');
    off.width = 4; off.height = 4;
    const octx = off.getContext('2d', { willReadFrequently: true });
    octx.fillStyle = 'rgba(0,0,0,0.2)';
    octx.fillRect(0, 0, 4, 1); // 1px black line per 4px block
    vhsPattern = ctx.createPattern(off, 'repeat');
    return vhsPattern;
  }

  function applyFilterOverlay(W, H) {
    if (filterName === 'none' || filterName === 'grayscale' || filterName === 'sepia' || filterName === 'blur') return;
    const tSec = performance.now() / 1000;
    const filters = {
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
        ctx.save();
        ctx.globalCompositeOperation = 'overlay';
        const vg = ctx.createLinearGradient(0,0,W,H);
        vg.addColorStop(0,'rgba(200,0,200,0.08)');
        vg.addColorStop(1,'rgba(0,200,255,0.08)');
        ctx.fillStyle = vg;
        ctx.fillRect(0,0,W,H);
        ctx.restore();
      },
      'rgb-split': () => {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = 0.6;
        
        ctx.fillStyle = 'rgba(255,0,0,0.4)';
        ctx.fillRect(0,0,W,H);
        ctx.drawImage(canvas, 8, 0);
        
        ctx.globalCompositeOperation = 'multiply';
        ctx.fillStyle = 'rgba(0,255,255,0.4)';
        ctx.fillRect(0,0,W,H);
        ctx.drawImage(canvas, -8, 0);
        
        ctx.restore();
      },
      vhs: () => {
        ctx.save();
        // Shift colors
        ctx.globalCompositeOperation = 'screen';
        ctx.filter = 'sepia(0.5) hue-rotate(-20deg)';
        ctx.drawImage(canvas, 2 + getRand()*2, 0);
        ctx.filter = 'sepia(0.5) hue-rotate(20deg)';
        ctx.drawImage(canvas, -2 - getRand()*2, 0);
        
        // Fast Scanlines using Pattern
        ctx.globalCompositeOperation = 'multiply';
        ctx.fillStyle = getVhsPattern();
        ctx.fillRect(0, 0, W, H);
        
        // Noise band
        const bandY = (tSec * H * 0.3) % H;
        ctx.fillStyle = 'rgba(255,255,255,0.1)';
        ctx.fillRect(0, bandY, W, 20 + getRand()*40);
        
        ctx.restore();
      },
      glitch: () => {
        if (getRand() < 0.15) {
           const sliceY = Math.floor(getRand() * H);
           const sliceH = 10 + Math.floor(getRand() * 40);
           const sliceOffset = -20 + Math.floor(getRand() * 40);
           
           ctx.drawImage(canvas, 0, sliceY, W, sliceH, sliceOffset, sliceY, W, sliceH);
           
           if (getRand() < 0.5) {
             ctx.fillStyle = getRand() > 0.5 ? 'rgba(255,0,0,0.3)' : 'rgba(0,255,0,0.3)';
             ctx.fillRect(0, sliceY, W, sliceH);
           }
        }
      },
      'old-film': () => {
        // Constant Old Film
        ctx.save();
        ctx.fillStyle = `rgba(0,0,0,0.15)`;
        ctx.fillRect(0, 0, W, H);
        if (getRand() < 0.4) {
          ctx.fillStyle = `rgba(0,0,0,0.5)`;
          ctx.fillRect(getRand() * W, 0, 1 + getRand() * 3, H);
        }
        if (getRand() < 0.2) {
          ctx.fillStyle = `rgba(255,255,255,0.1)`;
          ctx.fillRect(getRand() * W, 0, 1 + getRand() * 2, H);
        }
        ctx.restore();
      },
      rain: () => {
        ctx.save();
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        for(let i=0; i<30; i++) {
          let rx = getRand() * W;
          let ry = getRand() * H;
          ctx.fillRect(rx, ry, 1, 10 + getRand()*20);
        }
        ctx.restore();
      },
      smoke: () => {
        ctx.save();
        ctx.fillStyle = 'rgba(255,255,255,0.03)';
        ctx.beginPath();
        for(let i=0; i<5; i++) {
          ctx.arc(getRand()*W, getRand()*H, 50 + getRand()*150, 0, Math.PI*2);
        }
        ctx.fill();
        ctx.restore();
      }
    };
    if (filters[filterName]) filters[filterName]();
  }

  // ── SPECTRUM ON CANVAS ────────────────────────────────────────
  function drawSpectrum(W, H, t) {
    const _t = t || (performance.now() / 1000);
    let _spectrumColor = spectrumColor === 'rainbow' ? 'hsl(' + Math.floor((_t * 100) % 360) + ', 100%, 60%)' : spectrumColor;
    let _spectrumColor2 = spectrumColor2 === 'rainbow' ? 'hsl(' + Math.floor(((_t * 100) + 60) % 360) + ', 100%, 60%)' : spectrumColor2;
    let data;
    if (window.AudioEngine) {
      const isEncoding = window.Encoder?.isEncoding;
      const hasAudioBuffers = (window.AudioEngine.audioBuffers?.length || 0) > 0;
      if (isEncoding || hasAudioBuffers) {
        const analysisTime = isEncoding ? t : (window.AudioEngine.getCurrentTime?.() ?? t);
        data = window.AudioEngine.getFreqData(analysisTime);
      } else {
        data = window.AudioEngine.getFreqData();
      }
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

    // Smoother interpolation for data
    if (!window._smoothedData || window._smoothedData.length !== data.length) {
      window._smoothedData = new Float32Array(data.length);
    }
    const smoothFactor = window.Encoder?.isEncoding ? 0.4 : 0.25;
    for (let i = 0; i < data.length; i++) {
      window._smoothedData[i] += (data[i] - window._smoothedData[i]) * smoothFactor;
    }
    const smoothed = window._smoothedData;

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

    // Gradien siap pakai untuk semua gaya spektrum
    const specGradV = ctx.createLinearGradient(0, sY + sH, 0, sY); // vertikal (bawah→atas)
    specGradV.addColorStop(0, _spectrumColor);
    specGradV.addColorStop(1, _spectrumColor2);
    const specGradH = ctx.createLinearGradient(sX, 0, sX + sW, 0); // horizontal (kiri→kanan)
    specGradH.addColorStop(0, _spectrumColor);
    specGradH.addColorStop(1, _spectrumColor2);

    if ((isDraggingSpectrum || isResizingSpectrum || (hoverState && hoverTarget === 'spectrum')) && spectrumEnabled && !window.Encoder?.isEncoding) {
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.8)';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 2;
      ctx.strokeRect(sX, sY, sW, sH);
      ctx.setLineDash([]);
      
      const hS = 10;
      ctx.fillStyle = '#10b981';
      ctx.fillRect(sX - hS/2, sY - hS/2, hS, hS); 
      ctx.fillRect(sX + sW - hS/2, sY - hS/2, hS, hS); 
      ctx.fillRect(sX - hS/2, sY + sH - hS/2, hS, hS); 
      ctx.fillRect(sX + sW - hS/2, sY + sH - hS/2, hS, hS); 
      drawHelperLines(sX + sW/2, sY + sH/2, W, H);
    }

    // Terapkan properti glow premium jika diaktifkan
    if (spectrumGlow) {
      ctx.shadowBlur = 15 + beatScale * 10; // Bloom intens meningkat saat beat
      ctx.shadowColor = _spectrumColor;
      ctx.globalCompositeOperation = 'screen'; // Blend mode layar untuk glow lebih terang
    }

    if (spectrumStyle === 'bars') {
      const barW = sW / barCount;
      ctx.strokeStyle = specGradV;
      ctx.lineWidth = Math.max(1, barW * 0.75); // Beri jarak antar bar
      ctx.lineCap = 'round'; // Ujung membulat yang premium
      ctx.globalAlpha = alpha;
      
      ctx.beginPath();
      for (let i = 0; i < barCount; i++) {
        const val = smoothed[i] / 255;
        const bH = Math.max(ctx.lineWidth, val * sH);
        const x = sX + i * barW + barW / 2;
        ctx.moveTo(x, sY + sH - ctx.lineWidth/2);
        ctx.lineTo(x, sY + sH - bH);
      }
      ctx.stroke();

    } else if (spectrumStyle === 'wave') {
      ctx.beginPath();
      ctx.strokeStyle = specGradH;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = alpha;
      
      const sliceW = sW / smoothed.length;
      for (let i = 0; i < smoothed.length; i++) {
        const amp = (smoothed[i] / 255) * sH;
        const y = sY + sH - amp;
        
        // Kontrol kurva bezier halus
        if (i === 0) {
          ctx.moveTo(sX, y);
        } else {
          const prevAmp = (smoothed[i-1] / 255) * sH;
          const prevY = sY + sH - prevAmp;
          const xc = sX + (i - 0.5) * sliceW;
          const yc = (prevY + y) / 2;
          ctx.quadraticCurveTo(sX + (i-1)*sliceW, prevY, xc, yc);
        }
      }
      // Garis menuju ujung akhir
      ctx.lineTo(sX + (smoothed.length-1)*sliceW, sY + sH - (smoothed[smoothed.length-1]/255)*sH);
      ctx.stroke();

    } else if (spectrumStyle === 'circle') {
      const cx = sX + sW/2, cy = sY + sH/2;
      const baseR = Math.min(sW, sH) * 0.2;
      const gradR = ctx.createRadialGradient(cx, cy, baseR, cx, cy, baseR + sH*0.4);
      gradR.addColorStop(0, _spectrumColor);
      gradR.addColorStop(1, _spectrumColor2);
      
      ctx.strokeStyle = gradR;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.globalAlpha = alpha;
      
      ctx.beginPath();
      for (let i = 0; i <= 128; i++) {
        // Mirrored circle
        const angle1 = (i / 128) * Math.PI - Math.PI / 2;
        const angle2 = (-i / 128) * Math.PI - Math.PI / 2;
        const val = (smoothed[Math.floor(i * smoothed.length / 128)] || 0) / 255;
        const len = val * sH * 0.4;
        
        // Right side
        ctx.moveTo(cx + Math.cos(angle1)*baseR, cy + Math.sin(angle1)*baseR);
        ctx.lineTo(cx + Math.cos(angle1)*(baseR+len), cy + Math.sin(angle1)*(baseR+len));
        // Left side
        ctx.moveTo(cx + Math.cos(angle2)*baseR, cy + Math.sin(angle2)*baseR);
        ctx.lineTo(cx + Math.cos(angle2)*(baseR+len), cy + Math.sin(angle2)*(baseR+len));
      }
      ctx.stroke();

    } else if (spectrumStyle === 'mirror') {
      const barW = sW / barCount;
      const half = sY + sH / 2;
      const grad = ctx.createLinearGradient(0, sY, 0, sY + sH);
      grad.addColorStop(0, _spectrumColor);
      grad.addColorStop(0.5, _spectrumColor2);
      grad.addColorStop(1, _spectrumColor);
      
      ctx.strokeStyle = grad;
      ctx.lineWidth = Math.max(1, barW * 0.75);
      ctx.lineCap = 'round';
      ctx.globalAlpha = alpha;

      ctx.beginPath();
      for (let i = 0; i < barCount; i++) {
        const val = smoothed[i] / 255;
        const bH = Math.max(ctx.lineWidth/2, val * (sH/2));
        const x = sX + i * barW + barW/2;
        ctx.moveTo(x, half - bH);
        ctx.lineTo(x, half + bH);
      }
      ctx.stroke();

    } else if (spectrumStyle === 'dots') {
      const dotRadius = Math.max(2, (sW / barCount) * 0.4);
      const gap = sW / barCount;
      ctx.fillStyle = specGradV;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 10; ctx.shadowColor = _spectrumColor; }
      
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
      ctx.strokeStyle = specGradV;
      ctx.lineWidth = Math.max(1, gap * 0.3);
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 8; ctx.shadowColor = _spectrumColor; }
      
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
      const sliceW = sW / data.length;
      ctx.lineWidth = 2;
      ctx.globalAlpha = alpha;
      // Wave 1 (atas): warna 1
      ctx.beginPath();
      ctx.strokeStyle = _spectrumColor;
      if (spectrumGlow) { ctx.shadowBlur = 10; ctx.shadowColor = _spectrumColor; }
      for (let i = 0; i < data.length; i++) {
        const amp = (data[i] / 255) * (sH / 2);
        const y = sY + sH/2 - amp;
        if (i === 0) ctx.moveTo(sX, y); else ctx.lineTo(sX + i * sliceW, y);
      }
      ctx.stroke();
      // Wave 2 (bawah): warna 2
      ctx.beginPath();
      ctx.strokeStyle = _spectrumColor2;
      if (spectrumGlow) ctx.shadowColor = _spectrumColor2;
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
      ctx.fillStyle = specGradV;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 6; ctx.shadowColor = _spectrumColor; }
      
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
      ctx.strokeStyle = specGradV;
      ctx.lineWidth = 2;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 6; ctx.shadowColor = _spectrumColor; }
      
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
      ctx.fillStyle = specGradV;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 8; ctx.shadowColor = _spectrumColor; }
      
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
      ctx.strokeStyle = specGradV;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 10; ctx.shadowColor = _spectrumColor; }
      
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
      
      ctx.fillStyle = specGradV;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 30; ctx.shadowColor = _spectrumColor; }
      
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;

    } else if (spectrumStyle === 'curves') {
      ctx.beginPath();
      ctx.strokeStyle = specGradH;
      ctx.lineWidth = 3;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 14; ctx.shadowColor = _spectrumColor; }
      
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
      
      ctx.strokeStyle = specGradV;
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 20; ctx.shadowColor = _spectrumColor; }
      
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
      ctx.fillStyle = specGradV;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 8; ctx.shadowColor = _spectrumColor; }
      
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
      ctx.strokeStyle = specGradH;
      ctx.lineWidth = 3;
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 10; ctx.shadowColor = _spectrumColor; }
      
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
    } else if (spectrumStyle === '3d-blocks') {
      const barW = sW / barCount;
      const spacing = barW * 0.2;
      const actualW = barW - spacing;
      
      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 10; ctx.shadowColor = _spectrumColor; }
      
      const depth = Math.min(15, actualW * 0.8);
      
      for (let i = 0; i < barCount; i++) {
        const val = data[i] / 255;
        const bH = val * sH;
        if (bH < 2) continue;
        
        const x = sX + i * barW + spacing/2;
        const y = sY + sH - bH;
        
        // Front face
        ctx.fillStyle = specGradV;
        ctx.fillRect(x, y, actualW, bH);
        
        // Top face
        ctx.fillStyle = _spectrumColor2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + depth, y - depth);
        ctx.lineTo(x + actualW + depth, y - depth);
        ctx.lineTo(x + actualW, y);
        ctx.closePath();
        ctx.fill();
        
        // Right face
        ctx.fillStyle = _spectrumColor;
        ctx.globalAlpha = alpha * 0.7;
        ctx.beginPath();
        ctx.moveTo(x + actualW, y);
        ctx.lineTo(x + actualW + depth, y - depth);
        ctx.lineTo(x + actualW + depth, y + bH - depth);
        ctx.lineTo(x + actualW, y + bH);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = alpha;
      }
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
    } else if (['galaxy-dust', 'fireworks', 'comet-storm', 'waterdrop', 'bubbles'].includes(spectrumStyle)) {
      if (!window._spectrumParticles || window._prevSpectrumStyle !== spectrumStyle) {
        window._spectrumParticles = [];
        window._prevSpectrumStyle = spectrumStyle;
      }
      let particles = window._spectrumParticles;
      
      let sumBass = 0;
      for (let i = 0; i < 5; i++) sumBass += data[i];
      const bassBeat = sumBass / (5 * 255);
      
      if (spectrumStyle === 'galaxy-dust') {
         if (getRand() < 0.5 + bassBeat) {
            particles.push({ x: sX + getRand() * sW, y: sY + getRand() * sH, vx: (getRand() - 0.5) * 2, vy: (getRand() - 0.5) * 2, life: 1, r: getRand() * 3 + bassBeat * 5 });
         }
      } else if (spectrumStyle === 'fireworks') {
         if (bassBeat > 0.8 && getRand() < 0.2) {
            const fwX = sX + getRand() * sW;
            const fwY = sY + sH;
            for(let i=0; i<25; i++) {
               const angle = getRand() * Math.PI * 2;
               const speed = getRand() * 8 + 2;
               particles.push({ x: fwX, y: fwY, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 6, life: 1, r: getRand() * 2 + 1 });
            }
         }
      } else if (spectrumStyle === 'comet-storm') {
         if (getRand() < 0.2 + bassBeat*0.5) {
            particles.push({ x: sX + getRand() * sW + sW/2, y: sY - 50, vx: - (getRand() * 10 + 5), vy: getRand() * 10 + 5, life: 1, r: getRand() * 3 + 1 });
         }
      } else if (spectrumStyle === 'waterdrop') {
         if (getRand() < 0.1 + bassBeat*0.3) {
            particles.push({ x: sX + getRand() * sW, y: sY - 20, vx: 0, vy: getRand() * 3 + 2, life: 1, r: getRand() * 3 + 2, drop: true });
         }
      } else if (spectrumStyle === 'bubbles') {
         if (getRand() < 0.3 + bassBeat*0.4) {
            particles.push({ x: sX + getRand() * sW, y: sY + sH + 20, vx: (getRand() - 0.5) * 1, vy: - (getRand() * 3 + 1 + bassBeat*4), life: 1, r: getRand() * 6 + 2 + bassBeat*12 });
         }
      }

      ctx.globalAlpha = alpha;
      if (spectrumGlow) { ctx.shadowBlur = 15; ctx.shadowColor = _spectrumColor; }
      
      const newParticles = [];
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        
        if (spectrumStyle === 'galaxy-dust') {
           p.life -= 0.01;
           ctx.fillStyle = specGradV;
           ctx.globalAlpha = p.life * alpha;
           ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI*2); ctx.fill();
        } else if (spectrumStyle === 'fireworks') {
           p.vy += 0.15; // gravity
           p.life -= 0.015;
           ctx.fillStyle = _spectrumColor;
           ctx.globalAlpha = p.life * alpha;
           ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI*2); ctx.fill();
        } else if (spectrumStyle === 'comet-storm') {
           p.life -= 0.005;
           ctx.strokeStyle = specGradH;
           ctx.globalAlpha = p.life * alpha;
           ctx.lineWidth = p.r;
           ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx*4, p.y - p.vy*4); ctx.stroke();
        } else if (spectrumStyle === 'waterdrop') {
           if (p.drop) {
              p.vy += 0.15;
              if (p.y > sY + sH - p.r) {
                 p.drop = false; p.y = sY + sH - p.r; p.vx = 0; p.vy = 0; p.r = 1; p.life = 1;
              }
              ctx.fillStyle = _spectrumColor2;
              ctx.globalAlpha = alpha;
              ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI*2); ctx.fill();
           } else {
              p.r += 2 + bassBeat*3;
              p.life -= 0.02;
              ctx.strokeStyle = _spectrumColor2;
              ctx.globalAlpha = p.life * alpha;
              ctx.lineWidth = 2;
              ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI*2); ctx.stroke();
           }
        } else if (spectrumStyle === 'bubbles') {
           p.life -= 0.005;
           p.x += Math.sin(p.y * 0.05) * 1.5;
           ctx.strokeStyle = _spectrumColor;
           ctx.globalAlpha = p.life * alpha;
           ctx.lineWidth = 1.5;
           ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI*2); ctx.stroke();
           ctx.beginPath(); ctx.arc(p.x - p.r*0.3, p.y - p.r*0.3, p.r*0.2, 0, Math.PI*2); 
           ctx.fillStyle = `rgba(255,255,255,${p.life * 0.5 * alpha})`; ctx.fill();
        }
        
        if (p.life > 0 && p.x >= -100 && p.x <= W+100 && p.y >= -100 && p.y <= H+100) {
           newParticles.push(p);
        }
      }
      window._spectrumParticles = newParticles;
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
    }

    ctx.restore();
  }

  // ── EXTERNAL SETTERS ──────────────────────────────────────────

  function setFilter(name) {
    filterName = name;
  }
  
  function setAdjustments(b, c, s) {
    brightness = b;
    contrast = c;
    saturation = s;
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
      // BUG-M05 FIX: Jangan restore transform sebelum draw.
      // Scale disimpan untuk diterapkan di ctx.save() utama di bawah.
      ctx.save();
      const zoomS = 0.5 + (age / 0.4) * 0.5;
      ctx.translate(tx, ty);
      ctx.scale(zoomS, zoomS);
      ctx.translate(-tx, -ty);
      // ctx.save()/ctx.restore() luar tetap berjalan — restore di akhir fungsi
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
    // BUG-M05 FIX: Restore transform zoom jika diterapkan
    if (animIn === 'zoom' && age < 0.4) {
      ctx.restore();
    }
  }

  // ── OVERLAY ITEMS ─────────────────────────────────────────────
  function drawOverlayItem(ov, t, W, H) {
    if (!ov.visible || !ov.el) return;
    if (ov.startTime && t < ov.startTime) return;
    if (ov.endTime && ov.endTime > 0 && t > ov.endTime) return;
    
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
  function drawSubtitle(subPayload, W, H) {
    if (subPayload.active === false) return;
    // Dukung format lama (sub tunggal) atau payload baru (multi-baris)
    const text = subPayload.activeSub?.text || subPayload.text;
    const currentSubsList = subPayload.allSubs || (text ? [subPayload] : []);
    
    if (currentSubsList.length === 0) return;
    
    const { style, size, strokeColor, transformMode, align, currentTime, offsetX, offsetY } = subPayload;
    const _t = subPayload.currentTime || (performance.now() / 1000);
    const color = subPayload.color === 'rainbow' ? 'hsl(' + Math.floor((_t * 100) % 360) + ', 100%, 60%)' : subPayload.color;
    const highlightColor = subPayload.highlightColor === 'rainbow' ? 'hsl(' + Math.floor(((_t * 100) + 60) % 360) + ', 100%, 60%)' : subPayload.highlightColor;

    const fontSize = size || 36;
    
    // Cari index lirik yang sedang aktif (atau baru saja selesai)
    let activeIdx = currentSubsList.findIndex(s => currentTime >= s.start && currentTime <= s.end);
    if (activeIdx === -1 && currentSubsList.length > 0) {
      if (transformMode === 'normal') {
        if (text) activeIdx = currentSubsList.indexOf(subPayload); // fallback old
        else return; // tidak ada lirik aktif di mode normal
      } else {
        activeIdx = currentSubsList.findIndex(s => s.start > currentTime) - 1;
        if (activeIdx < 0 && currentTime < currentSubsList[0].start) activeIdx = 0;
        else if (activeIdx < 0 || activeIdx >= currentSubsList.length) activeIdx = currentSubsList.length - 1;
      }
    }
    if (activeIdx === -1) activeIdx = 0;
    
    ctx.save();

    // 1. Base X berdasarkan alignment (Titik tumpu / Pivot X)
    let baseX = W / 2;
    let alignVal = align || 'center';
    let padX = fontSize * 1.5;
    if (alignVal === 'left') baseX = padX;
    if (alignVal === 'right') baseX = W - padX;

    // 2. Base Y (kalkulasi offset otomatis di draw)
    // Jika scrolling, base Y ditaruh di tengah layar (H/2), jika normal ditaruh di H - fontSize
    const isScrolling = transformMode === 'scroll-up';
    let baseY = isScrolling ? (H / 2) : (H - fontSize);

    // 3. Setup Transformasi Origin dengan Offset Bebas
    ctx.translate(baseX + (offsetX || 0), baseY + (offsetY || 0));
    if (subPayload.rotation) {
      ctx.rotate((subPayload.rotation * Math.PI) / 180);
    }
    
    if (subPayload.skewX) {
      // Miring 3D (Skew X)
      ctx.transform(1, 0, Math.tan((subPayload.skewX * Math.PI) / 180), 1, 0, 0);
    }
    
    if (isScrolling) {
      ctx.transform(1, 0, 0, 1.2, 0, 0); 
    }

    const fontName = subPayload.font || 'Inter';
    const fontStyle = `${subPayload.isItalic ? 'italic ' : ''}${subPayload.isBold ? 'bold ' : 'normal '}`;
    ctx.font = `${fontStyle}${fontSize}px "${fontName}", sans-serif`;
    ctx.textAlign = alignVal;
    ctx.textBaseline = 'bottom';
    const pad = fontSize * 0.3;

    // Helper untuk menggambar teks (dengan dukungan otomatis bungkus / word-wrap)
    function renderLine(lineText, offsetY, alpha, isActive = false, progress = 0) {
      ctx.globalAlpha = alpha;
      let localX = 0; 
      let localY = offsetY; 
      
      let maxWidth = W * 0.85;
      if (alignVal === 'left' || alignVal === 'right') maxWidth = W - (fontSize * 3);
      
      const words = lineText.split(' ');
      const lines = [];
      let currentLine = words[0] || '';
      for (let i = 1; i < words.length; i++) {
        const word = words[i];
        const width = ctx.measureText(currentLine + " " + word).width;
        if (width < maxWidth) {
          currentLine += " " + word;
        } else {
          lines.push(currentLine);
          currentLine = word;
        }
      }
      if (currentLine) lines.push(currentLine);
      if (lines.length === 0) return;
      
      const totalChars = lines.join('').length;
      
      ctx.save();
      let scale = isActive ? 1.1 : 0.95;
      ctx.translate(localX, localY);
      ctx.scale(scale, scale);
      
      let baseColor = color || '#FFD700'; 
      const lineH = fontSize * 1.4;
      
      const totalHeight = lines.length * lineH;
      let startY = -(totalHeight / 2) + lineH / 2;
      
      let charAccum = 0;
      
      for (let i = 0; i < lines.length; i++) {
        const textStr = lines[i];
        const metrics = ctx.measureText(textStr);
        let drawX = 0;
        let drawY = startY + (i * lineH);
        let dRectX = alignVal === 'center' ? -metrics.width/2 : (alignVal === 'right' ? -metrics.width : 0);
        
        // Kalkulasi progres karaoke/typewriter khusus untuk baris ini
        const lineStartProgress = charAccum / totalChars;
        const lineEndProgress = (charAccum + textStr.length) / totalChars;
        let lineProgress = 0;
        if (progress >= lineEndProgress) lineProgress = 1;
        else if (progress > lineStartProgress) {
          lineProgress = (progress - lineStartProgress) / (lineEndProgress - lineStartProgress);
        }
        charAccum += textStr.length;

        const isTypewriter = transformMode === 'typewriter' && isActive;
        
        if (isTypewriter) {
           ctx.save();
           ctx.beginPath();
           let fillWidth = metrics.width * lineProgress;
           ctx.rect(dRectX, drawY - fontSize * 1.5, fillWidth, fontSize * 2);
           ctx.clip();
        }

        if (style === 'box' || style === 'box-blur') {
          ctx.fillStyle = style === 'box-blur' ? `rgba(0,0,0,${0.65 * alpha})` : `rgba(0,0,0,${0.82 * alpha})`;
          ctx.fillRect(dRectX - pad, drawY - fontSize - pad/2, metrics.width + pad*2, fontSize + pad);
        }

        ctx.shadowBlur = isActive ? 12 : 6;
        ctx.shadowColor = `rgba(0,0,0,${alpha})`;
        ctx.shadowOffsetX = 2;
        ctx.shadowOffsetY = 2;

        if (style === 'outline' || style === 'normal' || !style) {
          ctx.strokeStyle = strokeColor || 'black';
          ctx.lineWidth = style === 'outline' ? fontSize * 0.15 : fontSize * 0.06;
          ctx.lineJoin = 'round';
          ctx.strokeText(textStr, drawX, drawY);
        } else if (style === '3d') {
          const depth = Math.max(3, Math.floor(fontSize * 0.12));
          const sColor = strokeColor || '#000000';
          ctx.fillStyle = sColor;
          ctx.shadowBlur = 0; 
          ctx.shadowColor = 'transparent';
          ctx.shadowOffsetX = 0;
          ctx.shadowOffsetY = 0;
          // Optimasi: step by 2 untuk mengurangi draw calls drastis
          for (let d = depth; d > 0; d -= 2) {
            ctx.fillText(textStr, drawX - d, drawY + d);
          }
          ctx.strokeStyle = sColor;
          ctx.lineWidth = fontSize * 0.05;
          ctx.strokeText(textStr, drawX, drawY);
        }

        if (isActive) {
          if (!isTypewriter) {
            ctx.fillStyle = 'rgba(255,255,255,0.4)';
            ctx.fillText(textStr, drawX, drawY);
          }
          
          if (lineProgress > 0) {
            ctx.save();
            if (!isTypewriter) {
               ctx.beginPath();
               let fillWidth = metrics.width * lineProgress;
               ctx.rect(dRectX, drawY - fontSize * 1.5, fillWidth, fontSize * 2);
               ctx.clip();
            }
            
            ctx.shadowBlur = 20;
            ctx.shadowColor = baseColor;
            ctx.fillStyle = baseColor;
            ctx.fillText(textStr, drawX, drawY);
            ctx.restore();
          }
        } else {
          // BUG FIX: Draw front face using baseColor when not active (e.g. karaoke off)
          ctx.fillStyle = baseColor;
          ctx.fillText(textStr, drawX, drawY);
        }
        
        if (isTypewriter) {
           ctx.restore(); // end clip
        }
      }
      
      ctx.restore();
    }

    if (!isScrolling) {
      if (text) {
         let p = 0;
         let alpha = 1;
         let offsetY = 0;
         let localScale = 1;
         
         if (currentSubsList.length > 0) {
            let item = currentSubsList[activeIdx];
            if (item) {
               p = (currentTime - item.start) / (item.end - item.start);
               p = Math.max(0, Math.min(1, p));
               
               if (transformMode === 'fade') {
                 if (p < 0.15) alpha = p / 0.15;
                 else if (p > 0.85) alpha = (1 - p) / 0.15;
               } else if (transformMode === 'slide-up') {
                 if (p < 0.15) { alpha = p / 0.15; offsetY = (1 - p/0.15) * 50; }
                 else if (p > 0.85) { alpha = (1 - p) / 0.15; offsetY = - ((p-0.85)/0.15) * 50; }
               } else if (transformMode === 'slide-down') {
                 if (p < 0.15) { alpha = p / 0.15; offsetY = -(1 - p/0.15) * 50; }
                 else if (p > 0.85) { alpha = (1 - p) / 0.15; offsetY = ((p-0.85)/0.15) * 50; }
               } else if (transformMode === 'pop') {
                 if (p < 0.1) { alpha = p / 0.1; localScale = 0.5 + (p/0.1)*0.5; }
                 else if (p > 0.9) { alpha = (1 - p) / 0.1; localScale = 1 + ((p-0.9)/0.1)*0.2; }
               } else if (transformMode === 'pulse') {
                 localScale = 1 + Math.sin(p * Math.PI * 6) * 0.05;
               } else if (transformMode === 'bounce') {
                 offsetY = -Math.abs(Math.sin(p * Math.PI * 8)) * 15;
               }
            }
         }
         
         ctx.save();
         if (localScale !== 1) {
            ctx.scale(localScale, localScale);
         }
         
         renderLine(text, offsetY, alpha, true, p);
         ctx.restore();
      }
    } else {
      // SCROLLING MODE: Multi-baris
      let currentFractionalIndex = 0;
      
      let idx = currentSubsList.findIndex(s => s.start > currentTime) - 1;
      if (idx < 0) {
        const first = currentSubsList[0];
        let p = (first && first.start > 0) ? (currentTime / first.start) : 1;
        currentFractionalIndex = -1 + Math.max(0, Math.min(p, 1));
      } else {
        const item = currentSubsList[idx];
        if (currentTime <= item.end) {
           let p = (currentTime - item.start) / (item.end - item.start);
           currentFractionalIndex = idx + p * 0.5;
        } else {
           const nextItem = currentSubsList[idx+1];
           if (nextItem) {
             let gap = nextItem.start - item.end;
             let p = (currentTime - item.end) / gap;
             currentFractionalIndex = idx + 0.5 + p * 0.5;
           } else {
             currentFractionalIndex = idx + 0.5;
           }
        }
      }

      // Jarak antar baris diperlebar sedikit karena efek scale
      const lineSpacing = fontSize * 1.8;

      let centerIdx = Math.round(currentFractionalIndex);
      for (let i = centerIdx - 3; i <= centerIdx + 3; i++) {
        if (i < 0 || i >= currentSubsList.length) continue;
        const lineItem = currentSubsList[i];
        
        let offsetY = (i - currentFractionalIndex) * lineSpacing;
        
        let dist = Math.abs(offsetY);
        let alpha = 1 - (dist / (lineSpacing * 2.5));
        if (alpha < 0) alpha = 0;
        if (alpha > 1) alpha = 1;

        if (alpha > 0) {
           let isLineActive = (i === centerIdx && currentTime >= lineItem.start && currentTime <= lineItem.end);
           let progress = 0;
           if (isLineActive) {
             progress = (currentTime - lineItem.start) / (lineItem.end - lineItem.start);
             progress = Math.max(0, Math.min(1, progress));
           } else if (currentTime > lineItem.end) {
             progress = 1; // Sudah lewat
           }
           
           renderLine(lineItem.text, offsetY, alpha, isLineActive, progress);
        }
      }
    }

    ctx.restore();
  }

  // ── LOGO ─────────────────────────────────────────────────────
  let logoAnimMode = 'none';
  let logoAnimSpeed = 30;

  function setLogoAnim(mode, speed) {
    logoAnimMode = mode;
    logoAnimSpeed = speed;
  }
  function drawProgressRing(W, H, t) {
    const conf = window.ProgressRingConfig;
    if (!conf || !conf.enabled) return;

    let progress = 0;
    if (window.AudioEngine && window.AudioEngine.getTotalDuration) {
      const dur = window.AudioEngine.getTotalDuration();
      if (dur > 0) {
         progress = Math.min(1, Math.max(0, t / dur));
      }
    }

    ctx.save();
    let cx = W / 2;
    if (logoEnabled && logoItem) {
      cx = (logoItem.customX !== undefined) ? logoItem.customX : W / 2;
    }

    const cy = (conf.posY / 100) * H;
    const r = conf.radius;

    // Draw background track
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, 2 * Math.PI);
    ctx.lineWidth = conf.thickness;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.stroke();

    // Draw progress arc
    if (progress > 0) {
      ctx.beginPath();
      const startAngle = -Math.PI / 2;
      const endAngle = startAngle + (progress * 2 * Math.PI);
      ctx.arc(cx, cy, r, startAngle, endAngle);
      ctx.lineWidth = conf.thickness;
      ctx.strokeStyle = conf.color;
      ctx.lineCap = 'round';
      ctx.shadowColor = conf.color;
      ctx.shadowBlur = 15;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawLogo(W, H, t) {
    if (!logoItem?.img) return;
    
    if (logoItem.startTime && t < logoItem.startTime) return;
    if (logoItem.endTime && logoItem.endTime > 0 && t > logoItem.endTime) return;

    // Continuous animation calculations
    let animScale = 1;
    let animRot = 0;
    
    if (logoAnimMode === 'pulse') {
      const spd = logoAnimSpeed / 20;
      animScale = 1 + 0.1 * Math.sin(t * spd);
    } else if (logoAnimMode === 'rotate') {
      const spd = logoAnimSpeed;
      animRot = (t * spd) % 360;
    }

    const baseSize = (logoItem.size || 120);
    const size = baseSize * logoScale * animScale;
    let lx, ly;
    if (logoItem.position === 'custom') {
      lx = (logoItem.customX || 0) * W;
      ly = (logoItem.customY || 0) * H;
    } else {
      [lx, ly] = SR_Utils.resolvePosition(logoItem.position || 'br', W, H, baseSize, baseSize);
    }

    ctx.save();
    ctx.globalAlpha = (logoItem.opacity || 80) / 100;

    const ox = lx + baseSize/2 + (logoItem._shakeX || 0);
    const oy = ly + baseSize/2;

    if (logoGlow > 0) {
      ctx.shadowBlur = logoGlow;
      ctx.shadowColor = '#7C3AED';
    }

    ctx.translate(ox, oy);
    if (logoRotation !== 0 || animRot !== 0) {
      ctx.rotate(((logoRotation + animRot) * Math.PI) / 180);
    }
    ctx.translate(-size/2, -size/2);
    ctx.drawImage(logoItem.img, 0, 0, size, size);
    ctx.shadowBlur = 0;
    if (logoItem._shakeX) logoItem._shakeX *= 0.8;
    ctx.restore();
  }

  // ── SETTERS ───────────────────────────────────────────────────
  // BUG-A+C FIX: Tambah parameter color2 — sebelumnya semua arg setelah color geser 1 posisi
  function setSpectrumEnabled(v, style, color, color2, pos, height, opacity, glow) {
    spectrumEnabled = v;
    if (style !== undefined)   spectrumStyle    = style;
    if (color !== undefined)   spectrumColor    = color;
    if (color2 !== undefined)  spectrumColor2   = color2;
    if (pos !== undefined)     spectrumPosition = pos;
    if (height !== undefined)  spectrumHeight   = height / 100;
    if (opacity !== undefined) spectrumOpacity  = opacity / 100;
    if (glow !== undefined)    spectrumGlow     = glow;
  }
  function setBeatBg(enabled, effect) {
    beatBgEnabled = enabled;
    if (effect) beatBgEffect = effect;

    // Set/reset persistent base level untuk rain & smoke
    _rainBase  = (enabled && beatBgEffect === 'rain')  ? 0.42 : 0;
    _smokeBase = (enabled && beatBgEffect === 'smoke') ? 0.36 : 0;
    // Pastikan nilai sekarang tidak di bawah base
    if (_rainBase  > 0 && beatRain  < _rainBase)  beatRain  = _rainBase;
    if (_smokeBase > 0 && beatSmoke < _smokeBase) beatSmoke = _smokeBase;

    // Demo interval — fire simulated beats so effect visible without audio
    if (enabled) {
      if (!beatDemoInterval) {
        beatDemoInterval = setInterval(() => {
          const isAudioPlaying = window.AudioEngine?.isPlaying;
          if (!isAudioPlaying) {
            onBeatHit({ normalized: 0.55 + getRand() * 0.45 });
          }
        }, 550);
      }
    } else {
      clearInterval(beatDemoInterval);
      beatDemoInterval = null;
      _rainBase = 0; _smokeBase = 0; // Matikan persistent level
      beatScale = 1.0; beatFlash = 0; beatShakeX = 0; beatShakeY = 0;
      beatColorShift = 0; beatBlurVal = 0; beatVignette = 0; beatInvert = 0; beatChromatic = 0;
      beatOldFilm = 0; beatGrayscale = 0; beatGlowBurst = 0; beatRain = 0; beatSmoke = 0;
    }
  }

  function resetEffectsState() {
    beatScale = 1.0; beatFlash = 0; beatShakeX = 0; beatShakeY = 0;
    beatColorShift = 0; beatBlurVal = 0; beatVignette = 0; beatInvert = 0; beatChromatic = 0;
    beatOldFilm = 0; beatGrayscale = 0; beatGlowBurst = 0;
    beatRain = _rainBase; beatSmoke = _smokeBase;
    logoScale = 1.0; logoGlow = 0;
    if (particlesEnabled) {
      initParticles(); // Reset particles positions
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
  function setCurrentTime(t) { 
    currentTime = t; 
    if (!playing) drawFrame(t);
  }
  function setLogoBeatReactive(v, effect) { logoBeatReactive = v; logoBeatEffect = effect || logoBeatEffect; }
  // BUG-D FIX: setFilter dan setAdjustments tidak pernah diekspor — filter & slider tidak berfungsi
  function setFilter(name) { filterName = name || 'none'; }
  function setAdjustments(b, c, s) {
    brightness  = isFinite(b) ? b : 100;
    contrast    = isFinite(c) ? c : 100;
    saturation  = isFinite(s) ? s : 100;
  }

  // ── PARTICLE SYSTEM ───────────────────────────────────────────
  function createParticle(W, H, burst, overrideType) {
    const type = overrideType || particleConfig.type;
    let x = burst ? W * (0.1 + getRand() * 0.8) : getRand() * W;
    let y = burst ? H * (0.2 + getRand() * 0.6) : getRand() * H;
    let vx = (getRand() - 0.5) * (burst ? 10 : 1.5);
    let vy = burst ? -(getRand() * 7 + 2) : (getRand() - 0.7) * 1.5;
    let z = 1;
    let size = getRand() * (burst ? 5 : 3) + 1.5;
    let life = burst ? 1 : getRand();
    let decay = (burst ? 0.025 : 0.003) + getRand() * 0.01;
    let stage = 0; // For multi-stage (e.g., fireworks)
    
    // Type specific spawning rules
    if (type === 'fountain') {
      x = W / 2 + (getRand() - 0.5) * 50;
      y = H + 20;
      vy = -(getRand() * 15 + 10);
      vx = (getRand() - 0.5) * 4;
      decay = 0.015;
      life = 1;
    } else if (type === 'fireworks') {
      if (burst) {
         // Shoot up stage
         x = W * (0.2 + getRand() * 0.6);
         y = H + 10;
         vy = -(getRand() * 10 + 15);
         vx = (getRand() - 0.5) * 2;
         stage = 1; 
         decay = 0.02;
         life = 1;
         size = 3;
      }
    } else if (type === 'snow_3d' || type === 'starfield_warp') {
      x = (getRand() - 0.5) * W * 2;
      y = (getRand() - 0.5) * H * 2;
      z = getRand() * 1000 + 100;
      if (type === 'starfield_warp') z = getRand() * 2000 + 100;
      vx = 0; vy = 0;
      life = 1;
      decay = 0; // Handled by Z
    } else if (type === 'leaf_fall' || type === 'star_float') {
      y = burst ? getRand() * H : -20;
      vy = getRand() * 2 + 1;
      vx = (getRand() - 0.5) * 2;
    }

    return {
      x, y, z, vx, vy, size, life, decay, stage,
      type: type, // Store type to allow mixed types (e.g., firework explosion)
      history: [],
      rotation: getRand() * Math.PI * 2,
      rotSpeed: (getRand() - 0.5) * 0.12,
      seed: getRand() * 100, // Untuk gerakan organik (wobble)
      colorId: Math.floor(getRand() * 6) // Pre-pick a color index for confetti/fireworks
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
    const t = performance.now() / 1000;
    
    let spdMult = 1;
    if (particleConfig.beatSync && logoScale > 1.0) {
      spdMult = 1 + (logoScale - 1.0) * 10;
    }

    // Keep history length small for trails
    const maxHistory = 10;

    for (let i = 0; i < particleSystem.length; i++) {
      const p = particleSystem[i];
      const type = p.type || particleConfig.type;
      
      // Save history for trail-based types
      if (['triangle_dash', 'chevron_dash', 'comet', 'heart', 'leaf', 'star_tail', 'diamond_tail', 'ring_tail'].includes(type)) {
        p.history.push({x: p.x, y: p.y});
        if (p.history.length > maxHistory) p.history.shift();
      }

      if (type === 'fireworks') {
        if (p.stage === 1) { // Shooting up
          p.x += p.vx * spdMult;
          p.y += p.vy * spdMult;
          p.vy += 0.2 * spdMult; // Gravity
          p.life -= p.decay;
          if (p.vy >= -2 || p.life <= 0) { // Explode
            p.stage = 2;
            p.life = 0; // Kill original shell
            if (!window.Encoder?.isEncoding) { // Don't spawn too many in encoder to prevent extreme lag
               for(let j=0; j<20; j++) {
                 const ex = createParticle(W, H, true, 'confetti');
                 ex.x = p.x; ex.y = p.y;
                 ex.vx = (getRand() - 0.5) * 8;
                 ex.vy = (getRand() - 0.5) * 8;
                 ex.decay = 0.01 + getRand() * 0.02;
                 ex.colorId = p.colorId;
                 particleSystem.push(ex);
               }
            }
          }
        }
      } else if (type === 'snow_3d' || type === 'starfield_warp') {
        const speedZ = (type === 'starfield_warp') ? 20 * spdMult : 5 * spdMult;
        p.z -= speedZ;
        if (p.z <= 0) p.z = 1000 + getRand() * 1000;
      } else if (type === 'twinkle') {
        // Just fade in and out based on sine wave, no movement
        p.life -= p.decay;
      } else if (type === 'floating_embers') {
        p.x += p.vx * spdMult + Math.sin(t * 2 + p.seed) * 1.5;
        p.y -= Math.abs(p.vy) * spdMult;
        p.life -= p.decay;
      } else {
        // Standard gravity / wobble
        const wobble = (type === 'leaf_fall' || type === 'leaf') ? Math.sin(t * 3 + p.seed) * 3 : Math.sin(t * 3 + p.seed) * 1.2;
        p.x += (p.vx + wobble) * spdMult;
        p.y += p.vy * spdMult;
        
        if (type === 'radial_explosion') {
          // No gravity, just expand
        } else if (type === 'fountain') {
          p.vy += 0.4 * spdMult;
        } else if (type === 'leaf_fall' || type === 'star_float') {
           // Light gravity/drift
           p.vy += 0.01 * spdMult;
           if (p.vy > 3) p.vy = 3; 
        } else {
          p.vy += 0.06 * spdMult; // Standard gravity
        }
        
        p.life -= p.decay;
        p.rotation += p.rotSpeed;
      }

      // Respawn logic
      if (p.life <= 0 || p.y > H + 50 || p.y < -50 || p.x < -50 || p.x > W + 50) {
        if (p.stage !== 2) { // Don't respawn firework explosion bits
           particleSystem[i] = createParticle(W, H, false);
        } else {
           particleSystem.splice(i, 1);
           i--;
        }
      }
    }
  }

  function burstParticles(count) {
    if (!canvas) return;
    const W = canvas.width, H = canvas.height;
    
    // Custom burst counts for heavy particles
    let actualCount = count;
    if (particleConfig.type === 'fireworks') actualCount = Math.max(1, Math.floor(count / 5)); // Fewer rockets
    else if (particleConfig.type === 'snow_3d' || particleConfig.type === 'starfield_warp') actualCount = 0; // Don't burst 3D fields
    else if (particleConfig.type === 'fountain') actualCount = count * 2; // More water droplets
    
    for (let i = 0; i < actualCount; i++) {
      particleSystem.push(createParticle(W, H, true));
    }
    
    // Limit max particles based on type to prevent lag
    let maxParticles = particleConfig.count * 4;
    if (particleConfig.type === 'fireworks') maxParticles = particleConfig.count * 8; // allow more confetti
    
    if (particleSystem.length > maxParticles) {
      particleSystem.splice(0, particleSystem.length - maxParticles + (particleConfig.count/2));
    }
  }

  function drawParticles(W, H, t) {
    const _t = t || (performance.now() / 1000);
    let _particleColor = particleConfig.color === 'rainbow' ? 'hsl(' + Math.floor((_t * 100) % 360) + ', 100%, 60%)' : particleConfig.color;
    if (!particlesEnabled || particleSystem.length === 0) return;
    ctx.save();
    
    // Terapkan efek glow/neon pada seluruh partikel
    ctx.globalCompositeOperation = 'screen';
    ctx.shadowBlur = 12;
    
    const colors = ['#ff6b6b','#ffd93d','#6bcb77','#4d96ff','#ff6bff','#ffb347'];
    particleSystem.forEach(p => {
      if (p.life <= 0) return;
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life);
      const type = p.type || particleConfig.type;
      let drawS = p.size;
      
      // 3D Scaling
      if (type === 'snow_3d' || type === 'starfield_warp') {
         if (p.z <= 0) p.z = 1;
         const scale = 500 / p.z;
         drawS = p.size * scale; // BUG-24 FIX: `s` tidak terdefinisi, harusnya p.size
         ctx.translate(p.x * scale, p.y * scale);
      } else {
         ctx.translate(p.x, p.y);
      }
      
      ctx.rotate(p.rotation);
      
      // Draw history trails first
      if (p.history && p.history.length > 1) {
         ctx.save();
         ctx.setTransform(1, 0, 0, 1, 0, 0); // Reset transform to draw world coords
         ctx.beginPath();
         ctx.moveTo(p.history[0].x, p.history[0].y);
         for(let j=1; j<p.history.length; j++) {
            ctx.lineTo(p.history[j].x, p.history[j].y);
         }
         ctx.lineTo(p.x, p.y);
         ctx.strokeStyle = _particleColor;
         ctx.lineWidth = drawS * 0.8;
         ctx.globalAlpha = Math.max(0, p.life * 0.5);
         ctx.stroke();
         ctx.restore();
      }

      ctx.fillStyle = _particleColor;
      ctx.shadowColor = _particleColor;

      switch (type) {
        case 'radial_explosion':
        case 'fountain':
        case 'floating_embers':
        case 'comet':
        case 'circle': {
          if (type === 'floating_embers') {
             ctx.fillStyle = colors[p.colorId % 3]; // Fiery colors
             ctx.shadowColor = ctx.fillStyle;
          }
          ctx.beginPath();
          ctx.arc(0, 0, drawS, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'twinkle': {
          ctx.beginPath();
          ctx.arc(0, 0, drawS, 0, Math.PI * 2);
          ctx.globalAlpha = Math.max(0, p.life * (Math.sin(performance.now()/200 + p.seed)*0.5+0.5));
          ctx.fill();
          break;
        }
        case 'starfield_warp': {
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(0, 0, drawS, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'fireworks': {
          if (p.stage === 1) {
             ctx.fillStyle = '#ffffff'; // ascending rocket
             ctx.beginPath();
             ctx.arc(0, 0, drawS, 0, Math.PI * 2);
             ctx.fill();
          }
          break; // Explosion is handled by 'confetti' child particles
        }
        case 'confetti': {
          const c = colors[p.colorId % colors.length];
          ctx.fillStyle = c;
          ctx.shadowColor = c;
          ctx.fillRect(-drawS, -drawS * 0.4, drawS * 2, drawS * 0.8);
          break;
        }
        case 'star':
        case 'star_tail':
        case 'star_float': {
          ctx.beginPath();
          for (let i = 0; i < 5; i++) {
            const a = (i * Math.PI * 2) / 5 - Math.PI / 2;
            const a2 = a + Math.PI / 5;
            if (i === 0) ctx.moveTo(Math.cos(a)*drawS, Math.sin(a)*drawS);
            else ctx.lineTo(Math.cos(a)*drawS, Math.sin(a)*drawS);
            ctx.lineTo(Math.cos(a2)*drawS*0.4, Math.sin(a2)*drawS*0.4);
          }
          ctx.closePath();
          ctx.fill();
          break;
        }
        case 'triangle_dash': {
          ctx.beginPath();
          ctx.moveTo(drawS, 0);
          ctx.lineTo(-drawS, drawS*0.6);
          ctx.lineTo(-drawS, -drawS*0.6);
          ctx.closePath();
          ctx.fill();
          break;
        }
        case 'chevron_dash': {
          ctx.beginPath();
          ctx.moveTo(drawS, 0);
          ctx.lineTo(-drawS*0.5, drawS);
          ctx.lineTo(-drawS, drawS*0.8);
          ctx.lineTo(drawS*0.5, 0);
          ctx.lineTo(-drawS, -drawS*0.8);
          ctx.lineTo(-drawS*0.5, -drawS);
          ctx.closePath();
          ctx.fill();
          break;
        }
        case 'diamond_tail': {
          ctx.beginPath();
          ctx.moveTo(0, -drawS);
          ctx.lineTo(drawS*0.7, 0);
          ctx.lineTo(0, drawS);
          ctx.lineTo(-drawS*0.7, 0);
          ctx.closePath();
          ctx.fill();
          break;
        }
        case 'ring_tail': {
          ctx.beginPath();
          ctx.arc(0, 0, drawS, 0, Math.PI * 2);
          ctx.lineWidth = drawS * 0.4;
          ctx.strokeStyle = _particleColor;
          ctx.stroke();
          break;
        }
        case 'heart': {
          ctx.beginPath();
          const hs = drawS * 0.5;
          ctx.moveTo(0, hs);
          ctx.bezierCurveTo(hs, -hs, 2.5*hs, hs, 0, 3*hs);
          ctx.bezierCurveTo(-2.5*hs, hs, -hs, -hs, 0, hs);
          ctx.fill();
          break;
        }
        case 'leaf':
        case 'leaf_fall': {
          ctx.fillStyle = '#22c55e'; // Green tint
          ctx.shadowColor = '#22c55e';
          ctx.beginPath();
          ctx.moveTo(0, -drawS);
          ctx.quadraticCurveTo(drawS, 0, 0, drawS);
          ctx.quadraticCurveTo(-drawS, 0, 0, -drawS);
          ctx.fill();
          break;
        }
        case 'snow_3d':
        case 'snow': {
          ctx.strokeStyle = '#ffffff';
          ctx.shadowColor = '#ffffff';
          ctx.lineWidth = 1;
          for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.moveTo(-drawS, 0); ctx.lineTo(drawS, 0);
            ctx.stroke();
            ctx.rotate(Math.PI / 3);
          }
          ctx.beginPath();
          ctx.arc(0, 0, drawS * 0.2, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          break;
        }
        case 'fire': {
          const fg = ctx.createRadialGradient(0, 0, 0, 0, 0, drawS * 2.5);
          fg.addColorStop(0, 'rgba(255,255,180,0.95)');
          fg.addColorStop(0.4, 'rgba(255,120,0,0.8)');
          fg.addColorStop(1, 'rgba(255,0,0,0)');
          ctx.fillStyle = fg;
          ctx.shadowColor = 'rgba(255,120,0,1)';
          ctx.beginPath();
          ctx.arc(0, 0, drawS * 2.5, 0, Math.PI * 2);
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
    init, setSize,    setMediaSource,
    setSlideshow: (enabled, items, duration, transition) => {
      slideshowEnabled = enabled;
      slideshowItems = items;
      slideshowDuration = duration;
      slideshowTransition = transition;
    },
    onBeatHit, startPreview, stopPreview,
    drawFrame, renderFrameAt,
    setSpectrumEnabled, setBeatBg, setLogoAnim,
    setFilter, setAdjustments,       // BUG-D FIX: ekspor fungsi yang sebelumnya hilang
    setFilters: function(){},          // kept for back-compat
    setParticles, resetEffectsState,
    setLogo, setLogoEnabled, setLogoConfig, setLogoBeatReactive,
    setTextItems, setOverlays, setCurrentSubtitle,
    setCurrentTime, resetPRNG,
    getOverlays: () => overlays, // BUG-20 FIX: dipanggil dari app.js tapi tidak diekspor
    get canvas() { return canvas; },
    get ctx() { return ctx; },
    get outputWidth() { return outputWidth; },
    get outputHeight() { return outputHeight; },
    get playing() { return playing; }, // BUG-L07 FIX: expose playing state untuk encoder
  };
})();

window.CanvasRenderer = CanvasRenderer;
