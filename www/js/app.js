(function () {
  var svg = document.getElementById('canvas');
  var drawingLayer = document.getElementById('drawing-layer');
  var overlayLayer = document.getElementById('overlay-layer');
  var statusEl = document.getElementById('status');

  var undoBtn = document.getElementById('undo-btn');
  var redoBtn = document.getElementById('redo-btn');
  var fillInput = document.getElementById('fill-color');
  var strokeInput = document.getElementById('stroke-color');

  function setStatus(msg, isErr) {
    if (!statusEl) return;
    statusEl.textContent = msg;
    if (isErr) {
      statusEl.classList.add('error');
    } else {
      statusEl.classList.remove('error');
    }
  }

  if (!svg || !drawingLayer || !overlayLayer) {
    setStatus('Elemen kanvas SVG tidak ditemukan.', true);
    return;
  }

  var GRID_SIZE = 20;
  var snapEnabled = true;
  var currentTool = 'pen';

  var anchors = [];
  var activePathEl = null;
  var isDraggingHandle = false;
  var dragIndex = -1;
  var anchorOrigin = null;
  var hasDraggedHandleEnough = false;

  var selectedPaths = [];
  var isDraggingObject = false;
  var moveStartSvg = { x: 0, y: 0 };
  var moveOrigItems = [];
  var hasMovedObject = false;

  var viewBox = { x: 0, y: 0, w: 800, h: 600 };
  var activePointers = new Map();
  var isPanning = false;
  var panStart = { x: 0, y: 0 };
  var pinchStartDist = 0;
  var pinchStartViewBox = null;
  var pinchStartMidClient = null;

  var historyStack = [];
  var historyIndex = -1;

  function updateHistoryButtons() {
    if (undoBtn) undoBtn.disabled = historyIndex <= 0;
    if (redoBtn) redoBtn.disabled = historyIndex >= historyStack.length - 1;
  }

  function recordHistory() {
    var snapshot = drawingLayer.innerHTML;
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
    var rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    var normX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    var normY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));

    var anchorSvgX = viewBox.x + normX * viewBox.w;
    var anchorSvgY = viewBox.y + normY * viewBox.h;

    var newW = Math.max(120, Math.min(4000, viewBox.w * factor));
    var newH = Math.max(90, Math.min(3000, viewBox.h * factor));

    viewBox.x = anchorSvgX - normX * newW;
    viewBox.y = anchorSvgY - normY * newH;
    viewBox.w = newW;
    viewBox.h = newH;

    updateViewBox();
    var zoomPercent = Math.round((800 / viewBox.w) * 100);
    setStatus('Zoom: ' + zoomPercent + '%');
  }

  function zoomBy(factor) {
    var rect = svg.getBoundingClientRect();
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
    var rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    var scaleX = viewBox.w / rect.width;
    var scaleY = viewBox.h / rect.height;
    return {
      x: viewBox.x + (clientX - rect.left) * scaleX,
      y: viewBox.y + (clientY - rect.top) * scaleY
    };
  }

  function buildSvgPathData(pts, closed) {
    if (!pts || pts.length === 0) return '';
    var d = 'M ' + formatNum(pts[0].x) + ' ' + formatNum(pts[0].y);
    for (var i = 1; i < pts.length; i++) {
      var prev = pts[i - 1];
      var curr = pts[i];
      var c1x = prev.cp2x !== undefined ? prev.cp2x : prev.x;
      var c1y = prev.cp2y !== undefined ? prev.cp2y : prev.y;
      var c2x = curr.cp1x !== undefined ? curr.cp1x : curr.x;
      var c2y = curr.cp1y !== undefined ? curr.cp1y : curr.y;
      d += ' C ' + formatNum(c1x) + ' ' + formatNum(c1y) + ', ' + formatNum(c2x) + ' ' + formatNum(c2y) + ', ' + formatNum(curr.x) + ' ' + formatNum(curr.y);
    }
    if (closed && pts.length > 2) {
      var last = pts[pts.length - 1];
      var first = pts[0];
      var lc1x = last.cp2x !== undefined ? last.cp2x : last.x;
      var lc1y = last.cp2y !== undefined ? last.cp2y : last.y;
      var fc2x = first.cp1x !== undefined ? first.cp1x : first.x;
      var fc2y = first.cp1y !== undefined ? first.cp1y : first.y;
      d += ' C ' + formatNum(lc1x) + ' ' + formatNum(lc1y) + ', ' + formatNum(fc2x) + ' ' + formatNum(fc2y) + ', ' + formatNum(first.x) + ' ' + formatNum(first.y) + ' Z';
    }
    return d;
  }

  function shiftNumbersInPathData(d, dx, dy) {
    if (!d) return d;
    var index = 0;
    return d.replace(/-?\d+(?:\.\d+)?/g, function (token) {
      var num = Number(token);
      if (Number.isNaN(num)) return token;
      var shifted = index % 2 === 0 ? num + dx : num + dy;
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
    var idx = selectedPaths.indexOf(targetPath);
    if (idx >= 0) {
      selectedPaths.splice(idx, 1);
    } else {
      selectedPaths.push(targetPath);
    }
    renderOverlay();
    setStatus(selectedPaths.length + ' objek terpilih.');
  }

  function applyColorsToSelection() {
    var targets = getSelectedPaths();
    if (targets.length === 0) return;
    var fillVal = fillInput ? fillInput.value : '#3b82f6';
    var strokeVal = strokeInput ? strokeInput.value : '#60a5fa';
    targets.forEach(function (el) {
      el.setAttribute('fill', fillVal);
      el.setAttribute('fill-opacity', '0.35');
      el.setAttribute('stroke', strokeVal);
    });
    recordHistory();
    setStatus('Warna diterapkan ke ' + targets.length + ' objek terpilih.');
  }

  function duplicateSelected() {
    var targets = getSelectedPaths();
    if (targets.length === 0) {
      setStatus('Pilih minimal 1 objek untuk diduplikat.');
      return;
    }
    var offset = snapEnabled ? GRID_SIZE : 20;
    var created = [];
    targets.forEach(function (el) {
      var clone = el.cloneNode(true);
      var shiftedD = shiftNumbersInPathData(clone.getAttribute('d'), offset, offset);
      clone.setAttribute('d', shiftedD);
      drawingLayer.appendChild(clone);
      created.push(clone);
    });
    setSelection(created);
    recordHistory();
    setStatus(created.length + ' objek diduplikat.');
  }

  function deleteSelected() {
    var targets = getSelectedPaths();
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
    var finishedEl = activePathEl;
    activePathEl = null;
    anchors = [];
    selectedPaths = [finishedEl];
    renderOverlay();
    recordHistory();
    setStatus('Path berhasil ditutup.');
  }

  function renderSelectionBoxes() {
    getSelectedPaths().forEach(function (el) {
      var bbox;
      try {
        bbox = el.getBBox();
      } catch (e) {
        return;
      }
      if (!bbox || (bbox.width === 0 && bbox.height === 0)) return;

      var box = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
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
        var line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', pt.x);
        line.setAttribute('y1', pt.y);
        line.setAttribute('x2', pt.cp2x);
        line.setAttribute('y2', pt.cp2y);
        line.setAttribute('stroke', '#38bdf8');
        line.setAttribute('stroke-width', '1');
        overlayLayer.appendChild(line);

        var handle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        handle.setAttribute('cx', pt.cp2x);
        handle.setAttribute('cy', pt.cp2y);
        handle.setAttribute('r', '4');
        handle.setAttribute('fill', '#38bdf8');
        overlayLayer.appendChild(handle);
      }

      var node = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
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
      var fillVal = fillInput ? fillInput.value : '#3b82f6';
      var strokeVal = strokeInput ? strokeInput.value : '#60a5fa';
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
    var pts = Array.from(activePointers.values());
    return pts.length >= 2 ? [pts[0], pts[1]] : null;
  }

  function distanceBetween(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  function midpointBetween(a, b) {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  function onPointerDown(e) {
    e.preventDefault();
    var pid = e.pointerId !== undefined ? e.pointerId : 1;
    activePointers.set(pid, { x: e.clientX, y: e.clientY });

    var twoPts = getTwoPointers();
    if (twoPts) {
      isDraggingHandle = false;
      isDraggingObject = false;
      isPanning = false;
      pinchStartDist = Math.max(10, distanceBetween(twoPts[0], twoPts[1]));
      pinchStartMidClient = midpointBetween(twoPts[0], twoPts[1]);
      pinchStartViewBox = { x: viewBox.x, y: viewBox.y, w: viewBox.w, h: viewBox.h };
      return;
    }

    var pt = clientToSvg(e.clientX, e.clientY);

    if (currentTool === 'pan') {
      isPanning = true;
      panStart = { x: e.clientX, y: e.clientY };
      return;
    }

    if (currentTool === 'select') {
      var targetPath = e.target && e.target.closest ? e.target.closest('#drawing-layer path') : null;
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
      var sx = snap(pt.x);
      var sy = snap(pt.y);

      if (anchors.length > 2) {
        var first = anchors[0];
        var dist = Math.hypot(pt.x - first.x, pt.y - first.y);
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
  }

  function onPointerMove(e) {
    var pid = e.pointerId !== undefined ? e.pointerId : 1;
    if (!activePointers.has(pid)) return;
    e.preventDefault();
    activePointers.set(pid, { x: e.clientX, y: e.clientY });

    var twoPts = getTwoPointers();
    if (twoPts && pinchStartViewBox && pinchStartMidClient) {
      var currDist = Math.max(10, distanceBetween(twoPts[0], twoPts[1]));
      var currMid = midpointBetween(twoPts[0], twoPts[1]);
      var scale = pinchStartDist / currDist;

      var newW = Math.max(120, Math.min(4000, pinchStartViewBox.w * scale));
      var newH = Math.max(90, Math.min(3000, pinchStartViewBox.h * scale));

      var rect = svg.getBoundingClientRect();
      var panDx = ((currMid.x - pinchStartMidClient.x) / rect.width) * newW;
      var panDy = ((currMid.y - pinchStartMidClient.y) / rect.height) * newH;

      var centerOffsetX = (pinchStartViewBox.w - newW) / 2;
      var centerOffsetY = (pinchStartViewBox.h - newH) / 2;

      viewBox.x = pinchStartViewBox.x + centerOffsetX - panDx;
      viewBox.y = pinchStartViewBox.y + centerOffsetY - panDy;
      viewBox.w = newW;
      viewBox.h = newH;

      updateViewBox();
      var zoomPercent = Math.round((800 / viewBox.w) * 100);
      setStatus('Zoom: ' + zoomPercent + '%');
      return;
    }

    if (isPanning) {
      var pRect = svg.getBoundingClientRect();
      var pDx = ((e.clientX - panStart.x) / pRect.width) * viewBox.w;
      var pDy = ((e.clientY - panStart.y) / pRect.height) * viewBox.h;
      viewBox.x -= pDx;
      viewBox.y -= pDy;
      updateViewBox();
      panStart = { x: e.clientX, y: e.clientY };
      return;
    }

    if (currentTool === 'select' && isDraggingObject && moveOrigItems.length > 0) {
      var mPt = clientToSvg(e.clientX, e.clientY);
      var dx = mPt.x - moveStartSvg.x;
      var dy = mPt.y - moveStartSvg.y;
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
      var hPt = clientToSvg(e.clientX, e.clientY);
      var dragDist = Math.hypot(hPt.x - anchorOrigin.x, hPt.y - anchorOrigin.y);
      if (dragDist > 5) {
        hasDraggedHandleEnough = true;
      }

      var anchor = anchors[dragIndex];
      if (hasDraggedHandleEnough) {
        var hx = snap(hPt.x);
        var hy = snap(hPt.y);
        anchor.cp2x = hx;
        anchor.cp2y = hy;
        var hdx = hx - anchor.x;
        var hdy = hy - anchor.y;
        anchor.cp1x = anchor.x - hdx;
        anchor.cp1y = anchor.y - hdy;
      } else {
        delete anchor.cp1x;
        delete anchor.cp1y;
        delete anchor.cp2x;
        delete anchor.cp2y;
      }

      activePathEl.setAttribute('d', buildSvgPathData(anchors, false));
      renderOverlay();
    }
  }

  function handlePointerEnd(e) {
    var pid = e.pointerId !== undefined ? e.pointerId : 1;
    activePointers.delete(pid);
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

  svg.addEventListener('pointerdown', onPointerDown, { passive: false });
  svg.addEventListener('pointermove', onPointerMove, { passive: false });
  svg.addEventListener('pointerup', handlePointerEnd);
  svg.addEventListener('pointercancel', handlePointerEnd);

  function setActiveTool(toolName) {
    currentTool = toolName;
    var penBtn = document.getElementById('tool-pen');
    var selBtn = document.getElementById('tool-select');
    var panBtn = document.getElementById('tool-pan');
    if (penBtn) penBtn.classList.toggle('active', toolName === 'pen');
    if (selBtn) selBtn.classList.toggle('active', toolName === 'select');
    if (panBtn) panBtn.classList.toggle('active', toolName === 'pan');
    setStatus('Tool aktif: ' + toolName.toUpperCase());
  }

  function bindClick(id, fn) {
    var el = document.getElementById(id);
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
ndle);
      }

      var node = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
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
      var fillVal = fillInput ? fillInput.value : '#3b82f6';
      var strokeVal = strokeInput ? strokeInput.value : '#60a5fa';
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
    var pts = Array.from(activePointers.values());
    return pts.length >= 2 ? [pts[0], pts[1]] : null;
  }

  function distanceBetween(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  function midpointBetween(a, b) {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  function onPointerDown(e) {
    e.preventDefault();
    var pid = e.pointerId !== undefined ? e.pointerId : 1;
    activePointers.set(pid, { x: e.clientX, y: e.clientY });

    var twoPts = getTwoPointers();
    if (twoPts) {
      isDraggingHandle = false;
      isDraggingObject = false;
      isPanning = false;
      pinchStartDist = Math.max(10, distanceBetween(twoPts[0], twoPts[1]));
      pinchStartMidClient = midpointBetween(twoPts[0], twoPts[1]);
      pinchStartViewBox = { x: viewBox.x, y: viewBox.y, w: viewBox.w, h: viewBox.h };
      return;
    }

    var pt = clientToSvg(e.clientX, e.clientY);

    if (currentTool === 'pan') {
      isPanning = true;
      panStart = { x: e.clientX, y: e.clientY };
      return;
    }

    if (currentTool === 'select') {
      var targetPath = e.target && e.target.closest ? e.target.closest('#drawing-layer path') : null;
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
      var sx = snap(pt.x);
      var sy = snap(pt.y);

      if (anchors.length > 2) {
        var first = anchors[0];
        var dist = Math.hypot(pt.x - first.x, pt.y - first.y);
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
  }

  function onPointerMove(e) {
    var pid = e.pointerId !== undefined ? e.pointerId : 1;
    if (!activePointers.has(pid)) return;
    e.preventDefault();
    activePointers.set(pid, { x: e.clientX, y: e.clientY });

    var twoPts = getTwoPointers();
    if (twoPts && pinchStartViewBox && pinchStartMidClient) {
      var currDist = Math.max(10, distanceBetween(twoPts[0], twoPts[1]));
      var currMid = midpointBetween(twoPts[0], twoPts[1]);
      var scale = pinchStartDist / currDist;

      var newW = Math.max(120, Math.min(4000, pinchStartViewBox.w * scale));
      var newH = Math.max(90, Math.min(3000, pinchStartViewBox.h * scale));

      var rect = svg.getBoundingClientRect();
      var panDx = ((currMid.x - pinchStartMidClient.x) / rect.width) * newW;
      var panDy = ((currMid.y - pinchStartMidClient.y) / rect.height) * newH;

      var centerOffsetX = (pinchStartViewBox.w - newW) / 2;
      var centerOffsetY = (pinchStartViewBox.h - newH) / 2;

      viewBox.x = pinchStartViewBox.x + centerOffsetX - panDx;
      viewBox.y = pinchStartViewBox.y + centerOffsetY - panDy;
      viewBox.w = newW;
      viewBox.h = newH;

      updateViewBox();
      var zoomPercent = Math.round((800 / viewBox.w) * 100);
      setStatus('Zoom: ' + zoomPercent + '%');
      return;
    }

    if (isPanning) {
      var pRect = svg.getBoundingClientRect();
      var pDx = ((e.clientX - panStart.x) / pRect.width) * viewBox.w;
      var pDy = ((e.clientY - panStart.y) / pRect.height) * viewBox.h;
      viewBox.x -= pDx;
      viewBox.y -= pDy;
      updateViewBox();
      panStart = { x: e.clientX, y: e.clientY };
      return;
    }

    if (currentTool === 'select' && isDraggingObject && moveOrigItems.length > 0) {
      var mPt = clientToSvg(e.clientX, e.clientY);
      var dx = mPt.x - moveStartSvg.x;
      var dy = mPt.y - moveStartSvg.y;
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
      var hPt = clientToSvg(e.clientX, e.clientY);
      var dragDist = Math.hypot(hPt.x - anchorOrigin.x, hPt.y - anchorOrigin.y);
      if (dragDist > 5) {
        hasDraggedHandleEnough = true;
      }

      var anchor = anchors[dragIndex];
      if (hasDraggedHandleEnough) {
        var hx = snap(hPt.x);
        var hy = snap(hPt.y);
        anchor.cp2x = hx;
        anchor.cp2y = hy;
        var hdx = hx - anchor.x;
        var hdy = hy - anchor.y;
        anchor.cp1x = anchor.x - hdx;
        anchor.cp1y = anchor.y - hdy;
      } else {
        delete anchor.cp1x;
        delete anchor.cp1y;
        delete anchor.cp2x;
        delete anchor.cp2y;
      }

      activePathEl.setAttribute('d', buildSvgPathData(anchors, false));
      renderOverlay();
    }
  }

  function handlePointerEnd(e) {
    var pid = e.pointerId !== undefined ? e.pointerId : 1;
    activePointers.delete(pid);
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

  svg.addEventListener('pointerdown', onPointerDown, { passive: false });
  svg.addEventListener('pointermove', onPointerMove, { passive: false });
  svg.addEventListener('pointerup', handlePointerEnd);
  svg.addEventListener('pointercancel', handlePointerEnd);

  function setActiveTool(toolName) {
    currentTool = toolName;
    var penBtn = document.getElementById('tool-pen');
    var selBtn = document.getElementById('tool-select');
    var panBtn = document.getElementById('tool-pan');
    if (penBtn) penBtn.classList.toggle('active', toolName === 'pen');
    if (selBtn) selBtn.classList.toggle('active', toolName === 'select');
    if (panBtn) panBtn.classList.toggle('active', toolName === 'pan');
    setStatus('Tool aktif: ' + toolName.toUpperCase());
  }

  function bindClick(id, fn) {
    var el = document.getElementById(id);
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
