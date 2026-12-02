// Modul Boolean Operations berbasis Paper.js untuk objek path SVG di #drawing-layer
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

  function runBoolean(operation) {
    const drawingLayer = document.getElementById('drawing-layer');
    const statusEl = document.getElementById('status');
    if (!drawingLayer) return;

    const paths = Array.from(drawingLayer.querySelectorAll('path[d]'))
      .filter((el) => {
        const d = el.getAttribute('d');
        return d && d.trim().length > 0;
      });

    if (paths.length < 2) {
      if (statusEl) statusEl.textContent = 'Butuh minimal 2 path di kanvas untuk operasi Boolean.';
      return;
    }

    if (!ensurePaper()) {
      if (statusEl) statusEl.textContent = 'Pustaka Paper.js belum termuat.';
      return;
    }

    paper.project.activeLayer.removeChildren();

    const p1 = new paper.Path(paths[0].getAttribute('d'));
    const p2 = new paper.Path(paths[1].getAttribute('d'));

    let result = null;
    if (operation === 'unite') {
      result = p1.unite(p2);
    } else if (operation === 'subtract') {
      result = p1.subtract(p2);
    } else if (operation === 'intersect') {
      result = p1.intersect(p2);
    }

    if (!result || !result.pathData) {
      if (statusEl) statusEl.textContent = 'Operasi Boolean tidak menghasilkan bentuk baru.';
      return;
    }

    const newPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    newPath.setAttribute('d', result.pathData);
    newPath.setAttribute('fill', paths[0].getAttribute('fill') || 'rgba(59, 130, 246, 0.25)');
    newPath.setAttribute('stroke', paths[0].getAttribute('stroke') || '#60a5fa');
    newPath.setAttribute('stroke-width', paths[0].getAttribute('stroke-width') || '2');

    // Hapus dua path sumber lalu masukkan hasil gabungan
    paths[0].remove();
    paths[1].remove();
    drawingLayer.appendChild(newPath);

    if (statusEl) {
      statusEl.textContent = `Boolean (${operation}) berhasil diterapkan ke 2 path pertama.`;
    }
  }

  window.VectorBoolean = {
    unite: () => runBoolean('unite'),
    subtract: () => runBoolean('subtract'),
    intersect: () => runBoolean('intersect')
  };
})();
      
