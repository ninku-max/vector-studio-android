(function () {
  function buildSvgDocument() {
    var drawingLayer = document.getElementById('drawing-layer');
    var artboard = document.getElementById('artboard-bg');
    if (!drawingLayer) return '';

    var w = artboard ? artboard.getAttribute('width') || '800' : '800';
    var h = artboard ? artboard.getAttribute('height') || '600' : '600';
    var inner = drawingLayer.innerHTML.trim();

    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '">',
      inner,
      '</svg>'
    ].join('\n');
  }

  function exportSvg() {
    var statusEl = document.getElementById('status');
    var svgContent = buildSvgDocument();
    if (!svgContent) {
      if (statusEl) statusEl.textContent = 'Tidak ada konten vektor untuk diekspor.';
      return;
    }

    var blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    var timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    link.href = url;
    link.download = 'vector-studio-' + timestamp + '.svg';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);

    if (statusEl) statusEl.textContent = 'File .svg berhasil diekspor.';
  }

  window.VectorExporter = {
    exportSvg: exportSvg,
    buildSvgDocument: buildSvgDocument
  };
})();
