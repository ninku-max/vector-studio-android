const svg = document.getElementById('canvas');
const drawingLayer = document.getElementById('drawing-layer');
const overlayLayer = document.getElementById('overlay-layer');
const statusEl = document.getElementById('status');

const GRID_SIZE = 20;
let snapEnabled = true;
let currentTool = 'pen';

// Struktur data path: array of { x, y, cp1x, cp1y, cp2x, cp2y }
let anchors = [];
let activePathEl = null;
let isDraggingHandle = false;
let dragIndex = -1;

// Pan & Zoom state
let viewBox = { x: 0, y: 0, w: 800, h: 600 };
let isPanning = false;
let panStart = { x: 0, y: 0 };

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

function closeActivePath() {
  if (!activePathEl || anchors.length < 3) {
    statusEl.textContent = 'Buat minimal 3 titik sebelum menutup path.';
    return;
  }
  activePathEl.setAttribute('d', buildSvgPathData(anchors, true));
  activePathEl = null;
  anchors = [];
  renderOverlay();
  statusEl.textContent = 'Path berhasil ditutup.';
}

function renderOverlay() {
  overlayLayer.innerHTML = '';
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
  }
}

svg.addEventListener('pointerdown', (e) => {
  const pt = clientToSvg(e.clientX, e.clientY);

  if (currentTool === 'select') {
    isPanning = true;
    panStart = { x: e.clientX, y: e.clientY };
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
  isPanning = false;
  isDraggingHandle = false;
  dragIndex = -1;
});

document.getElementById('tool-pen').addEventListener('click', (e) => {
  currentTool = 'pen';
  e.target.classList.add('active');
  document.getElementById('tool-select').classList.remove('active');
});

document.getElementById('tool-select').addEventListener('click', (e) => {
  currentTool = 'select';
  e.target.classList.add('active');
  document.getElementById('tool-pen').classList.remove('active');
});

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
  statusEl.textContent = 'Path terbuka dilepas.';
});

document.getElementById('zoom-in').addEventListener('click', () => zoomBy(0.8));
document.getElementById('zoom-out').addEventListener('click', () => zoomBy(1.25));

document.getElementById('clear-canvas').addEventListener('click', () => {
  drawingLayer.innerHTML = '';
  overlayLayer.innerHTML = '';
  activePathEl = null;
  anchors = [];
});
