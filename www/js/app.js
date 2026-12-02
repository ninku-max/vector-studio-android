(function () {
  var svg = document.getElementById('canvas');
  var drawingLayer = document.getElementById('drawing-layer');
  var (function () {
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
    statusEl.className = isErr ? 'hint error' : 'hint';
  }

  if (!svg || !drawingLayer || !overlayLayer) {
    setStatus('Kanvas SVG tidak ditemukan.', true);
    return;
  }

  var GRID = 20;
  var snapOn = true;
  var tool = 'pen';

  var anchors = [];
  var activePath = null;
  var draggingHandle = false;
  var dragIdx = -1;
  var anchorStart = null;
  var movedHandle = false;

  var selected = [];
  var draggingObj = false;
  var moveStart = { x: 0, y: 0 };
  var moveOrig = [];
  var movedObj = false;

  var vb = { x: 0, y: 0, w: 800, h: 600 };
  var pointers = new Map();
  var panning = false;
  var panStart = { x: 0, y: 0 };
  var pinchDist0 = 0;
  var pinchVb0 = null;
  var pinchMid0 = null;

  var hist = [];
  var histIdx = -1;

  function syncUndoRedo() {
    if (undoBtn) undoBtn.disabled = histIdx <= 0;
    if (redoBtn) redoBtn.disabled = histIdx >= hist.length - 1;
  }

  function pushHist() {
    var snapHtml = drawingLayer.innerHTML;
    if (histIdx >= 0 && hist[histIdx] === snapHtml) return;
    hist = hist.slice(0, histIdx + 1);
    hist.push(snapHtml);
    histIdx = hist.length - 1;
    syncUndoRedo();
  }

  function applyHist(snapHtml) {
    drawingLayer.innerHTML = snapHtml;
    activePath = null;
    anchors = [];
    selected = [];
    drawOverlay();
    syncUndoRedo();
  }

  function doUndo() {
    if (histIdx <= 0) return;
    histIdx--;
    applyHist(hist[histIdx]);
    setStatus('Undo');
  }

  function doRedo() {
    if (histIdx >= hist.length - 1) return;
    histIdx++;
    applyHist(hist[histIdx]);
    setStatus('Redo');
  }

  function applyVb() {
    svg.setAttribute('viewBox', vb.x + ' ' + vb.y + ' ' + vb.w + ' ' + vb.h);
  }

  function zoomAt(factor, cx, cy) {
    var r = svg.getBoundingClientRect();
    if (!r.width || !r.height) return;
    var nx = Math.max(0, Math.min(1, (cx - r.left) / r.width));
    var ny = Math.max(0, Math.min(1, (cy - r.top) / r.height));
    var ax = vb.x + nx * vb.w;
    var ay = vb.y + ny * vb.h;
    var nw = Math.max(120, Math.min(4000, vb.w * factor));
    var nh = Math.max(90, Math.min(3000, vb.h * factor));
    vb.x = ax - nx * nw;
    vb.y = ay - ny * nh;
    vb.w = nw;
    vb.h = nh;
    applyVb();
    setStatus('Zoom: ' + Math.round((800 / vb.w) * 100) + '%');
  }

  function zoomStep(factor) {
    var r = svg.getBoundingClientRect();
    zoomAt(factor, r.left + r.width / 2, r.top + r.height / 2);
  }

  function num(n) {
    return Number(Number(n).toFixed(2));
  }

  function snapVal(v) {
    return snapOn ? Math.round(v / GRID) * GRID : num(v);
  }

  function toSvgPt(cx, cy) {
    var r = svg.getBoundingClientRect();
    if (!r.width || !r.height) return { x: 0, y: 0 };
    return {
      x: vb.x + ((cx - r.left) / r.width) * vb.w,
      y: vb.y + ((cy - r.top) / r.height) * vb.h
    };
  }

  function makePathD(pts, closed) {
    if (!pts || !pts.length) return '';
    var d = 'M ' + num(pts[0].x) + ' ' + num(pts[0].y);
    for (var i = 1; i < pts.length; i++) {
      var p = pts[i - 1];
      var c = pts[i];
      var x1 = p.cp2x !== undefined ? p.cp2x : p.x;
      var y1 = p.cp2y !== undefined ? p.cp2y : p.y;
      var x2 = c.cp1x !== undefined ? c.cp1x : c.x;
      var y2 = c.cp1y !== undefined ? c.cp1y : c.y;
      d += ' C ' + num(x1) + ' ' + num(y1) + ', ' + num(x2) + ' ' + num(y2) + ', ' + num(c.x) + ' ' + num(c.y);
    }
    if (closed && pts.length > 2) {
      var last = pts[pts.length - 1];
      var first = pts[0];
      var lx1 = last.cp2x !== undefined ? last.cp2x : last.x;
      var ly1 = last.cp2y !== undefined ? last.cp2y : last.y;
      var fx2 = first.cp1x !== undefined ? first.cp1x : first.x;
      var fy2 = first.cp1y !== undefined ? first.cp1y : first.y;
      d += ' C ' + num(lx1) + ' ' + num(ly1) + ', ' + num(fx2) + ' ' + num(fy2) + ', ' + num(first.x) + ' ' + num(first.y) + ' Z';
    }
    return d;
  }

  function shiftD(d, dx, dy) {
    if (!d) return d;
    var k = 0;
    return d.replace(/-?\d+(?:\.\d+)?/g, function (tok) {
      var val = Number(tok);
      if (Number.isNaN(val)) return tok;
      var out = k % 2 === 0 ? val + dx : val + dy;
      k++;
      return String(num(out));
    });
  }

  function getSel() {
    selected = selected.filter(function (el) { return el && el.isConnected; });
    return selected;
  }

  function setSel(list) {
    selected = Array.from(new Set(list || [])).filter(function (el) { return el && el.isConnected; });
    drawOverlay();
  }

  function toggleSel(el) {
    var idx = selected.indexOf(el);
    if (idx >= 0) selected.splice(idx, 1);
    else selected.push(el);
    drawOverlay();
    setStatus(selected.length + ' objek terpilih.');
  }

  function applyColor() {
    var list = getSel();
    if (!list.length) return;
    var f = fillInput ? fillInput.value : '#3b82f6';
    var s = strokeInput ? strokeInput.value : '#60a5fa';
    list.forEach(function (el) {
      el.setAttribute('fill', f);
      el.setAttribute('fill-opacity', '0.35');
      el.setAttribute('stroke', s);
    });
    pushHist();
    setStatus('Warna diterapkan.');
  }

  function dupSel() {
    var list = getSel();
    if (!list.length) {
      setStatus('Pilih objek untuk diduplikat.');
      return;
    }
    var step = snapOn ? GRID : 20;
    var out = [];
    list.forEach(function (el) {
      var clone = el.cloneNode(true);
      clone.setAttribute('d', shiftD(clone.getAttribute('d'), step, step));
      drawingLayer.appendChild(clone);
      out.push(clone);
    });
    setSel(out);
    pushHist();
    setStatus(out.length + ' objek diduplikat.');
  }

  function delSel() {
    var list = getSel();
    if (!list.length) {
      setStatus('Tidak ada objek terpilih.');
      return;
    }
    list.forEach(function (el) { el.remove(); });
    selected = [];
    drawOverlay();
    pushHist();
    setStatus(list.length + ' objek dihapus.');
  }

  function closePathNow() {
    if (!activePath || anchors.length < 3) {
      setStatus('Buat minimal 3 titik untuk menutup path.');
      return;
    }
    activePath.setAttribute('d', makePathD(anchors, true));
    var doneEl = activePath;
    activePath = null;
    anchors = [];
    selected = [doneEl];
    drawOverlay();
    pushHist();
    setStatus('Path ditutup.');
  }

  function drawOverlay() {
    overlayLayer.innerHTML = '';
    getSel().forEach(function (el) {
      var bb;
      try { bb = el.getBBox(); } catch (err) { return; }
      if (!bb || (!bb.width && !bb.height)) return;
      var box = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      box.setAttribute('x', bb.x - 4);
      box.setAttribute('y', bb.y - 4);
      box.setAttribute('width', bb.width + 8);
      box.setAttribute('height', bb.height + 8);
      box.setAttribute('fill', 'none');
      box.setAttribute('stroke', '#f59e0b');
      box.setAttribute('stroke-width', '1.5');
      box.setAttribute('stroke-dasharray', '5 3');
      overlayLayer.appendChild(box);
    });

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

        var hdl = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        hdl.setAttribute('cx', pt.cp2x);
        hdl.setAttribute('cy', pt.cp2y);
        hdl.setAttribute('r', '4');
        hdl.setAttribute('fill', '#38bdf8');
        overlayLayer.appendChild(hdl);
      }

      var nd = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      nd.setAttribute('x', pt.x - 4);
      nd.setAttribute('y', pt.y - 4);
      nd.setAttribute('width', '8');
      nd.setAttribute('height', '8');
      nd.setAttribute('fill', idx === 0 ? '#22c55e' : '#ffffff');
      nd.setAttribute('stroke', '#2563eb');
      nd.setAttribute('stroke-width', '1.5');
      overlayLayer.appendChild(nd);
    });
  }

  function ensureActivePath() {
    if (!activePath) {
      activePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      activePath.setAttribute('fill', fillInput ? fillInput.value : '#3b82f6');
      activePath.setAttribute('fill-opacity', '0.25');
      activePath.setAttribute('stroke', strokeInput ? strokeInput.value : '#60a5fa');
      activePath.setAttribute('stroke-width', '2');
      drawingLayer.appendChild(activePath);
      anchors = [];
      selected = [];
    }
  }

  function twoPtrs() {
    var arr = Array.from(pointers.values());
    return arr.length >= 2 ? [arr[0], arr[1]] : null;
  }

  function dist2(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  function mid2(a, b) {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  function downHandler(e) {
    e.preventDefault();
    var id = e.pointerId !== undefined ? e.pointerId : 1;
    pointers.set(id, { x: e.clientX, y: e.clientY });

    var pair = twoPtrs();
    if (pair) {
      draggingHandle = false;
      draggingObj = false;
      panning = false;
      pinchDist0 = Math.max(10, dist2(pair[0], pair[1]));
      pinchMid0 = mid2(pair[0], pair[1]);
      pinchVb0 = { x: vb.x, y: vb.y, w: vb.w, h: vb.h };
      return;
    }

    var pt = toSvgPt(e.clientX, e.clientY);

    if (tool === 'pan') {
      panning = true;
      panStart = { x: e.clientX, y: e.clientY };
      return;
    }

    if (tool === 'select') {
      var hit = e.target && e.target.closest ? e.target.closest('#drawing-layer path') : null;
      if (hit) {
        if (!selected.includes(hit)) toggleSel(hit);
        draggingObj = true;
        movedObj = false;
        moveStart = pt;
        moveOrig = getSel().map(function (el) {
          return { el: el, d: el.getAttribute('d') };
        });
        setStatus(selected.length + ' objek terpilih.');
      } else {
        selected = [];
        drawOverlay();
        setStatus('Seleksi dilepas.');
      }
      return;
    }

    if (tool === 'pen') {
      ensureActivePath();
      var sx = snapVal(pt.x);
      var sy = snapVal(pt.y);
      if (anchors.length > 2) {
        var first = anchors[0];
        if (Math.hypot(pt.x - first.x, pt.y - first.y) < 14) {
          closePathNow();
          return;
        }
      }
      anchors.push({ x: sx, y: sy });
      dragIdx = anchors.length - 1;
      anchorStart = { x: sx, y: sy };
      movedHandle = false;
      draggingHandle = true;
      activePath.setAttribute('d', makePathD(anchors, false));
      drawOverlay();
      setStatus('Titik #' + anchors.length + ' (' + sx + ', ' + sy + ')');
    }
  }

  function moveHandler(e) {
    var id = e.pointerId !== undefined ? e.pointerId : 1;
    if (!pointers.has(id)) return;
    e.preventDefault();
    pointers.set(id, { x: e.clientX, y: e.clientY });

    var pair = twoPtrs();
    if (pair && pinchVb0 && pinchMid0) {
      var dNow = Math.max(10, dist2(pair[0], pair[1]));
      var mNow = mid2(pair[0], pair[1]);
      var sc = pinchDist0 / dNow;
      var nw = Math.max(120, Math.min(4000, pinchVb0.w * sc));
      var nh = Math.max(90, Math.min(3000, pinchVb0.h * sc));
      var r = svg.getBoundingClientRect();
      var pdx = ((mNow.x - pinchMid0.x) / r.width) * nw;
      var pdy = ((mNow.y - pinchMid0.y) / r.height) * nh;
      vb.x = pinchVb0.x + (pinchVb0.w - nw) / 2 - pdx;
      vb.y = pinchVb0.y + (pinchVb0.h - nh) / 2 - pdy;
      vb.w = nw;
      vb.h = nh;
      applyVb();
      setStatus('Zoom: ' + Math.round((800 / vb.w) * 100) + '%');
      return;
    }

    if (panning) {
      var pr = svg.getBoundingClientRect();
      vb.x -= ((e.clientX - panStart.x) / pr.width) * vb.w;
      vb.y -= ((e.clientY - panStart.y) / pr.height) * vb.h;
      applyVb();
      panStart = { x: e.clientX, y: e.clientY };
      return;
    }

    if (tool === 'select' && draggingObj && moveOrig.length) {
      var mPt = toSvgPt(e.clientX, e.clientY);
      var dx = mPt.x - moveStart.x;
      var dy = mPt.y - moveStart.y;
      if (snapOn) {
        dx = snapVal(dx);
        dy = snapVal(dy);
      }
      if (dx || dy) {
        movedObj = true;
        moveOrig.forEach(function (item) {
          item.el.setAttribute('d', shiftD(item.d, dx, dy));
        });
        drawOverlay();
      }
      return;
    }

    if (tool === 'pen' && draggingHandle && dragIdx >= 0 && anchorStart) {
      var hPt = toSvgPt(e.clientX, e.clientY);
      if (Math.hypot(hPt.x - anchorStart.x, hPt.y - anchorStart.y) > 5) {
        movedHandle = true;
      }
      var anc = anchors[dragIdx];
      if (movedHandle) {
        var hx = snapVal(hPt.x);
        var hy = snapVal(hPt.y);
        anc.cp2x = hx;
        anc.cp2y = hy;
        anc.cp1x = anc.x - (hx - anc.x);
        anc.cp1y = anc.y - (hy - anc.y);
      } else {
        delete anc.cp1x;
        delete anc.cp1y;
        delete anc.cp2x;
        delete anc.cp2y;
      }
      activePath.setAttribute('d', makePathD(anchors, false));
      drawOverlay();
    }
  }

  function upHandler(e) {
    var id = e.pointerId !== undefined ? e.pointerId : 1;
    pointers.delete(id);
    if (pointers.size < 2) {
      pinchDist0 = 0;
      pinchVb0 = null;
      pinchMid0 = null;
    }
    if (tool === 'pen' && draggingHandle && activePath && anchors.length) pushHist();
    if (tool === 'select' && draggingObj && movedObj) pushHist();

    panning = false;
    draggingHandle = false;
    dragIdx = -1;
    anchorStart = null;
    movedHandle = false;
    draggingObj = false;
    moveOrig = [];
    movedObj = false;
  }

  svg.addEventListener('pointerdown', downHandler, { passive: false });
  svg.addEventListener('pointermove', moveHandler, { passive: false });
  svg.addEventListener('pointerup', upHandler);
  svg.addEventListener('pointercancel', upHandler);

  function setTool(nextTool) {
    tool = nextTool;
    var p = document.getElementById('tool-pen');
    var s = document.getElementById('tool-select');
    var n = document.getElementById('tool-pan');
    if (p) p.classList.toggle('active', nextTool === 'pen');
    if (s) s.classList.toggle('active', nextTool === 'select');
    if (n) n.classList.toggle('active', nextTool === 'pan');
    setStatus('Tool: ' + nextTool.toUpperCase());
  }

  function onBtn(id, fn) {
    var el = document.getElementById(id);
    if (el) el.addEventListener('click', fn);
  }

  onBtn('tool-pen', function () { setTool('pen'); });
  onBtn('tool-select', function () { setTool('select'); });
  onBtn('tool-pan', function () { setTool('pan'); });

  onBtn('toggle-grid', function (e) {
    snapOn = !snapOn;
    e.currentTarget.textContent = 'Snap Grid: ' + (snapOn ? 'ON' : 'OFF');
    e.currentTarget.classList.toggle('active', snapOn);
    setStatus('Snap Grid ' + (snapOn ? 'ON' : 'OFF'));
  });

  onBtn('close-path', closePathNow);
  onBtn('finish-path', function () {
    activePath = null;
    anchors = [];
    drawOverlay();
    pushHist();
    setStatus('Path dilepas.');
  });

  onBtn('duplicate-selected', dupSel);
  onBtn('delete-selected', delSel);
  if (fillInput) fillInput.addEventListener('input', applyColor);
  if (strokeInput) strokeInput.addEventListener('input', applyColor);

  onBtn('undo-btn', doUndo);
  onBtn('redo-btn', doRedo);
  onBtn('zoom-in', function () { zoomStep(0.8); });
  onBtn('zoom-out', function () { zoomStep(1.25); });

  onBtn('clear-canvas', function () {
    drawingLayer.innerHTML = '';
    overlayLayer.innerHTML = '';
    activePath = null;
    anchors = [];
    selected = [];
    pushHist();
    setStatus('Kanvas dibersihkan.');
  });

  pushHist();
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
    statusEl.className = isErr ? 'hint error' : 'hint';
  }

  if (!svg || !drawingLayer || !overlayLayer) {
    setStatus('Kanvas SVG tidak ditemukan.', true);
    return;
  }

  var GRID = 20;
  var snapOn = true;
  var tool = 'pen';

  var anchors = [];
  var activePath = null;
  var draggingHandle = false;
  var dragIdx = -1;
  var anchorStart = null;
  var movedHandle = false;

  var selected = [];
  var draggingObj = false;
  var moveStart = { x: 0, y: 0 };
  var moveOrig = [];
  var movedObj = false;

  var vb = { x: 0, y: 0, w: 800, h: 600 };
  var pointers = new Map();
  var panning = false;
  var panStart = { x: 0, y: 0 };
  var pinchDist0 = 0;
  var pinchVb0 = null;
  var pinchMid0 = null;

  var hist = [];
  var histIdx = -1;

  function syncUndoRedo() {
    if (undoBtn) undoBtn.disabled = histIdx <= 0;
    if (redoBtn) redoBtn.disabled = histIdx >= hist.length - 1;
  }

  function pushHist() {
    var snapHtml = drawingLayer.innerHTML;
    if (histIdx >= 0 && hist[histIdx] === snapHtml) return;
    hist = hist.slice(0, histIdx + 1);
    hist.push(snapHtml);
    histIdx = hist.length - 1;
    syncUndoRedo();
  }

  function applyHist(snapHtml) {
    drawingLayer.innerHTML = snapHtml;
    activePath = null;
    anchors = [];
    selected = [];
    drawOverlay();
    syncUndoRedo();
  }

  function doUndo() {
    if (histIdx <= 0) return;
    histIdx--;
    applyHist(hist[histIdx]);
    setStatus('Undo');
  }

  function doRedo() {
    if (histIdx >= hist.length - 1) return;
    histIdx++;
    applyHist(hist[histIdx]);
    setStatus('Redo');
  }

  function applyVb() {
    svg.setAttribute('viewBox', vb.x + ' ' + vb.y + ' ' + vb.w + ' ' + vb.h);
  }

  function zoomAt(factor, cx, cy) {
    var r = svg.getBoundingClientRect();
    if (!r.width || !r.height) return;
    var nx = Math.max(0, Math.min(1, (cx - r.left) / r.width));
    var ny = Math.max(0, Math.min(1, (cy - r.top) / r.height));
    var ax = vb.x + nx * vb.w;
    var ay = vb.y + ny * vb.h;
    var nw = Math.max(120, Math.min(4000, vb.w * factor));
    var nh = Math.max(90, Math.min(3000, vb.h * factor));
    vb.x = ax - nx * nw;
    vb.y = ay - ny * nh;
    vb.w = nw;
    vb.h = nh;
    applyVb();
    setStatus('Zoom: ' + Math.round((800 / vb.w) * 100) + '%');
  }

  function zoomStep(factor) {
    var r = svg.getBoundingClientRect();
    zoomAt(factor, r.left + r.width / 2, r.top + r.height / 2);
  }

  function num(n) {
    return Number(Number(n).toFixed(2));
  }

  function snapVal(v) {
    return snapOn ? Math.round(v / GRID) * GRID : num(v);
  }

  function toSvgPt(cx, cy) {
    var r = svg.getBoundingClientRect();
    if (!r.width || !r.height) return { x: 0, y: 0 };
    return {
      x: vb.x + ((cx - r.left) / r.width) * vb.w,
      y: vb.y + ((cy - r.top) / r.height) * vb.h
    };
  }

  function makePathD(pts, closed) {
    if (!pts || !pts.length) return '';
    var d = 'M ' + num(pts[0].x) + ' ' + num(pts[0].y);
    for (var i = 1; i < pts.length; i++) {
      var p = pts[i - 1];
      var c = pts[i];
      var x1 = p.cp2x !== undefined ? p.cp2x : p.x;
      var y1 = p.cp2y !== undefined ? p.cp2y : p.y;
      var x2 = c.cp1x !== undefined ? c.cp1x : c.x;
      var y2 = c.cp1y !== undefined ? c.cp1y : c.y;
      d += ' C ' + num(x1) + ' ' + num(y1) + ', ' + num(x2) + ' ' + num(y2) + ', ' + num(c.x) + ' ' + num(c.y);
    }
    if (closed && pts.length > 2) {
      var last = pts[pts.length - 1];
      var first = pts[0];
      var lx1 = last.cp2x !== undefined ? last.cp2x : last.x;
      var ly1 = last.cp2y !== undefined ? last.cp2y : last.y;
      var fx2 = first.cp1x !== undefined ? first.cp1x : first.x;
      var fy2 = first.cp1y !== undefined ? first.cp1y : first.y;
      d += ' C ' + num(lx1) + ' ' + num(ly1) + ', ' + num(fx2) + ' ' + num(fy2) + ', ' + num(first.x) + ' ' + num(first.y) + ' Z';
    }
    return d;
  }

  function shiftD(d, dx, dy) {
    if (!d) return d;
    var k = 0;
    return d.replace(/-?\d+(?:\.\d+)?/g, function (tok) {
      var val = Number(tok);
      if (Number.isNaN(val)) return tok;
      var out = k % 2 === 0 ? val + dx : val + dy;
      k++;
      return String(num(out));
    });
  }

  function getSel() {
    selected = selected.filter(function (el) { return el && el.isConnected; });
    return selected;
  }

  function setSel(list) {
    selected = Array.from(new Set(list || [])).filter(function (el) { return el && el.isConnected; });
    drawOverlay();
  }

  function toggleSel(el) {
    var idx = selected.indexOf(el);
    if (idx >= 0) selected.splice(idx, 1);
    else selected.push(el);
    drawOverlay();
    setStatus(selected.length + ' objek terpilih.');
  }

  function applyColor() {
    var list = getSel();
    if (!list.length) return;
    var f = fillInput ? fillInput.value : '#3b82f6';
    var s = strokeInput ? strokeInput.value : '#60a5fa';
    list.forEach(function (el) {
      el.setAttribute('fill', f);
      el.setAttribute('fill-opacity', '0.35');
      el.setAttribute('stroke', s);
    });
    pushHist();
    setStatus('Warna diterapkan.');
  }

  function dupSel() {
    var list = getSel();
    if (!list.length) {
      setStatus('Pilih objek untuk diduplikat.');
      return;
    }
    var step = snapOn ? GRID : 20;
    var out = [];
    list.forEach(function (el) {
      var clone = el.cloneNode(true);
      clone.setAttribute('d', shiftD(clone.getAttribute('d'), step, step));
      drawingLayer.appendChild(clone);
      out.push(clone);
    });
    setSel(out);
    pushHist();
    setStatus(out.length + ' objek diduplikat.');
  }

  function delSel() {
    var list = getSel();
    if (!list.length) {
      setStatus('Tidak ada objek terpilih.');
      return;
    }
    list.forEach(function (el) { el.remove(); });
    selected = [];
    drawOverlay();
    pushHist();
    setStatus(list.length + ' objek dihapus.');
  }

  function closePathNow() {
    if (!activePath || anchors.length < 3) {
      setStatus('Buat minimal 3 titik untuk menutup path.');
      return;
    }
    activePath.setAttribute('d', makePathD(anchors, true));
    var doneEl = activePath;
    activePath = null;
    anchors = [];
    selected = [doneEl];
    drawOverlay();
    pushHist();
    setStatus('Path ditutup.');
  }

  function drawOverlay() {
    overlayLayer.innerHTML = '';
    getSel().forEach(function (el) {
      var bb;
      try { bb = el.getBBox(); } catch (err) { return; }
      if (!bb || (!bb.width && !bb.height)) return;
      var box = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      box.setAttribute('x', bb.x - 4);
      box.setAttribute('y', bb.y - 4);
      box.setAttribute('width', bb.width + 8);
      box.setAttribute('height', bb.height + 8);
      box.setAttribute('fill', 'none');
      box.setAttribute('stroke', '#f59e0b');
      box.setAttribute('stroke-width', '1.5');
      box.setAttribute('stroke-dasharray', '5 3');
      overlayLayer.appendChild(box);
    });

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

        var hdl = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        hdl.setAttribute('cx', pt.cp2x);
        hdl.setAttribute('cy', pt.cp2y);
        hdl.setAttribute('r', '4');
        hdl.setAttribute('fill', '#38bdf8');
        overlayLayer.appendChild(hdl);
      }

      var nd = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      nd.setAttribute('x', pt.x - 4);
      nd.setAttribute('y', pt.y - 4);
      nd.setAttribute('width', '8');
      nd.setAttribute('height', '8');
      nd.setAttribute('fill', idx === 0 ? '#22c55e' : '#ffffff');
      nd.setAttribute('stroke', '#2563eb');
      nd.setAttribute('stroke-width', '1.5');
      overlayLayer.appendChild(nd);
    });
  }

  function ensureActivePath() {
    if (!activePath) {
      activePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      activePath.setAttribute('fill', fillInput ? fillInput.value : '#3b82f6');
      activePath.setAttribute('fill-opacity', '0.25');
      activePath.setAttribute('stroke', strokeInput ? strokeInput.value : '#60a5fa');
      activePath.setAttribute('stroke-width', '2');
      drawingLayer.appendChild(activePath);
      anchors = [];
      selected = [];
    }
  }

  function twoPtrs() {
    var arr = Array.from(pointers.values());
    return arr.length >= 2 ? [arr[0], arr[1]] : null;
  }

  function dist2(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  function mid2(a, b) {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  function downHandler(e) {
    e.preventDefault();
    var id = e.pointerId !== undefined ? e.pointerId : 1;
    pointers.set(id, { x: e.clientX, y: e.clientY });

    var pair = twoPtrs();
    if (pair) {
      draggingHandle = false;
      draggingObj = false;
      panning = false;
      pinchDist0 = Math.max(10, dist2(pair[0], pair[1]));
      pinchMid0 = mid2(pair[0], pair[1]);
      pinchVb0 = { x: vb.x, y: vb.y, w: vb.w, h: vb.h };
      return;
    }

    var pt = toSvgPt(e.clientX, e.clientY);

    if (tool === 'pan') {
      panning = true;
      panStart = { x: e.clientX, y: e.clientY };
      return;
    }

    if (tool === 'select') {
      var hit = e.target && e.target.closest ? e.target.closest('#drawing-layer path') : null;
      if (hit) {
        if (!selected.includes(hit)) toggleSel(hit);
        draggingObj = true;
        movedObj = false;
        moveStart = pt;
        moveOrig = getSel().map(function (el) {
          return { el: el, d: el.getAttribute('d') };
        });
        setStatus(selected.length + ' objek terpilih.');
      } else {
        selected = [];
        drawOverlay();
        setStatus('Seleksi dilepas.');
      }
      return;
    }

    if (tool === 'pen') {
      ensureActivePath();
      var sx = snapVal(pt.x);
      var sy = snapVal(pt.y);
      if (anchors.length > 2) {
        var first = anchors[0];
        if (Math.hypot(pt.x - first.x, pt.y - first.y) < 14) {
          closePathNow();
          return;
        }
      }
      anchors.push({ x: sx, y: sy });
      dragIdx = anchors.length - 1;
      anchorStart = { x: sx, y: sy };
      movedHandle = false;
      draggingHandle = true;
      activePath.setAttribute('d', makePathD(anchors, false));
      drawOverlay();
      setStatus('Titik #' + anchors.length + ' (' + sx + ', ' + sy + ')');
    }
  }

  function moveHandler(e) {
    var id = e.pointerId !== undefined ? e.pointerId : 1;
    if (!pointers.has(id)) return;
    e.preventDefault();
    pointers.set(id, { x: e.clientX, y: e.clientY });

    var pair = twoPtrs();
    if (pair && pinchVb0 && pinchMid0) {
      var dNow = Math.max(10, dist2(pair[0], pair[1]));
      var mNow = mid2(pair[0], pair[1]);
      var sc = pinchDist0 / dNow;
      var nw = Math.max(120, Math.min(4000, pinchVb0.w * sc));
      var nh = Math.max(90, Math.min(3000, pinchVb0.h * sc));
      var r = svg.getBoundingClientRect();
      var pdx = ((mNow.x - pinchMid0.x) / r.width) * nw;
      var pdy = ((mNow.y - pinchMid0.y) / r.height) * nh;
      vb.x = pinchVb0.x + (pinchVb0.w - nw) / 2 - pdx;
      vb.y = pinchVb0.y + (pinchVb0.h - nh) / 2 - pdy;
      vb.w = nw;
      vb.h = nh;
      applyVb();
      setStatus('Zoom: ' + Math.round((800 / vb.w) * 100) + '%');
      return;
    }

    if (panning) {
      var pr = svg.getBoundingClientRect();
      vb.x -= ((e.clientX - panStart.x) / pr.width) * vb.w;
      vb.y -= ((e.clientY - panStart.y) / pr.height) * vb.h;
      applyVb();
      panStart = { x: e.clientX, y: e.clientY };
      return;
    }

    if (tool === 'select' && draggingObj && moveOrig.length) {
      var mPt = toSvgPt(e.clientX, e.clientY);
      var dx = mPt.x - moveStart.x;
      var dy = mPt.y - moveStart.y;
      if (snapOn) {
        dx = snapVal(dx);
        dy = snapVal(dy);
      }
      if (dx || dy) {
        movedObj = true;
        moveOrig.forEach(function (item) {
          item.el.setAttribute('d', shiftD(item.d, dx, dy));
        });
        drawOverlay();
      }
      return;
    }

    if (tool === 'pen' && draggingHandle && dragIdx >= 0 && anchorStart) {
      var hPt = toSvgPt(e.clientX, e.clientY);
      if (Math.hypot(hPt.x - anchorStart.x, hPt.y - anchorStart.y) > 5) {
        movedHandle = true;
      }
      var anc = anchors[dragIdx];
      if (movedHandle) {
        var hx = snapVal(hPt.x);
        var hy = snapVal(hPt.y);
        anc.cp2x = hx;
        anc.cp2y = hy;
        anc.cp1x = anc.x - (hx - anc.x);
        anc.cp1y = anc.y - (hy - anc.y);
      } else {
        delete anc.cp1x;
        delete anc.cp1y;
        delete anc.cp2x;
        delete anc.cp2y;
      }
      activePath.setAttribute('d', makePathD(anchors, false));
      drawOverlay();
    }
  }

  function upHandler(e) {
    var id = e.pointerId !== undefined ? e.pointerId : 1;
    pointers.delete(id);
    if (pointers.size < 2) {
      pinchDist0 = 0;
      pinchVb0 = null;
      pinchMid0 = null;
    }
    if (tool === 'pen' && draggingHandle && activePath && anchors.length) pushHist();
    if (tool === 'select' && draggingObj && movedObj) pushHist();

    panning = false;
    draggingHandle = false;
    dragIdx = -1;
    anchorStart = null;
    movedHandle = false;
    draggingObj = false;
    moveOrig = [];
    movedObj = false;
  }

  svg.addEventListener('pointerdown', downHandler, { passive: false });
  svg.addEventListener('pointermove', moveHandler, { passive: false });
  svg.addEventListener('pointerup', upHandler);
  svg.addEventListener('pointercancel', upHandler);

  function setTool(nextTool) {
    tool = nextTool;
    var p = document.getElementById('tool-pen');
    var s = document.getElementById('tool-select');
    var n = document.getElementById('tool-pan');
    if (p) p.classList.toggle('active', nextTool === 'pen');
    if (s) s.classList.toggle('active', nextTool === 'select');
    if (n) n.classList.toggle('active', nextTool === 'pan');
    setStatus('Tool: ' + nextTool.toUpperCase());
  }

  function onBtn(id, fn) {
    var el = document.getElementById(id);
    if (el) el.addEventListener('click', fn);
  }

  onBtn('tool-pen', function () { setTool('pen'); });
  onBtn('tool-select', function () { setTool('select'); });
  onBtn('tool-pan', function () { setTool('pan'); });

  onBtn('toggle-grid', function (e) {
    snapOn = !snapOn;
    e.currentTarget.textContent = 'Snap Grid: ' + (snapOn ? 'ON' : 'OFF');
    e.currentTarget.classList.toggle('active', snapOn);
    setStatus('Snap Grid ' + (snapOn ? 'ON' : 'OFF'));
  });

  onBtn('close-path', closePathNow);
  onBtn('finish-path', function () {
    activePath = null;
    anchors = [];
    drawOverlay();
    pushHist();
    setStatus('Path dilepas.');
  });

  onBtn('duplicate-selected', dupSel);
  onBtn('delete-selected', delSel);
  if (fillInput) fillInput.addEventListener('input', applyColor);
  if (strokeInput) strokeInput.addEventListener('input', applyColor);

  onBtn('undo-btn', doUndo);
  onBtn('redo-btn', doRedo);
  onBtn('zoom-in', function () { zoomStep(0.8); });
  onBtn('zoom-out', function () { zoomStep(1.25); });

  onBtn('clear-canvas', function () {
    drawingLayer.innerHTML = '';
    overlayLayer.innerHTML = '';
    activePath = null;
    anchors = [];
    selected = [];
    pushHist();
    setStatus('Kanvas dibersihkan.');
  });

  pushHist();
  setStatus('Siap.');

  window.VectorApp = {
    recordHistory: pushHist,
    getSelectedPaths: getSel,
    setSelection: setSel
  };
})();
de = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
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
