(function () {
  const svg = document.getElementById('canvas');
  const drawingLayer = document.getElementById('drawing-layer');
  const overlayLayer = document.getElementById('overlay-layer');
  const statusEl = document.getElementById('status');

  const undoBtn = document.getElementById('undo-btn');
  const redoBtn = document.getElementById('redo-btn');
  const fillInput = document.getElementById('fill-color');
  const strokeInput = document.getElementById('stroke-color');

  function setStatus(msg) {
    if (statusEl) statusEl.textContent = msg;
  }

  if (!svg || !drawingLayer || !overlayLayer) {
    setStatus('Elemen kanvas SVG tidak ditemukan.');
    return;
  }

  const GRID_SIZE = 20;
  let snapEnabled = true;
  let currentTool = 'pen'; // 'pen' | 'select' | 'pan'

  // Pen Tool state
  let anchors = [];
  let activePathEl = null;
  let isDraggingHandle = false;
  let dragIndex = -1;
  let anchorOrigin = null;
  let hasDraggedHandleEnough = false;

  // Multi-seleksi & geser objek
  let selectedPaths = [];
  let isDraggingObject = false;
  let moveStartSvg = { x: 0, y: 0 };
  let moveOrigItems = [];
  let hasMovedObject = false;

  // Pan & Pinch-to-Zoom state
  let viewBox = { x: 0, y: 0, w: 800, h: 600 };
  const activePointers = new Map();
  let isPanning = false;
  let panStart = { x: 0, y: 0 };
  let pinchStartDist = 0;
  let pinchStartViewBox = null;
  let pinchStartMidClient = null;

  // Undo / Redo history
  let historyStack = [];
  let historyIndex = -1;

  function updateHistoryButtons() {
    if (undoBtn) undoBtn.disabled = historyIndex <= 0;
    if (redoBtn) redoBtn.disabled = historyIndex >= historyStack.length - 1;
  }

  function recordHistory() {
    const snapshot = drawingLayer.innerHTML;
    if (historyIndex >= 0 && historyStack[historyIndex] === snapshot) {
      return;
    }
    historyStack = historyStack.slice(0, historyIndex + 1);
    historyStack.push(snapshot);
    historyIndex = historyStack.length - 1;
    updateHistoryButtons();
  }

  function restoreFromSnapshot(snapshot) {
    drawingLayer.innerHTML = snapshot;
    activePathEl = null;
    anchors = [];
    selectedPaths = [];
    renderOverlay();
    updateHistoryButtons();
  }

  function undo() {
    if (historyIndex <= 0) return;
    historyIndex -= 1;
    restoreFromSnapshot(historyStack[historyIndex]);
    setStatus('Undo dilakukan.');
  }

  function redo() {
    if (historyIndex >= historyStack.length - 1) return;
    historyIndex += 1;
    restoreFromSnapshot(historyStack[historyIndex]);
    setStatus('Redo dilakukan.');
  }

  function updateViewBox() {
    svg.setAttribute('viewBox', viewBox.x + ' ' + viewBox.y + ' ' + viewBox.w + ' ' + viewBox.h);
  }

  function zoomAtPoint(factor, clientX, clientY) {
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const normX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const normY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));

    const anchorSvgX = viewBox.x + normX * viewBox.w;
    const anchorSvgY = viewBox.y + normY * viewBox.h;

    const newW = Math.max(120, Math.min(4000, viewBox.w * factor));
    const newH = Math.max(90, Math.min(3000, viewBox.h * factor));

    viewBox.x = anchorSvgX - normX * newW;
    viewBox.y = anchorSvgY - normY * newH;
    viewBox.w = newW;
    viewBox.h = newH;

    updateViewBox();
    const zoomPercent = Math.round((800 / viewBox.w) * 100);
    setStatus('Zoom: ' + zoomPercent + '%');
  }

  function zoomBy(factor) {
    const rect = svg.getBoundingClientRect();
    zoomAtPoint(factor, rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  function snap(val) {
    if (!snapEnabled) return Number(val.toFixed(2));
    return Math.round(val / GRID_SIZE) * GRID_SIZE;
  }

  function formatNum(n) {
    return Number(Number(n).toFixed(2));
  }

  function clientToSvg(clientX, clientY) {
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    const scaleX = viewBox.w / rect.width;
    const scaleY = viewBox.h / rect.height;
    return {
      x: viewBox.x + (clientX - rect.left) * scaleX,
      y: viewBox.y + (clientY - rect.top) * scaleY
    };
  }

  function buildSvgPathData(pts, closed) {
    if (!pts || pts.length === 0) return '';
    let d = 'M ' + formatNum(pts[0].x) + ' ' + formatNum(pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const c1x = prev.cp2x !== undefined ? prev.cp2x : prev.x;
      const c1y = prev.cp2y !== undefined ? prev.cp2y : prev.y;
      const c2x = curr.cp1x !== undefined ? curr.cp1x : curr.x;
      const c2y = curr.cp1y !== undefined ? curr.cp1y : curr.y;
      d += ' C ' + formatNum(c1x) + ' ' + formatNum(c1y) + ', ' + formatNum(c2x) + ' ' + formatNum(c2y) + ', ' + formatNum(curr.x) + ' ' + formatNum(curr.y);
    }
    if (closed && pts.length > 2) {
      const last = pts[pts.length - 1];
      const first = pts[0];
      const c1x = last.cp2x !== undefined ? last.cp2x : last.x;
      const c1y = last.cp2y !== undefined ? last.cp2y : last.y;
      const c2x = first.cp1x !== undefined ? first.cp1x : first.x;
      const c2y = first.cp1y !== undefined ? first.cp1y : first.y;
      d += ' C ' + formatNum(c1x) + ' ' + formatNum(c1y) + ', ' + formatNum(c2x) + ' ' + formatNum(c2y) + ', ' + formatNum(first.x) + ' ' + formatNum(first.y) + ' Z';
    }
    return d;
  }

  function shiftNumbersInPathData(d, dx, dy) {
    if (!d) return d;
    let index = 0;
    return d.replace(/-?\d+(?:\.\d+)?/g, function (token) {
      const num = Number(token);
      if (Number.isNaN(num)) return token;
      const shifted = index % 2 === 0 ? num + dx : num + dy;
      index += 1;
      return String(formatNum(shifted));
    });
  }

  function getSelectedPaths() {
    selectedPaths = selectedPaths.filter(function (el) {
      return el && el.isConnected;
    });
    return selectedPaths;
  }

  function setSelection(paths) {
    selectedPaths = Array.from(new Set(paths || [])).filter(function (el) {
      return el && el.isConnected;
    });
    renderOverlay();
  }

  function toggleSelectPath(targetPath) {
    const idx = selectedPaths.indexOf(targetPath);
    if (idx >= 0) {
      selectedPaths.splice(idx, 1);
    } else {
      selectedPaths.push(targetPath);
    }
    renderOverlay();
    setStatus(selectedPaths.length + ' objek terpilih.');
  }

  function applyColorsToSelection() {
    const targets = getSelectedPaths();
    if (targets.length === 0) return;
    const fillVal = fillInput ? fillInput.value : '#3b82f6';
    const strokeVal = strokeInput ? strokeInput.value : '#60a5fa';
    targets.forEach(function (el) {
      el.setAttribute('fill', fillVal);
      el.setAttribute('fill-opacity', '0.35');
      el.setAttribute('stroke', strokeVal);
    });
    recordHistory();
    setStatus('Warna diterapkan ke ' + targets.length + ' objek terpilih.');
  }

  function duplicateSelected() {
    const targets = getSelectedPaths();
    if (targets.length === 0) {
      setStatus('Pilih minimal 1 objek untuk diduplikat.');
      return;
    }
    const offset = snapEnabled ? GRID_SIZE : 20;
    const created = [];
    targets.forEach(function (el) {
      const clone = el.cloneNode(true);
      const shiftedD = shiftNumbersInPathData(clone.getAttribute('d'), offset, offset);
      clone.setAttribute('d', shiftedD);
      drawingLayer.appendChild(clone);
      created.push(clone);
    });
    setSelection(created);
    recordHistory();
    setStatus(created.length + ' objek diduplikat.');
  }

  function deleteSelected() {
    const targets = getSelectedPaths();
    if (targets.length === 0) {
      setStatus('Tidak ada objek terpilih untuk dihapus.');
      return;
    }
    targets.forEach(function (el) {
      el.remove();
    });
    selectedPaths = [];
    renderOverlay();
    recordHistory();
    setStatus(targets.length + ' objek dihapus.');
  }

  function closeActivePath() {
    if (!activePathEl || anchors.length < 3) {
      setStatus('Buat minimal 3 titik sebelum menutup path.');
      return;
    }
    activePathEl.setAttribute('d', buildSvgPathData(anchors, true));
    const finishedEl = activePathEl;
    activePathEl = null;
    anchors = [];
    selectedPaths = [finishedEl];
    renderOverlay();
    recordHistory();
    setStatus('Path berhasil ditutup.');
  }

  function renderSelectionBoxes() {
    getSelectedPaths().forEach(function (el) {
      let bbox;
      try {
        bbox = el.getBBox();
      } catch (e) {
        return;
      }
      if (!bbox || (bbox.width === 0 && bbox.height === 0)) return;

      const box = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      box.setAttribute('x', bbox.x - 4);
      box.setAttribute('y', bbox.y - 4);
      box.setAttribute('width', bbox.width + 8);
      box.setAttribute('height', bbox.height + 8);
      box.setAttribute('fill', 'none');
      box.setAttribute('stroke', '#f59e0b');
      box.setAttribute('stroke-width', '1.5');
      box.setAttribute('stroke-dasharray', '5 3');
      overlayLayer.appendChild(box);
    });
  }

  function renderOverlay() {
    overlayLayer.innerHTML = '';
    renderSelectionBoxes();

    anchors.forEach(function (pt, idx) {
      if (pt.cp2x !== undefined && pt.cp2y !== undefined) {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', pt.x);
        line.setAttribute('y1', pt.y);
        line.setAttribute('x2', pt.cp2x);
        line.setAttribute('y2', pt.cp2y);
        line.setAttribute('stroke', '#38bdf8');
        line.setAttribute('stroke-width', '1');
        overlayLayer.appendChild(line);

        const handle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        handle.setAttribute('cx', pt.cp2x);
        handle.setAttribute('cy', pt.cp2y);
        handle.setAttribute('r', '4');
        handle.setAttribute('fill', '#38bdf8');
        overlayLayer.appendChild(handle);
      }

      const node = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      node.setAttribute('x', pt.x - 4);
      node.setAttribute('y', pt.y - 4);
      node.setAttribute('width', '8');
      node.setAttribute('height', '8');
      node.setAttribute('fill', idx === 0 ? '#22c55e' : '#ffffff');
      node.setAttribute('stroke', '#2563eb');
      node.setAttribute('stroke-width', '1.5');
      overlayLayer.appendChild(node);
    });
  }

  function startNewPathIfNeeded() {
    if (!activePathEl) {
      const fillVal = fillInput ? fillInput.value : '#3b82f6';
      const strokeVal = strokeInput ? strokeInput.value : '#60a5fa';
      activePathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      activePathEl.setAttribute('fill', fillVal);
      activePathEl.setAttribute('fill-opacity', '0.25');
      activePathEl.setAttribute('stroke', strokeVal);
      activePathEl.setAttribute('stroke-width', '2');
      drawingLayer.appendChild(activePathEl);
      anchors = [];
      selectedPaths = [];
    }
  }

  function getTwoPointers() {
    const pts = Array.from(activePointers.values());
    return pts.length >= 2 ? [pts[0], pts[1]] : null;
  }

  function distanceBetween(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  function midpointBetween(a, b) {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  svg.addEventListener('pointerdown', function (e) {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const twoPts = getTwoPointers();
    if (twoPts) {
      isDraggingHandle = false;
      isDraggingObject = false;
      isPanning = false;
      pinchStartDist = Math.max(10, distanceBetween(twoPts[0], twoPts[1]));
      pinchStartMidClient = midpointBetween(twoPts[0], twoPts[1]);
      pinchStartViewBox = { x: viewBox.x, y: viewBox.y, w: viewBox.w, h: viewBox.h };
      return;
    }

    const pt = clientToSvg(e.clientX, e.clientY);

    if (currentTool === 'pan') {
      isPanning = true;
      panStart = { x: e.clientX, y: e.clientY };
      return;
    }

    if (currentTool === 'select') {
      const targetPath = e.target && e.target.closest ? e.target.closest('#drawing-layer path') : null;
      if (targetPath) {
        if (!selectedPaths.includes(targetPath)) {
          toggleSelectPath(targetPath);
        }
        isDraggingObject = true;
        hasMovedObject = false;
        moveStartSvg = pt;
        moveOrigItems = getSelectedPaths().map(function (el) {
          return {
            el: el,
            d: el.getAttribute('d')
          };
        });
        setStatus(selectedPaths.length + ' objek terpilih. Geser untuk memindahkan.');
      } else {
        selectedPaths = [];
        renderOverlay();
        setStatus('Seleksi dilepas.');
      }
      return;
    }

    if (currentTool === 'pen') {
      startNewPathIfNeeded();
      const sx = snap(pt.x);
      const sy = snap(pt.y);

      if (anchors.length > 2) {
        const first = anchors[0];
        const dist = Math.hypot(pt.x - first.x, pt.y - first.y);
        if (dist < 14) {
          closeActivePath();
          return;
        }
      }

      anchors.push({ x: sx, y: sy });
      dragIndex = anchors.length - 1;
      anchorOrigin = { x: sx, y: sy };
      hasDraggedHandleEnough = false;
      isDraggingHandle = true;
      activePathEl.setAttribute('d', buildSvgPathData(anchors, false));
      renderOverlay();
      setStatus('Titik #' + anchors.length + ' ditambahkan (' + sx + ', ' + sy + ').');
    }
  });

  svg.addEventListener('pointermove', function (e) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const twoPts = getTwoPointers();
    if (twoPts && pinchStartViewBox && pinchStartMidClient) {
      const currDist = Math.max(10, distanceBetween(twoPts[0], twoPts[1]));
      const currMid = midpointBetween(twoPts[0], twoPts[1]);
      const scale = pinchStartDist / currDist;

      const newW = Math.max(120, Math.min(4000, pinchStartViewBox.w * scale));
      const newH = Math.max(90, Math.min(3000, pinchStartViewBox.h * scale));

      const rect = svg.getBoundingClientRect();
      const panDx = ((currMid.x - pinchStartMidClient.x) / rect.width) * newW;
      const panDy = ((currMid.y - pinchStartMidClient.y) / rect.height) * newH;

      const centerOffsetX = (pinchStartViewBox.w - newW) / 2;
      const centerOffsetY = (pinchStartViewBox.h - newH) / 2;

      viewBox.x = pinchStartViewBox.x + centerOffsetX - panDx;
      viewBox.y = pinchStartViewBox.y + centerOffsetY - panDy;
      viewBox.w = newW;
      viewBox.h = newH;

      updateViewBox();
      const zoomPercent = Math.round((800 / viewBox.w) * 100);
      setStatus('Zoom: ' + zoomPercent + '%');
      return;
    }

    if (isPanning) {
      const rect = svg.getBoundingClientRect();
      const dx = ((e.clientX - panStart.x) / rect.width) * viewBox.w;
      const dy = ((e.clientY - panStart.y) / rect.height) * viewBox.h;
      viewBox.x -= dx;
      viewBox.y -= dy;
      updateViewBox();
      panStart = { x: e.clientX, y: e.clientY };
      return;
    }

    if (currentTool === 'select' && isDraggingObject && moveOrigItems.length > 0) {
      const pt = clientToSvg(e.clientX, e.clientY);
      let dx = pt.x - moveStartSvg.x;
      let dy = pt.y - moveStartSvg.y;
      if (snapEnabled) {
        dx = snap(dx);
        dy = snap(dy);
      }
      if (dx !== 0 || dy !== 0) {
        hasMovedObject = true;
        moveOrigItems.forEach(function (item) {
          item.el.setAttribute('d', shiftNumbersInPathData(item.d, dx, dy));
        });
        renderOverlay();
      }
      return;
    }

    if (currentTool === 'pen' && isDraggingHandle && dragIndex >= 0 && anchorOrigin) {
      const pt = clientToSvg(e.clientX, e.clientY);
      const dragDist = Math.hypot(pt.x - anchorOrigin.x, pt.y - anchorOrigin.y);
      if (dragDist > 5) {
        hasDraggedHandleEnough = true;
      }

      const anchor = anchors[dragIndex];
      if (hasDraggedHandleEnough) {
        const hx = snap(pt.x);
        const hy = snap(pt.y);
        anchor.cp2x = hx;
        anchor.cp2y = hy;
        const dx = hx - anchor.x;
        const dy = hy - anchor.y;
        anchor.cp1x = anchor.x - dx;
        anchor.cp1y = anchor.y - dy;
      } else {
        delete anchor.cp1x;
        delete anchor.cp1y;
        delete anchor.cp2x;
        delete anchor.cp2y;
      }

      activePathEl.setAttribute('d', buildSvgPathData(anchors, false));
      renderOverlay();
    }
  });

  function handlePointerEnd(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) {
      pinchStartDist = 0;
      pinchStartViewBox = null;
      pinchStartMidClient = null;
    }

    if (currentTool === 'pen' && isDraggingHandle && activePathEl && anchors.length > 0) {
      recordHistory();
    }
    if (currentTool === 'select' && isDraggingObject && hasMovedObject) {
      recordHistory();
    }

    isPanning = false;
    isDraggingHandle = false;
    dragIndex = -1;
    anchorOrigin = null;
    hasDraggedHandleEnough = false;
    isDraggingObject = false;
    moveOrigItems = [];
    hasMovedObject = false;
  }

  svg.addEventListener('pointerup', handlePointerEnd);
  svg.addEventListener('pointercancel', handlePointerEnd);

  function setActiveTool(toolName) {
    currentTool = toolName;
    const penBtn = document.getElementById('tool-pen');
    const selBtn = document.getElementById('tool-select');
    const panBtn = document.getElementById('tool-pan');
    if (penBtn) penBtn.classList.toggle('active', toolName === 'pen');
    if (selBtn) selBtn.classList.toggle('active', toolName === 'select');
    if (panBtn) panBtn.classList.toggle('active', toolName === 'pan');
    setStatus('Tool aktif: ' + toolName.toUpperCase());
  }

  function bindClick(id, fn) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', fn);
  }

  bindClick('tool-pen', function () { setActiveTool('pen'); });
  bindClick('tool-select', function () { setActiveTool('select'); });
  bindClick('tool-pan', function () { setActiveTool('pan'); });

  bindClick('toggle-grid', function (e) {
    snapEnabled = !snapEnabled;
    e.currentTarget.textContent = 'Snap Grid: ' + (snapEnabled ? 'ON' : 'OFF');
    e.currentTarget.classList.toggle('active', snapEnabled);
    setStatus('Snap Grid ' + (snapEnabled ? 'diaktifkan' : 'dimatikan'));
  });

  bindClick('close-path', closeActivePath);

  bindClick('finish-path', function () {
    activePathEl = null;
    anchors = [];
    renderOverlay();
    recordHistory();
    setStatus('Path terbuka dilepas.');
  });

  bindClick('duplicate-selected', duplicateSelected);
  bindClick('delete-selected', deleteSelected);

  if (fillInput) fillInput.addEventListener('input', applyColorsToSelection);
  if (strokeInput) strokeInput.addEventListener('input', applyColorsToSelection);

  bindClick('undo-btn', undo);
  bindClick('redo-btn', redo);

  bindClick('zoom-in', function () { zoomBy(0.8); });
  bindClick('zoom-out', function () { zoomBy(1.25); });

  bindClick('clear-canvas', function () {
    drawingLayer.innerHTML = '';
    overlayLayer.innerHTML = '';
    activePathEl = null;
    anchors = [];
    selectedPaths = [];
    recordHistory();
    setStatus('Kanvas dibersihkan.');
  });

  recordHistory();
  setStatus('Siap. Gunakan Pen Tool untuk membuat titik.');

  window.VectorApp = {
    recordHistory: recordHistory,
    getSelectedPaths: getSelectedPaths,
    setSelection: setSelection
  };
})();
wBox.x, y: viewBox.y, w: viewBox.w, h: viewBox.h };
      return;
    }

    const pt = clientToSvg(e.clientX, e.clientY);

    if (currentTool === 'pan') {
      isPanning = true;
      panStart = { x: e.clientX, y: e.clientY };
      return;
    }

    if (currentTool === 'select') {
      const targetPath = e.target && e.target.closest ? e.target.closest('#drawing-layer path') : null;
      if (targetPath) {
        if (!selectedPaths.includes(targetPath)) {
          toggleSelectPath(targetPath);
        }
        isDraggingObject = true;
        hasMovedObject = false;
        moveStartSvg = pt;
        moveOrigItems = getSelectedPaths().map((el) => ({
          el: el,
          d: el.getAttribute('d')
        }));
        setStatus(selectedPaths.length + ' objek terpilih. Geser untuk memindahkan.');
      } else {
        selectedPaths = [];
        renderOverlay();
        setStatus('Seleksi dilepas.');
      }
      return;
    }

    if (currentTool === 'pen') {
      startNewPathIfNeeded();
      const sx = snap(pt.x);
      const sy = snap(pt.y);

      if (anchors.length > 2) {
        const first = anchors[0];
        const dist = Math.hypot(pt.x - first.x, pt.y - first.y);
        if (dist < 14) {
          closeActivePath();
          return;
        }
      }

      anchors.push({ x: sx, y: sy });
      dragIndex = anchors.length - 1;
      anchorOrigin = { x: sx, y: sy };
      hasDraggedHandleEnough = false;
      isDraggingHandle = true;
      activePathEl.setAttribute('d', buildSvgPathData(anchors, false));
      renderOverlay();
      setStatus('Titik #' + anchors.length + ' ditambahkan (' + sx + ', ' + sy + ').');
    }
  });

  svg.addEventListener('pointermove', function (e) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const twoPts = getTwoPointers();
    if (twoPts && pinchStartViewBox && pinchStartMidClient) {
      const currDist = Math.max(10, distanceBetween(twoPts[0], twoPts[1]));
      const currMid = midpointBetween(twoPts[0], twoPts[1]);
      const scale = pinchStartDist / currDist;

      const newW = Math.max(120, Math.min(4000, pinchStartViewBox.w * scale));
      const newH = Math.max(90, Math.min(3000, pinchStartViewBox.h * scale));

      const rect = svg.getBoundingClientRect();
      const panDx = ((currMid.x - pinchStartMidClient.x) / rect.width) * newW;
      const panDy = ((currMid.y - pinchStartMidClient.y) / rect.height) * newH;

      const centerOffsetX = (pinchStartViewBox.w - newW) / 2;
      const centerOffsetY = (pinchStartViewBox.h - newH) / 2;

      viewBox.x = pinchStartViewBox.x + centerOffsetX - panDx;
      viewBox.y = pinchStartViewBox.y + centerOffsetY - panDy;
      viewBox.w = newW;
      viewBox.h = newH;

      updateViewBox();
      const zoomPercent = Math.round((800 / viewBox.w) * 100);
      setStatus('Zoom: ' + zoomPercent + '%');
      return;
    }

    if (isPanning) {
      const rect = svg.getBoundingClientRect();
      const dx = ((e.clientX - panStart.x) / rect.width) * viewBox.w;
      const dy = ((e.clientY - panStart.y) / rect.height) * viewBox.h;
      viewBox.x -= dx;
      viewBox.y -= dy;
      updateViewBox();
      panStart = { x: e.clientX, y: e.clientY };
      return;
    }

    if (currentTool === 'select' && isDraggingObject && moveOrigItems.length > 0) {
      const pt = clientToSvg(e.clientX, e.clientY);
      let dx = pt.x - moveStartSvg.x;
      let dy = pt.y - moveStartSvg.y;
      if (snapEnabled) {
        dx = snap(dx);
        dy = snap(dy);
      }
      if (dx !== 0 || dy !== 0) {
        hasMovedObject = true;
        moveOrigItems.forEach(function (item) {
          item.el.setAttribute('d', shiftNumbersInPathData(item.d, dx, dy));
        });
        renderOverlay();
      }
      return;
    }

    if (currentTool === 'pen' && isDraggingHandle && dragIndex >= 0 && anchorOrigin) {
      const pt = clientToSvg(e.clientX, e.clientY);
      const dragDist = Math.hypot(pt.x - anchorOrigin.x, pt.y - anchorOrigin.y);
      if (dragDist > 5) {
        hasDraggedHandleEnough = true;
      }

      const anchor = anchors[dragIndex];
      if (hasDraggedHandleEnough) {
        const hx = snap(pt.x);
        const hy = snap(pt.y);
        anchor.cp2x = hx;
        anchor.cp2y = hy;
        const dx = hx - anchor.x;
        const dy = hy - anchor.y;
        anchor.cp1x = anchor.x - dx;
        anchor.cp1y = anchor.y - dy;
      } else {
        delete anchor.cp1x;
        delete anchor.cp1y;
        delete anchor.cp2x;
        delete anchor.cp2y;
      }

      activePathEl.setAttribute('d', buildSvgPathData(anchors, false));
      renderOverlay();
    }
  });

  function handlePointerEnd(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) {
      pinchStartDist = 0;
      pinchStartViewBox = null;
      pinchStartMidClient = null;
    }

    if (currentTool === 'pen' && isDraggingHandle && activePathEl && anchors.length > 0) {
      recordHistory();
    }
    if (currentTool === 'select' && isDraggingObject && hasMovedObject) {
      recordHistory();
    }

    isPanning = false;
    isDraggingHandle = false;
    dragIndex = -1;
    anchorOrigin = null;
    hasDraggedHandleEnough = false;
    isDraggingObject = false;
    moveOrigItems = [];
    hasMovedObject = false;
  }

  svg.addEventListener('pointerup', handlePointerEnd);
  svg.addEventListener('pointercancel', handlePointerEnd);

  function setActiveTool(toolName) {
    currentTool = toolName;
    const penBtn = document.getElementById('tool-pen');
    const selBtn = document.getElementById('tool-select');
    const panBtn = document.getElementById('tool-pan');
    if (penBtn) penBtn.classList.toggle('active', toolName === 'pen');
    if (selBtn) selBtn.classList.toggle('active', toolName === 'select');
    if (panBtn) panBtn.classList.toggle('active', toolName === 'pan');
    setStatus('Tool aktif: ' + toolName.toUpperCase());
  }

  function bindClick(id, fn) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', fn);
  }

  bindClick('tool-pen', function () { setActiveTool('pen'); });
  bindClick('tool-select', function () { setActiveTool('select'); });
  bindClick('tool-pan', function () { setActiveTool('pan'); });

  bindClick('toggle-grid', function (e) {
    snapEnabled = !snapEnabled;
    e.currentTarget.textContent = 'Snap Grid: ' + (snapEnabled ? 'ON' : 'OFF');
    e.currentTarget.classList.toggle('active', snapEnabled);
    setStatus('Snap Grid ' + (snapEnabled ? 'diaktifkan' : 'dimatikan'));
  });

  bindClick('close-path', closeActivePath);

  bindClick('finish-path', function () {
    activePathEl = null;
    anchors = [];
    renderOverlay();
    recordHistory();
    setStatus('Path terbuka dilepas.');
  });

  bindClick('undo-btn', undo);
  bindClick('redo-btn', redo);

  bindClick('zoom-in', function () { zoomBy(0.8); });
  bindClick('zoom-out', function () { zoomBy(1.25); });

  bindClick('clear-canvas', function () {
    drawingLayer.innerHTML = '';
    overlayLayer.innerHTML = '';
    activePathEl = null;
    anchors = [];
    selectedPaths = [];
    recordHistory();
    setStatus('Kanvas dibersihkan.');
  });

  recordHistory();
  setStatus('Siap. Gunakan Pen Tool untuk membuat titik.');

  window.VectorApp = {
    recordHistory: recordHistory,
    getSelectedPaths: getSelectedPaths,
    setSelection: setSelection
  };
})();
statusEl.textContent = 'Seleksi dilepas.';
    }
    return;
  }

  if (currentTool === 'pen') {
    startNewPathIfNeeded();
    const sx = snap(pt.x);
    const sy = snap(pt.y);

    if (anchors.length > 2) {
      const first = anchors[0];
      const dist = Math.hypot(pt.x - first.x, pt.y - first.y);
      if (dist < 14) {
        closeActivePath();
        return;
      }
    }

    anchors.push({ x: sx, y: sy });
    dragIndex = anchors.length - 1;
    anchorOrigin = { x: sx, y: sy };
    hasDraggedHandleEnough = false;
    isDraggingHandle = true;
    activePathEl.setAttribute('d', buildSvgPathData(anchors, false));
    renderOverlay();
  }
});

svg.addEventListener('pointermove', (e) => {
  if (!activePointers.has(e.pointerId)) return;
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  const twoPts = getTwoPointers();
  if (twoPts && pinchStartViewBox && pinchStartMidClient) {
    const currDist = Math.max(10, distanceBetween(twoPts[0], twoPts[1]));
    const currMid = midpointBetween(twoPts[0], twoPts[1]);
    const scale = pinchStartDist / currDist;

    const newW = Math.max(120, Math.min(4000, pinchStartViewBox.w * scale));
    const newH = Math.max(90, Math.min(3000, pinchStartViewBox.h * scale));

    const rect = svg.getBoundingClientRect();
    const panDx = ((currMid.x - pinchStartMidClient.x) / rect.width) * newW;
    const panDy = ((currMid.y - pinchStartMidClient.y) / rect.height) * newH;

    const centerOffsetX = (pinchStartViewBox.w - newW) / 2;
    const centerOffsetY = (pinchStartViewBox.h - newH) / 2;

    viewBox.x = pinchStartViewBox.x + centerOffsetX - panDx;
    viewBox.y = pinchStartViewBox.y + centerOffsetY - panDy;
    viewBox.w = newW;
    viewBox.h = newH;

    updateViewBox();
    const zoomPercent = Math.round((800 / viewBox.w) * 100);
    statusEl.textContent = `Zoom: ${zoomPercent}%`;
    return;
  }

  if (isPanning) {
    const rect = svg.getBoundingClientRect();
    const dx = ((e.clientX - panStart.x) / rect.width) * viewBox.w;
    const dy = ((e.clientY - panStart.y) / rect.height) * viewBox.h;
    viewBox.x -= dx;
    viewBox.y -= dy;
    updateViewBox();
    panStart = { x: e.clientX, y: e.clientY };
    return;
  }

  if (currentTool === 'select' && isDraggingObject && moveOrigItems.length > 0) {
    const pt = clientToSvg(e.clientX, e.clientY);
    let dx = pt.x - moveStartSvg.x;
    let dy = pt.y - moveStartSvg.y;
    if (snapEnabled) {
      dx = snap(dx);
      dy = snap(dy);
    }
    if (dx !== 0 || dy !== 0) {
      hasMovedObject = true;
      moveOrigItems.forEach(({ el, d }) => {
        el.setAttribute('d', translatePathData(d, dx, dy));
      });
      renderOverlay();
    }
    return;
  }

  if (currentTool === 'pen' && isDraggingHandle && dragIndex >= 0 && anchorOrigin) {
    const pt = clientToSvg(e.clientX, e.clientY);
    const dragDist = Math.hypot(pt.x - anchorOrigin.x, pt.y - anchorOrigin.y);
    if (dragDist > 5) {
      hasDraggedHandleEnough = true;
    }

    const anchor = anchors[dragIndex];
    if (hasDraggedHandleEnough) {
      const hx = snap(pt.x);
      const hy = snap(pt.y);
      anchor.cp2x = hx;
      anchor.cp2y = hy;
      const dx = hx - anchor.x;
      const dy = hy - anchor.y;
      anchor.cp1x = anchor.x - dx;
      anchor.cp1y = anchor.y - dy;
    } else {
      delete anchor.cp1x;
      delete anchor.cp1y;
      delete anchor.cp2x;
      delete anchor.cp2y;
    }

    activePathEl.setAttribute('d', buildSvgPathData(anchors, false));
    renderOverlay();
  }
});

function handlePointerEnd(e) {
  activePointers.delete(e.pointerId);
  if (activePointers.size < 2) {
    pinchStartDist = 0;
    pinchStartViewBox = null;
    pinchStartMidClient = null;
  }

  if (currentTool === 'pen' && isDraggingHandle && activePathEl && anchors.length > 0) {
    recordHistory();
  }
  if (currentTool === 'select' && isDraggingObject && hasMovedObject) {
    recordHistory();
  }

  isPanning = false;
  isDraggingHandle = false;
  dragIndex = -1;
  anchorOrigin = null;
  hasDraggedHandleEnough = false;
  isDraggingObject = false;
  moveOrigItems = [];
  hasMovedObject = false;
}

svg.addEventListener('pointerup', handlePointerEnd);
svg.addEventListener('pointercancel', handlePointerEnd);

function setActiveTool(toolName) {
  currentTool = toolName;
  document.getElementById('tool-pen').classList.toggle('active', toolName === 'pen');
  document.getElementById('tool-select').classList.toggle('active', toolName === 'select');
  document.getElementById('tool-pan').classList.toggle('active', toolName === 'pan');
}

document.getElementById('tool-pen').addEventListener('click', () => setActiveTool('pen'));
document.getElementById('tool-select').addEventListener('click', () => setActiveTool('select'));
document.getElementById('tool-pan').addEventListener('click', () => setActiveTool('pan'));

document.getElementById('toggle-grid').addEventListener('click', (e) => {
  snapEnabled = !snapEnabled;
  e.target.textContent = `Snap Grid: ${snapEnabled ? 'ON' : 'OFF'}`;
  e.target.classList.toggle('active', snapEnabled);
});

document.getElementById('close-path').addEventListener('click', closeActivePath);

document.getElementById('finish-path').addEventListener('click', () => {
  activePathEl = null;
  anchors = [];
  renderOverlay();
  recordHistory();
  statusEl.textContent = 'Path terbuka dilepas.';
});

undoBtn.addEventListener('click', undo);
redoBtn.addEventListener('click', redo);

document.getElementById('zoom-in').addEventListener('click', () => zoomBy(0.8));
document.getElementById('zoom-out').addEventListener('click', () => zoomBy(1.25));

document.getElementById('clear-canvas').addEventListener('click', () => {
  drawingLayer.innerHTML = '';
  overlayLayer.innerHTML = '';
  activePathEl = null;
  anchors = [];
  selectedPaths = [];
  recordHistory();
  statusEl.textContent = 'Kanvas dibersihkan.';
});

recordHistory();

window.VectorApp = {
  recordHistory,
  getSelectedPaths,
  setSelection
};
ist.toggle('active', toolName === 'pen');
  document.getElementById('tool-select').classList.toggle('active', toolName === 'select');
  document.getElementById('tool-pan').classList.toggle('active', toolName === 'pan');
}

document.getElementById('tool-pen').addEventListener('click', () => setActiveTool('pen'));
document.getElementById('tool-select').addEventListener('click', () => setActiveTool('select'));
document.getElementById('tool-pan').addEventListener('click', () => setActiveTool('pan'));

document.getElementById('toggle-grid').addEventListener('click', (e) => {
  snapEnabled = !snapEnabled;
  e.target.textContent = `Snap Grid: ${snapEnabled ? 'ON' : 'OFF'}`;
  e.target.classList.toggle('active', snapEnabled);
});

document.getElementById('close-path').addEventListener('click', closeActivePath);

document.getElementById('finish-path').addEventListener('click', () => {
  activePathEl = null;
  anchors = [];
  renderOverlay();
  recordHistory();
  statusEl.textContent = 'Path terbuka dilepas.';
});

undoBtn.addEventListener('click', undo);
redoBtn.addEventListener('click', redo);

document.getElementById('zoom-in').addEventListener('click', () => zoomBy(0.8));
document.getElementById('zoom-out').addEventListener('click', () => zoomBy(1.25));

document.getElementById('clear-canvas').addEventListener('click', () => {
  drawingLayer.innerHTML = '';
  overlayLayer.innerHTML = '';
  activePathEl = null;
  anchors = [];
  selectedPathEl = null;
  recordHistory();
  statusEl.textContent = 'Kanvas dibersihkan.';
});

// Simpan snapshot awal kosong
recordHistory();

window.VectorApp = {
  recordHistory
};
