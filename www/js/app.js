(function () {
  var svg = document.getElementById('canvas');
  var drawingLayer = document.getElementById('drawing-layer');
  var overlayLayer = document.getElementById('overlay-layer');
  var statusEl = document.getElementById('status');
  var artboardBg = document.getElementById('artboard-bg');
  var gridBg = document.getElementById('grid-bg');
  var gridPattern = document.getElementById('grid-pattern');
  var gridPatternPath = document.getElementById('grid-pattern-path');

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

  var canvasW = 800;
  var canvasH = 600;
  var gridSize = 20;
  var snapOn = true;
  var multiSelectMode = false;
  var tool = 'pen'; // 'pen' | 'node' | 'select' | 'pan'

  // Pen Tool state
  var anchors = [];
  var activePath = null;
  var draggingHandle = false;
  var dragIdx = -1;
  var pointerDownClient = null;
  var movedHandle = false;

  // Node Tool state
  var nodeTargetPath = null;
  var nodeSegments = []; // [{ x, y, cp1x, cp1y, cp2x, cp2y }]
  var nodeClosed = false;
  var activeNodeDrag = null; // { idx, type: 'anchor' | 'cp1' | 'cp2' }

  // Select / Move / Marquee state
  var selected = [];
  var draggingObj = false;
  var moveStartSvg = { x: 0, y: 0 };
  var moveOrigTransforms = [];
  var movedObj = false;
  var marqueeStartSvg = null;
  var marqueeCurrSvg = null;

  // Viewport & Pinch-to-Zoom state
  var vb = { x: -40, y: -40, w: 880, h: 680 };
  var pointers = new Map();
  var panning = false;
  var panStart = { x: 0, y: 0 };
  var pinchDist0 = 0;
  var pinchVb0 = null;
  var pinchMid0 = null;

  // History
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
    nodeTargetPath = null;
    nodeSegments = [];
    drawOverlay();
    syncUndoRedo();
  }

  function doUndo() {
    if (histIdx <= 0) return;
    histIdx--;
    applyHist(hist[histIdx]);
    setStatus('Undo dilakukan.');
  }

  function doRedo() {
    if (histIdx >= hist.length - 1) return;
    histIdx++;
    applyHist(hist[histIdx]);
    setStatus('Redo dilakukan.');
  }

  function applyVb() {
    svg.setAttribute('viewBox', vb.x + ' ' + vb.y + ' ' + vb.w + ' ' + vb.h);
  }

  function fitCanvasToView() {
    var pad = Math.max(40, Math.round(Math.min(canvasW, canvasH) * 0.08));
    vb = { x: -pad, y: -pad, w: canvasW + pad * 2, h: canvasH + pad * 2 };
    applyVb();
    setStatus('Tampilan pas kanvas (' + canvasW + 'x' + canvasH + ').');
  }

  function num(n) {
    return Number(Number(n).toFixed(2));
  }

  function snapVal(v) {
    return snapOn ? Math.round(v / gridSize) * gridSize : num(v);
  }

  function toSvgPt(cx, cy) {
    var r = svg.getBoundingClientRect();
    if (!r.width || !r.height) return { x: 0, y: 0 };
    return {
      x: vb.x + ((cx - r.left) / r.width) * vb.w,
      y: vb.y + ((cy - r.top) / r.height) * vb.h
    };
  }

  function svgToScreenDist(svgDist) {
    var r = svg.getBoundingClientRect();
    if (!r.width) return svgDist;
    return (svgDist / vb.w) * r.width;
  }

  function screenToSvgDist(pxDist) {
    var r = svg.getBoundingClientRect();
    if (!r.width) return pxDist;
    return (pxDist / r.width) * vb.w;
  }

  function getElOffset(el) {
    var tx = Number(el.getAttribute('data-tx') || 0);
    var ty = Number(el.getAttribute('data-ty') || 0);
    return { tx: Number.isNaN(tx) ? 0 : tx, ty: Number.isNaN(ty) ? 0 : ty };
  }

  function setElOffset(el, tx, ty) {
    var fx = num(tx);
    var fy = num(ty);
    el.setAttribute('data-tx', String(fx));
    el.setAttribute('data-ty', String(fy));
    if (fx === 0 && fy === 0) {
      el.removeAttribute('transform');
    } else {
      el.setAttribute('transform', 'translate(' + fx + ' ' + fy + ')');
    }
  }

  function getTransformedBBox(el) {
    var bb;
    try {
      bb = el.getBBox();
    } catch (e) {
      return null;
    }
    if (!bb) return null;
    var off = getElOffset(el);
    return {
      x: bb.x + off.tx,
      y: bb.y + off.ty,
      width: bb.width,
      height: bb.height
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

  // Parsing path SVG menggunakan Paper.js agar mendukung path kompleks termasuk hasil Boolean
  function loadNodesFromPath(el) {
    nodeTargetPath = null;
    nodeSegments = [];
    nodeClosed = false;
    if (!el || !window.paper) return false;

    if (!paper.project) {
      var c = document.createElement('canvas');
      c.width = canvasW;
      c.height = canvasH;
      paper.setup(c);
    }
    paper.project.activeLayer.removeChildren();
    var wrapper = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    wrapper.appendChild(el.cloneNode(true));
    var item = paper.project.importSVG(wrapper, { expandShapes: true, insert: true });
    var pathItem = item;
    while (pathItem && pathItem.children && pathItem.children.length > 0 && !(pathItem instanceof paper.Path)) {
      pathItem = pathItem.children[0];
    }
    if (!pathItem || !(pathItem instanceof paper.Path) || !pathItem.segments) {
      return false;
    }

    nodeTargetPath = el;
    nodeClosed = Boolean(pathItem.closed);
    nodeSegments = pathItem.segments.map(function (seg) {
      var pt = seg.point;
      var hIn = seg.handleIn;
      var hOut = seg.handleOut;
      var entry = { x: num(pt.x), y: num(pt.y) };
      if (hIn && (Math.abs(hIn.x) > 0.01 || Math.abs(hIn.y) > 0.01)) {
        entry.cp1x = num(pt.x + hIn.x);
        entry.cp1y = num(pt.y + hIn.y);
      }
      if (hOut && (Math.abs(hOut.x) > 0.01 || Math.abs(hOut.y) > 0.01)) {
        entry.cp2x = num(pt.x + hOut.x);
        entry.cp2y = num(pt.y + hOut.y);
      }
      return entry;
    });
    // Karena koordinat Paper sudah termasuk transform, reset offset elemen saat node diedit
    setElOffset(el, 0, 0);
    el.setAttribute('d', makePathD(nodeSegments, nodeClosed));
    return true;
  }

  function getSel() {
    selected = selected.filter(function (el) { return el && el.isConnected; });
    return selected;
  }

  function setSel(list) {
    selected = Array.from(new Set(list || [])).filter(function (el) { return el && el.isConnected; });
    drawOverlay();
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
    setStatus('Warna diterapkan ke ' + list.length + ' objek.');
  }

  function dupSel() {
    var list = getSel();
    if (!list.length) {
      setStatus('Pilih objek untuk diduplikat.');
      return;
    }
    var step = snapOn ? gridSize : 20;
    var out = [];
    list.forEach(function (el) {
      var clone = el.cloneNode(true);
      var off = getElOffset(clone);
      setElOffset(clone, off.tx + step, off.ty + step);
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
    nodeTargetPath = null;
    nodeSegments = [];
    drawOverlay();
    pushHist();
    setStatus(list.length + ' objek dihapus.');
  }

  function bringToFront() {
    var list = getSel();
    if (!list.length) return;
    list.forEach(function (el) { drawingLayer.appendChild(el); });
    pushHist();
    setStatus('Objek dipindah ke depan.');
  }

  function sendToBack() {
    var list = getSel();
    if (!list.length) return;
    list.slice().reverse().forEach(function (el) {
      drawingLayer.insertBefore(el, drawingLayer.firstChild);
    });
    pushHist();
    setStatus('Objek dipindah ke belakang.');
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
    setStatus('Path berhasil ditutup.');
  }

  function drawOverlay() {
    overlayLayer.innerHTML = '';
    var scaleHandle = screenToSvgDist(1);

    // 1. Kotak seleksi objek terpilih
    getSel().forEach(function (el) {
      var bb = getTransformedBBox(el);
      if (!bb || (!bb.width && !bb.height)) return;
      var box = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      box.setAttribute('x', bb.x - 4 * scaleHandle);
      box.setAttribute('y', bb.y - 4 * scaleHandle);
      box.setAttribute('width', bb.width + 8 * scaleHandle);
      box.setAttribute('height', bb.height + 8 * scaleHandle);
      box.setAttribute('fill', 'none');
      box.setAttribute('stroke', '#f59e0b');
      box.setAttribute('stroke-width', String(1.5 * scaleHandle));
      box.setAttribute('stroke-dasharray', (5 * scaleHandle) + ' ' + (3 * scaleHandle));
      overlayLayer.appendChild(box);
    });

    // 2. Kotak Marquee (Rectangle Selection)
    if (marqueeStartSvg && marqueeCurrSvg) {
      var rx = Math.min(marqueeStartSvg.x, marqueeCurrSvg.x);
      var ry = Math.min(marqueeStartSvg.y, marqueeCurrSvg.y);
      var rw = Math.abs(marqueeCurrSvg.x - marqueeStartSvg.x);
      var rh = Math.abs(marqueeCurrSvg.y - marqueeStartSvg.y);
      var mRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      mRect.setAttribute('x', rx);
      mRect.setAttribute('y', ry);
      mRect.setAttribute('width', rw);
      mRect.setAttribute('height', rh);
      mRect.setAttribute('fill', 'rgba(56, 189, 248, 0.15)');
      mRect.setAttribute('stroke', '#38bdf8');
      mRect.setAttribute('stroke-width', String(1.5 * scaleHandle));
      mRect.setAttribute('stroke-dasharray', (4 * scaleHandle) + ' ' + (3 * scaleHandle));
      overlayLayer.appendChild(mRect);
    }

    // 3. Node & Handle saat mode Node Tool
    if (tool === 'node' && nodeTargetPath && nodeSegments.length) {
      nodeSegments.forEach(function (pt, idx) {
        if (pt.cp1x !== undefined && pt.cp1y !== undefined) {
          var l1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          l1.setAttribute('x1', pt.x);
          l1.setAttribute('y1', pt.y);
          l1.setAttribute('x2', pt.cp1x);
          l1.setAttribute('y2', pt.cp1y);
          l1.setAttribute('stroke', '#a855f7');
          l1.setAttribute('stroke-width', String(1.2 * scaleHandle));
          overlayLayer.appendChild(l1);

          var c1 = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          c1.setAttribute('cx', pt.cp1x);
          c1.setAttribute('cy', pt.cp1y);
          c1.setAttribute('r', String(5 * scaleHandle));
          c1.setAttribute('fill', '#c084fc');
          overlayLayer.appendChild(c1);
        }

        if (pt.cp2x !== undefined && pt.cp2y !== undefined) {
          var l2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          l2.setAttribute('x1', pt.x);
          l2.setAttribute('y1', pt.y);
          l2.setAttribute('x2', pt.cp2x);
          l2.setAttribute('y2', pt.cp2y);
          l2.setAttribute('stroke', '#38bdf8');
          l2.setAttribute('stroke-width', String(1.2 * scaleHandle));
          overlayLayer.appendChild(l2);

          var c2 = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          c2.setAttribute('cx', pt.cp2x);
          c2.setAttribute('cy', pt.cp2y);
          c2.setAttribute('r', String(5 * scaleHandle));
          c2.setAttribute('fill', '#38bdf8');
          overlayLayer.appendChild(c2);
        }

        var nd = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        var sz = 9 * scaleHandle;
        nd.setAttribute('x', pt.x - sz / 2);
        nd.setAttribute('y', pt.y - sz / 2);
        nd.setAttribute('width', sz);
        nd.setAttribute('height', sz);
        nd.setAttribute('fill', idx === 0 ? '#22c55e' : '#ffffff');
        nd.setAttribute('stroke', '#2563eb');
        nd.setAttribute('stroke-width', String(1.5 * scaleHandle));
        overlayLayer.appendChild(nd);
      });
    }

    // 4. Titik & handle saat menggambar dengan Pen Tool
    anchors.forEach(function (pt, idx) {
      if (pt.cp2x !== undefined && pt.cp2y !== undefined) {
        var line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', pt.x);
        line.setAttribute('y1', pt.y);
        line.setAttribute('x2', pt.cp2x);
        line.setAttribute('y2', pt.cp2y);
        line.setAttribute('stroke', '#38bdf8');
        line.setAttribute('stroke-width', String(1.2 * scaleHandle));
        overlayLayer.appendChild(line);

        var hdl = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        hdl.setAttribute('cx', pt.cp2x);
        hdl.setAttribute('cy', pt.cp2y);
        hdl.setAttribute('r', String(4.5 * scaleHandle));
        hdl.setAttribute('fill', '#38bdf8');
        overlayLayer.appendChild(hdl);
      }

      var nd = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      var sz = 8 * scaleHandle;
      nd.setAttribute('x', pt.x - sz / 2);
      nd.setAttribute('y', pt.y - sz / 2);
      nd.setAttribute('width', sz);
      nd.setAttribute('height', sz);
      nd.setAttribute('fill', idx === 0 ? '#22c55e' : '#ffffff');
      nd.setAttribute('stroke', '#2563eb');
      nd.setAttribute('stroke-width', String(1.5 * scaleHandle));
      overlayLayer.appendChild(nd);
    });
  }

  function ensureActivePath() {
    if (!activePath) {
      activePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      activePath.setAttribute('fill', fillInput ? fillInput.value : '#3b82f6');
      activePath.setAttribute('fill-opacity', '0.35');
      activePath.setAttribute('stroke', strokeInput ? strokeInput.value : '#60a5fa');
      activePath.setAttribute('stroke-width', '2');
      activePath.setAttribute('data-tx', '0');
      activePath.setAttribute('data-ty', '0');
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

  function findNodeHit(svgPt) {
    var hitTol = screenToSvgDist(18);
    for (var i = 0; i < nodeSegments.length; i++) {
      var seg = nodeSegments[i];
      if (seg.cp1x !== undefined && Math.hypot(svgPt.x - seg.cp1x, svgPt.y - seg.cp1y) <= hitTol) {
        return { idx: i, type: 'cp1' };
      }
      if (seg.cp2x !== undefined && Math.hypot(svgPt.x - seg.cp2x, svgPt.y - seg.cp2y) <= hitTol) {
        return { idx: i, type: 'cp2' };
      }
      if (Math.hypot(svgPt.x - seg.x, svgPt.y - seg.y) <= hitTol) {
        return { idx: i, type: 'anchor' };
      }
    }
    return null;
  }

  function rectsIntersect(a, b) {
    return !(a.x + a.width < b.x || b.x + b.width < a.x || a.y + a.height < b.y || b.y + b.height < a.y);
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
      activeNodeDrag = null;
      marqueeStartSvg = null;
      marqueeCurrSvg = null;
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

    if (tool === 'node') {
      if (nodeTargetPath && nodeSegments.length) {
        var hitNode = findNodeHit(pt);
        if (hitNode) {
          activeNodeDrag = hitNode;
          setStatus('Menggeser titik/handle #' + (hitNode.idx + 1));
          return;
        }
      }
      var hitPath = e.target && e.target.closest ? e.target.closest('#drawing-layer path') : null;
      if (hitPath) {
        if (loadNodesFromPath(hitPath)) {
          selected = [hitPath];
          drawOverlay();
          setStatus('Mode Node: geser kotak titik atau lingkaran handle.');
        } else {
          setStatus('Path tidak dapat diurai menjadi node.');
        }
      } else {
        nodeTargetPath = null;
        nodeSegments = [];
        drawOverlay();
        setStatus('Tap pada objek untuk mengedit node-nya.');
      }
      return;
    }

    if (tool === 'select') {
      var hit = e.target && e.target.closest ? e.target.closest('#drawing-layer path') : null;
      if (hit) {
        if (multiSelectMode) {
          var idx = selected.indexOf(hit);
          if (idx >= 0) selected.splice(idx, 1);
          else selected.push(hit);
        } else if (!selected.includes(hit)) {
          selected = [hit];
        }
        drawOverlay();
        draggingObj = true;
        movedObj = false;
        moveStartSvg = pt;
        moveOrigTransforms = getSel().map(function (el) {
          var off = getElOffset(el);
          return { el: el, tx: off.tx, ty: off.ty };
        });
        setStatus(selected.length + ' objek terpilih. Geser untuk memindahkan.');
      } else {
        // Mulai Marquee / Rectangle Selection saat menarik dari area kosong
        if (!multiSelectMode) {
          selected = [];
        }
        marqueeStartSvg = pt;
        marqueeCurrSvg = pt;
        drawOverlay();
        setStatus('Tarik kotak untuk menyeleksi beberapa objek...');
      }
      return;
    }

    if (tool === 'pen') {
      ensureActivePath();
      var sx = snapVal(pt.x);
      var sy = snapVal(pt.y);

      // Cek jarak ke titi
