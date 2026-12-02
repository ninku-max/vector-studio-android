(function () {
  function buildSvgDocument() {
    const drawingLayer = document.getElementById('drawing-layer');
    const canvas = document.getElementById('canvas');
    if (!drawingLayer) return '';

    const viewBox = canvas ? canvas.getAttribute('viewBox') || '0 0 800 600' : '0 0 800 600';
    const parts = viewBox.trim().split(/\s+/);
    const width = parts[2] || '800';
    const height = parts[3] || '600';

    const inner = drawingLayer.innerHTML.trim();
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + viewBox + '" width="' + width + '" height="' + height + '">',
      inner,
      '</svg>'
    ].join('\n');
  }

  function exportSvg() {
    const statusEl = document.getElementById('status');
    const svgContent = buildSvgDocument();
    if (!svgContent) {
      if (statusEl) statusEl.textContent = 'Tidak ada konten vektor untuk diekspor.';
      return;
    }

    const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    link.href = url;
    link.download = 'vector-studio-' + timestamp + '.svg';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);

    if (statusEl) statusEl.textContent = 'File .svg berhasil diunduh.';
  }

  window.VectorExporter = {
    exportSvg: exportSvg,
    buildSvgDocument: buildSvgDocument
  };
})();
        
