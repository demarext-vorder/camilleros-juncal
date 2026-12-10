'use strict';
const fs = require('fs');
const path = require('path');

/** Copia consistente (VACUUM INTO) con rotación. Restaurar: detener el servidor y usar `node src/restaurar.js <archivo>`. */
module.exports = function iniciarBackups(db, dir, conservar, log = console.log) {
  if (!dir) return { hacer: () => null };
  fs.mkdirSync(dir, { recursive: true });
  let secuencia = 0; // contador propio: garantiza nombres únicos Y que el orden alfabético sea el orden real de creación
  function hacer() {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    // El sufijo numérico de 6 dígitos va SIEMPRE, no solo ante choque: así dos respaldos en el mismo segundo
    // nunca comparten archivo (antes, un pedido de respaldo podía devolver en silencio uno viejo, sin los datos
    // nuevos) y el orden alfabético de los archivos sigue siendo el orden real en que se hicieron.
    const f = path.join(dir, `camilleros-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${String(secuencia++).padStart(6, '0')}.db`);
    db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`);
    const todos = fs.readdirSync(dir).filter((x) => /^camilleros-.*\.db$/.test(x)).sort();
    for (const x of todos.slice(0, Math.max(0, todos.length - conservar))) fs.rmSync(path.join(dir, x));
    log(`[backup] ${f}`); return f;
  }
  try { hacer(); } catch (e) { log('[backup] error:', e.message); }
  setInterval(() => { try { hacer(); } catch (e) { log('[backup] error:', e.message); } }, 6 * 3600 * 1000).unref();
  return { hacer };
};
