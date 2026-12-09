'use strict';
/** Servidor de traslados - Sanatorio Juncal (v2). Ver docs/ y server/src/. Node >= 22.5 (node:sqlite). */
require('./src/servidor').iniciar().catch((e) => { console.error(e); process.exit(1); });
