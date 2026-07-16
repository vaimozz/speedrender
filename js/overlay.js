/* ============================================================
   overlay.js — Text, Image, Video Overlay Management
   ============================================================ */

'use strict';

const OverlayManager = (() => {
  let textItems = [];
  let overlayItems = [];
  let selectedTextId = null;

  // ── TEXT ITEMS ────────────────────────────────────────────────
  function addTextItem(cfg = {}) {
    const item = {
      id: SR_Utils.genId(),
      text: cfg.text || 'Teks Baru',
      font: cfg.font || 'Inter',
      size: cfg.size || 48,
      color: cfg.color || '#FFFFFF',
      bgColor: cfg.bgColor || '#000000',
      bgOpacity: cfg.bgOpacity || 0,
      shadow: cfg.shadow !== false,
      align: cfg.align || 'center',
      animIn: cfg.animIn || 'fade',
      x: cfg.x || 0.5,
      y: cfg.y || 0.5,
      startTime: cfg.startTime || 0,
      endTime: cfg.endTime || 5,
      visible: true,
    };
    textItems.push(item);
    syncToCanvas();
    renderTextList();
    return item;
  }

  function updateTextItem(id, updates) {
    const item = textItems.find(t => t.id === id);
    if (item) {
      Object.assign(item, updates);
      syncToCanvas();
    }
  }

  function removeTextItem(id) {
    textItems = textItems.filter(t => t.id !== id);
    syncToCanvas();
    renderTextList();
  }

  function selectTextItem(id) {
    selectedTextId = id;
    const item = textItems.find(t => t.id === id);
    if (!item) return;

    document.getElementById('text-editor-panel').style.display = '';
    document.getElementById('text-content').value = item.text;
    document.getElementById('text-font').value = item.font;
    document.getElementById('text-size').value = item.size;
    document.getElementById('text-color').value = item.color;
    document.getElementById('text-bg-color').value = item.bgColor;
    document.getElementById('text-bg-opacity').value = item.bgOpacity;
    document.getElementById('text-shadow').checked = item.shadow;
    document.getElementById('text-anim-in').value = item.animIn;
    document.getElementById('text-font').value = item.font;

    document.querySelectorAll('.btn-align').forEach(b => {
      b.classList.toggle('active', b.dataset.align === item.align);
    });
  }

  function applyTextEditor() {
    if (!selectedTextId) return;
    const align = document.querySelector('.btn-align.active')?.dataset.align || 'center';
    updateTextItem(selectedTextId, {
      text:      document.getElementById('text-content').value,
      font:      document.getElementById('text-font').value,
      size:      parseInt(document.getElementById('text-size').value),
      color:     document.getElementById('text-color').value,
      bgColor:   document.getElementById('text-bg-color').value,
      bgOpacity: parseInt(document.getElementById('text-bg-opacity').value),
      shadow:    document.getElementById('text-shadow').checked,
      animIn:    document.getElementById('text-anim-in').value,
      align,
    });
    SR_Utils.showToast('Teks diperbarui', 'success');
  }

  function syncToCanvas() {
    if (window.CanvasRenderer) CanvasRenderer.setTextItems(textItems);
  }

  function renderTextList() {
    const list = document.getElementById('text-list');
    if (!list) return;
    if (textItems.length === 0) {
      list.innerHTML = '<p class="empty-hint">Belum ada teks. Klik "+ Tambah Teks".</p>';
      return;
    }
    list.innerHTML = textItems.map(item => `
      <div class="asset-item ${item.id === selectedTextId ? 'active' : ''}" data-id="${item.id}">
        <div class="asset-item-thumb" style="font-size:18px;">T</div>
        <div class="asset-item-info">
          <div class="asset-item-name">${item.text.slice(0,30)}</div>
          <div class="asset-item-meta">${item.font} ${item.size}px • ${item.animIn}</div>
        </div>
        <button class="asset-item-del" data-del="${item.id}">✕</button>
      </div>
    `).join('');

    list.querySelectorAll('.asset-item').forEach(el => {
      el.addEventListener('click', e => {
        if (!e.target.closest('[data-del]')) selectTextItem(el.dataset.id);
      });
    });
    list.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        removeTextItem(btn.dataset.del);
        SR_Utils.showToast('Teks dihapus', 'warn');
      });
    });
  }

  // ── OVERLAY ITEMS ─────────────────────────────────────────────
  async function addOverlayFromFile(file) {
    const url = URL.createObjectURL(file);
    const id = SR_Utils.genId();

    const item = {
      id,
      name: file.name,
      type: SR_Utils.isVideoFile(file.name) ? 'video' : 'image',
      url,
      x: 0.05, y: 0.05, width: 0.3, height: 0.3,
      opacity: 1,
      visible: true,
      el: null,
    };

    if (item.type === 'image') {
      const img = new Image();
      await new Promise(r => { img.onload = r; img.src = url; });
      item.el = img;
    } else {
      const vid = document.createElement('video');
      vid.src = url; vid.loop = true; vid.muted = true;
      await new Promise(r => { vid.onloadeddata = r; vid.load(); });
      item.el = vid;
    }

    overlayItems.push(item);
    syncOverlays();
    renderOverlayList();
    SR_Utils.appendLog(`[Overlay] "${file.name}" ditambahkan`, 'info');
    return item;
  }

  function removeOverlay(id) {
    overlayItems = overlayItems.filter(o => o.id !== id);
    syncOverlays();
    renderOverlayList();
  }

  function syncOverlays() {
    if (window.CanvasRenderer) CanvasRenderer.setOverlays(overlayItems);
  }

  function renderOverlayList() {
    const list = document.getElementById('overlay-list');
    if (!list) return;
    if (overlayItems.length === 0) {
      list.innerHTML = '<p class="empty-hint">Belum ada overlay.</p>';
      return;
    }
    list.innerHTML = overlayItems.map(item => `
      <div class="asset-item" data-id="${item.id}">
        <div class="asset-item-thumb">${item.type === 'video' ? '🎬' : '🖼️'}</div>
        <div class="asset-item-info">
          <div class="asset-item-name">${SR_Utils.escapeHtml(item.name)}</div>
          <div class="asset-item-meta">${item.type} • opacity: ${Math.round(item.opacity*100)}%
            <div style="margin-top:4px; display:flex; gap:4px; align-items:center;">
               <span>⏱:</span>
               <input type="number" class="overlay-start" data-id="${item.id}" value="${item.startTime || 0}" style="width:50px; background:#111; color:#fff; border:1px solid #444;" title="Mulai (s)" /> - 
               <input type="number" class="overlay-end" data-id="${item.id}" value="${item.endTime || 0}" style="width:50px; background:#111; color:#fff; border:1px solid #444;" title="Selesai (0=sampai akhir)" />
            </div>
          </div>
        </div>
        <button class="asset-item-del" data-del="${item.id}">✕</button>
      </div>
    `).join(''); // BUG-L04 FIX: escapeHtml pada nama file

    list.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        removeOverlay(btn.dataset.del);
        SR_Utils.showToast('Overlay dihapus', 'warn');
      });
    });

    list.querySelectorAll('.overlay-start, .overlay-end').forEach(input => {
      input.addEventListener('change', e => {
        const id = e.target.dataset.id;
        const item = overlayItems.find(o => o.id === id);
        if (item) {
          if (e.target.classList.contains('overlay-start')) {
            item.startTime = parseFloat(e.target.value) || 0;
          } else {
            item.endTime = parseFloat(e.target.value) || 0;
          }
          syncOverlays();
        }
      });
    });
  }

  return {
    addTextItem, updateTextItem, removeTextItem, selectTextItem, applyTextEditor,
    addOverlayFromFile, removeOverlay,
    get textItems() { return textItems; },
    get overlayItems() { return overlayItems; },
  };
})();

window.OverlayManager = OverlayManager;
