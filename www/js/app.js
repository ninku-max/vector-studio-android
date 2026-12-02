const svg = document.getElementById('canvas');
const drawingLayer = document.getElementById('drawing-layer');
const overlayLayer = document.getElementById('overlay-layer');
const statusEl = document.getElementById('status');

const undoBtn = document.getElementById('undo-btn');
const redoBtn = document.getElementById('redo-btn');

const GRID_SIZE = 20;
let snapEnabled = true;
let currentTool = 'pen'; // 'pen' | 'select' | 'pan'

// Struktur data path aktif: array of { x, y, cp1x, cp1y, cp2x, cp2y }
let anchors = [];
let activePathEl = null;
let isDraggingHandle = false;
let dragIndex = -1;

// Seleksi & geser objek
let selectedPathEl = null;
let isDraggingObject = false;
let moveStartSvg = { x: 0, y: 0 };
let moveOrigData = null;
let hasMovedObject = false;

// Pan & Zoom state
let viewBox = { x: 0, y: 0, w: 800, h: 600 };
let isPanning = false;
let panStart = { x: 0, y: 0 };

// Undo / Redo history
let historyStack = [];
let historyIndex = -1;

function updateHistoryButtons() {
  undoBtn.disabled = historyIndex <= 0;
  redoBtn.disabled = historyIndex >= historyStack.length - 1;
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
  selectedPathEl = null;
  renderOverlay();
  updateHistoryButtons();
}

function undo() {
  if (historyIndex <= 0) return;
  historyIndex -= 1;
  restoreFromSnapshot(historyStack[historyIndex]);
  statusEl.textContent = 'Undo dilakukan.';
}

function redo() {
  if (historyIndex >= historyStack.length - 1) return;
  historyIndex += 1;
  restoreFromSnapshot(historyStack[historyIndex]);
  statusEl.textContent = 'Redo dilakukan.';
}

function updateViewBox() {
  svg.setAttribute('viewBox', `${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`);
}

function zoomBy(factor) {
  const centerX = viewBox.x + viewBox.w / 2;
  const centerY = viewBox.y + viewBox.h / 2;
  const newW = Math.max(100, Math.min(4000, viewBox.w * factor));
  const newH = Math.max(75, Math.min(3000, viewBox.h * factor));
  viewBox.x = centerX - newW / 2;
  viewBox.y = centerY - newH / 2;
  viewBox.w = newW;
  viewBox.h = newH;
  updateViewBox();
  const zoomPercent = Math.round((800 / viewBox.w) * 100);
  statusEl.textContent = `Zoom: ${zoomPercent}%`;
}

function snap(val) {
  if (!snapEnabled) return Number(val.toFixed(2));
  return Math.round(val / GRID_SIZE) * GRID_SIZE;
}

function clientToSvg(clientX, clientY) {
  const rect = svg.getBoundingClientRect();
  const scaleX = viewBox.w / rect.width;
  const scaleY = viewBox.h / rect.height;
  return {
    x: viewBox.x + (clientX - rect.left) * scaleX,
    y: viewBox.y + (clientY - rect.top) * scaleY
  };
}

function buildSvgPathData(pts, closed = false) {
  if (pts.length === 0) return '';
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const c1x = prev.cp2x ?? prev.x;
    const c1y = prev.cp2y ?? prev.y;
    const c2x = curr.cp1x ?? curr.x;
    const c2y = curr.cp1y ?? curr.y;
    d += ` C ${c1x} ${c1y}, ${c2x} ${c2y}, ${curr.x} ${curr.y}`;
  }
  if (closed && pts.length > 2) {
    const last = pts[pts.length - 1];
    const first = pts[0];
    const c1x = last.cp2x ?? last.x;
    const c1y = last.cp2y ?? last.y;
    const c2x = first.cp1x ?? first.x;
    const c2y = first.cp1y ?? first.y;
    d += ` C ${c1x} ${c1y}, ${c2x} ${c2y}, ${first.x} ${first.y} Z`;
  }
  return d;
}

function translatePathData(d, dx, dy) {
  if (!d) return d;
  return d.replace(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)|(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g, (match, x1, y1, x2, y2) => {
    const px = Number(x1 ?? x2);
    const py = Number(y1 ?? y2);
    const nx = Number((px + dx).toFixed(2));
    const ny = Number((py + dy).toFixed(2));
    return `${nx} ${ny}`;
  });
}

function closeActivePath() {
  if (!activePathEl || anchors.length < 3) {
    statusEl.textContent = 'Buat minimal 3 titik sebelum menutup path.';
    return;
  }
  activePathEl.setAttribute('d', buildSvgPathData(anchors, true));
  const finishedEl = activePathEl;
  activePathEl = null;
  anchors = [];
  selectedPathEl = finishedEl;
  renderOverlay();
  recordHistory();
  statusEl.textContent = 'Path berhasil ditutup.';
}

function renderSelectionBox() {
  if (!selectedPathEl || !selectedPathEl.isConnected) return;
  const bbox = selectedPathEl.getBBox();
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
}

function renderOverlay() {
  overlayLayer.innerHTML = '';

  renderSelectionBox();

  anchors.forEach((pt, idx) => {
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
    activePathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    activePathEl.setAttribute('fill', 'rgba(59, 130, 246, 0.15)');
    activePathEl.setAttribute('stroke', '#60a5fa');
    activePathEl.setAttribute('stroke-width', '2');
    drawingLayer.appendChild(activePathEl);
    anchors = [];
    selectedPathEl = null;
  }
}

svg.addEventListener('pointerdown', (e) => {
  const pt = clientToSvg(e.clientX, e.clientY);

  if (currentTool === 'pan') {
    isPanning = true;
    panStart = { x: e.clientX, y: e.clientY };
    return;
  }

  if (currentTool === 'select') {
    const targetPath = e.target.closest('#drawing-layer path');
    if (targetPath) {
      selectedPathEl = targetPath;
      isDraggingObject = true;
      hasMovedObject = false;
      moveStartSvg = pt;
      moveOrigData = targetPath.getAttribute('d');
      renderOverlay();
      statusEl.textContent = 'Objek terpilih. Geser untuk memindahkan.';
    } else {
      selectedPathEl = null;
      renderOverlay();
      statusEl.textContent = 'Tidak ada objek yang dipilih.';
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
    isDraggingHandle = true;
    activePathEl.setAttribute('d', buildSvgPathData(anchors, false));
    renderOverlay();
  }
});

svg.addEventListener('pointermove', (e) => {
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

  if (currentTool === 'select' && isDraggingObject && selectedPathEl && moveOrigData) {
    const pt = clientToSvg(e.clientX, e.clientY);
    let dx = pt.x - moveStartSvg.x;
    let dy = pt.y - moveStartSvg.y;
    if (snapEnabled) {
      dx = snap(dx);
      dy = snap(dy);
    }
    if (dx !== 0 || dy !== 0) {
      hasMovedObject = true;
      selectedPathEl.setAttribute('d', translatePathData(moveOrigData, dx, dy));
      renderOverlay();
    }
    return;
  }

  if (currentTool === 'pen' && isDraggingHandle && dragIndex >= 0) {
    const pt = clientToSvg(e.clientX, e.clientY);
    const anchor = anchors[dragIndex];
    const hx = snap(pt.x);
    const hy = snap(pt.y);

    anchor.cp2x = hx;
    anchor.cp2y = hy;
    const dx = hx - anchor.x;
    const dy = hy - anchor.y;
    anchor.cp1x = anchor.x - dx;
    anchor.cp1y = anchor.y - dy;

    activePathEl.setAttribute('d', buildSvgPathData(anchors, false));
    renderOverlay();
  }
});

svg.addEventListener('pointerup', () => {
  if (currentTool === 'pen' && isDraggingHandle && activePathEl && anchors.length > 0) {
    recordHistory();
  }
  if (currentTool === 'select' && isDraggingObject && hasMovedObject) {
    recordHistory();
  }

  isPanning = false;
  isDraggingHandle = false;
  dragIndex = -1;
  isDraggingObject = false;
  moveOrigData = null;
  hasMovedObject = false;
});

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
  selectedPathEl = null;
  recordHistory();
  statusEl.textContent = 'Kanvas dibersihkan.';
});

// Simpan snapshot awal kosong
recordHistory();

window.VectorApp = {
  recordHistory
};
