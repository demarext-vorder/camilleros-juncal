'use strict';
/** Generador mínimo de PDF (texto, Helvetica, A4, varias páginas). Sin dependencias; solo para reportes simples. */
const esc = (s) => String(s).replace(/[\\()]/g, (c) => '\\' + c);
function pdf(titulo, lineas) {
  const PAG = 52, MARGEN = 50, ALTO = 842, LINEA = 14;
  const paginas = [];
  for (let i = 0; i < lineas.length || i === 0; i += PAG) paginas.push(lineas.slice(i, i + PAG));
  const objs = []; // cuerpos de los objetos, en orden; el id es índice+1
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(`<< /Type /Pages /Kids [${paginas.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] /Count ${paginas.length} >>`);
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  paginas.forEach((ls, pi) => {
    let c = `BT /F2 14 Tf ${MARGEN} ${ALTO - 50} Td (${esc(titulo)}) Tj ET\n`;
    ls.forEach((l, i) => { const neg = l.startsWith('# '); c += `BT /${neg ? 'F2' : 'F1'} ${neg ? 11 : 9} Tf ${MARGEN} ${ALTO - 80 - i * LINEA} Td (${esc((neg ? l.slice(2) : l).slice(0, 110))}) Tj ET\n`; });
    c += `BT /F1 8 Tf ${MARGEN} 30 Td (Pagina ${pi + 1} de ${paginas.length}) Tj ET\n`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 ${ALTO}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + pi * 2} 0 R >>`);
    objs.push({ stream: c });
  });
  const partes = [Buffer.from('%PDF-1.4\n', 'latin1')]; const offs = []; let pos = partes[0].length;
  objs.forEach((o, i) => {
    const cuerpo = typeof o === 'string' ? o : `<< /Length ${Buffer.byteLength(o.stream, 'latin1')} >>\nstream\n${o.stream}endstream`;
    const b = Buffer.from(`${i + 1} 0 obj\n${cuerpo}\nendobj\n`, 'latin1'); offs.push(pos); pos += b.length; partes.push(b);
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  partes.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(partes);
}
module.exports = { pdf };
