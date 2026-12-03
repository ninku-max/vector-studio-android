(function () {
  var paperReady = false;
  var offscreenCanvas = null;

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

  function importSvgElementToPaper(el) {
    var clone = el.cloneNode(true);
    var d = (clone.getAttribute('d') || '').trim();
    if (d && !/[zZ]\s*$/.test(d)) {
      clone.setAttribute('d', d + ' Z');
    }
    var wrapper = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    wrapper.appendChild(clone);
    var imported = paper.project.importSVG(wrapper, { expandShapes: true, insert: true });
    // Ambil item path / compound-path terdalam
    var target = imported;
    while (target && target.children && target.children.length === 1 && !(target instanceof paper.PathItem)) {
      target = target.children[0];
    }
    if (target && target.children && target.children.length > 0 && !(target instanceof paper.PathItem)) {
      target = target.children[0];
    }
    return target;
  }

  function getTargetPaths(drawingLayer) {
    var selected = window.VectorApp && window.VectorApp.getSelectedPaths
      ? window.VectorApp.getSelectedPaths()
      : [];
    var validSelected = selected.filter(function (el) {
      return el && el.isConnected && el.tagName && el.tagName.toLowerCase() === 'path';
    });
    if (validSelected.length >= 2) {
      return [validSelected[0], validSelected[1]];
    }

    var allPaths = Array.from(drawingLayer.querySelectorAll('path[d]')).filter(function (el) {
      var d = el.getAttribute('d');
      return d && d.trim().length > 0;
    });

    if (allPaths.length < 2) return null;
    return [allPaths[allPaths.length - 2], allPaths[allPaths.length - 1]];
  }

  function runBoolean(operation) {
    var drawingLayer = document.getElementById('drawing-layer');
    var statusEl = document.getElementById('status');
    if (!drawingLayer) return;

    var pair = getTargetPaths(drawingLayer);
    if (!pair) {
      if (statusEl) statusEl.textContent = 'Butuh minimal 2 objek untuk operasi Boolean.';
      return;
    }

    if (!ensurePaper()) {
      if (statusEl) statusEl.textContent = 'Pustaka Paper.js belum termuat.';
      return;
    }

    var el1 = pair[0];
    var el2 = pair[1];

    paper.project.activeLayer.removeChildren();

    var p1 = importSvgElementToPaper(el1);
    var p2 = importSvgElementToPaper(el2);

    if (!p1 || !p2 || typeof p1[operation] !== 'function') {
      if (statusEl) statusEl.textContent = 'Objek tidak valid untuk operasi Boolean.';
      return;
    }

    var result = null;
    try {
      result = p1[operation](p2);
    } catch (err) {
      if (statusEl) statusEl.textContent = 'Error Boolean: ' + (err && err.message ? err.message : err);
      return;
    }

    if (!result || !result.pathData) {
      if (statusEl) statusEl.textContent = 'Operasi Boolean tidak menghasilkan bentuk baru.';
      return;
    }

    var newPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    newPath.setAttribute('d', result.pathData);
    newPath.setAttribute('fill', el1.getAttribute('fill') || '#3b82f6');
    newPath.setAttribute('fill-opacity', el1.getAttribute('fill-opacity') || '0.35');
    newPath.setAttribute('stroke', el1.getAttribute('stroke') || '#60a5fa');
    newPath.setAttribute('stroke-width', el1.getAttribute('stroke-width') || '2');
    newPath.setAttribute('data-tx', '0');
    newPath.setAttribute('data-ty', '0');

    el1.remove();
    el2.remove();
    drawingLayer.appendChild(newPath);

    if (window.VectorApp && window.VectorApp.setSelection) {
      window.VectorApp.setSelection([newPath]);
    }
    if (window.VectorApp && window.VectorApp.recordHistory) {
      window.VectorApp.recordHistory();
    }

    if (statusEl) statusEl.textContent = 'Boolean (' + operation + ') berhasil.';
  }

  window.VectorBoolean = {
    unite: function () { runBoolean('unite'); },
    subtract: function () { runBoolean('subtract'); },
    intersect: function () { runBoolean('intersect'); }
  };
})();
      
