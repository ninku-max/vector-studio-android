(function () {
  let paperReady = false;
  let offscreenCanvas = null;

  function ensurePaper() {
    if (!window.paper) return false;
    if (!paperReady) {
      offscreenCanvas = document.createElement('canvas');
      offscreenCanvas.width = 800;
      offscreenCanvas.height = 600;
      paper.setup(offscreenCanvas);
      paperReady = true;
    }
    return true;
  }

  function normalizeClosedPathData(d) {
    const trimmed = (d || '').trim();
    if (!trimmed) return '';
    if (/[zZ]\s*$/.test(trimmed)) return trimmed;
    return trimmed + ' Z';
  }

  function getTargetPaths(drawingLayer) {
    const selected = window.VectorApp && window.VectorApp.getSelectedPaths
      ? window.VectorApp.getSelectedPaths()
      : [];
    const validSelected = selected.filter(
      (el) => el && el.isConnected && el.tagName && el.tagName.toLowerCase() === 'path'
    );
    if (validSelected.length >= 2) {
      return [validSelected[0], validSelected[1]];
    }

    const allPaths = Array.from(drawingLayer.querySelectorAll('path[d]')).filter((el) => {
      const d = el.getAttribute('d');
      return d && d.trim().length > 0;
    });

    if (allPaths.length < 2) return null;
    return [allPaths[allPaths.length - 2], allPaths[allPaths.length - 1]];
  }

  function runBoolean(operation) {
    const drawingLayer = document.getElementById('drawing-layer');
    const statusEl = document.getElementById('status');
    if (!drawingLayer) return;

    const pair = getTargetPaths(drawingLayer);
    if (!pair) {
      if (statusEl) statusEl.textContent = 'Butuh minimal 2 path di kanvas untuk operasi Boolean.';
      return;
    }

    if (!ensurePaper()) {
      if (statusEl) statusEl.textContent = 'Pustaka Paper.js belum termuat.';
      return;
    }

    const el1 = pair[0];
    const el2 = pair[1];
    const d1 = normalizeClosedPathData(el1.getAttribute('d'));
    const d2 = normalizeClosedPathData(el2.getAttribute('d'));

    paper.project.activeLayer.removeChildren();

    const p1 = new paper.Path(d1);
    const p2 = new paper.Path(d2);
    p1.closed = true;
    p2.closed = true;

    let result = null;
    try {
      if (operation === 'unite') result = p1.unite(p2);
      else if (operation === 'subtract') result = p1.subtract(p2);
      else if (operation === 'intersect') result = p1.intersect(p2);
    } catch (err) {
      if (statusEl) statusEl.textContent = 'Error Boolean: ' + (err && err.message ? err.message : err);
      return;
    }

    if (!result || !result.pathData) {
      if (statusEl) statusEl.textContent = 'Operasi Boolean tidak menghasilkan bentuk baru.';
      return;
    }

    const newPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    newPath.setAttribute('d', result.pathData);
    newPath.setAttribute('fill', el1.getAttribute('fill') || 'rgba(59, 130, 246, 0.25)');
    newPath.setAttribute('stroke', el1.getAttribute('stroke') || '#60a5fa');
    newPath.setAttribute('stroke-width', el1.getAttribute('stroke-width') || '2');

    el1.remove();
    el2.remove();
    drawingLayer.appendChild(newPath);

    if (window.VectorApp && window.VectorApp.setSelection) {
      window.VectorApp.setSelection([newPath]);
    }
    if (window.VectorApp && window.VectorApp.recordHistory) {
      window.VectorApp.recordHistory();
    }

    if (statusEl) statusEl.textContent = 'Boolean (' + operation + ') berhasil diterapkan.';
  }

  window.VectorBoolean = {
    unite: function () { runBoolean('unite'); },
    subtract: function () { runBoolean('subtract'); },
    intersect: function () { runBoolean('intersect'); }
  };
})();
