'use strict';
// Los períodos de estadísticas se calculan por día local: por defecto, hora de Buenos Aires (se puede cambiar con la variable TZ).
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';
/** Servidor de traslados - Sanatorio Juncal (v2). Ver docs/ y server/src/. Node >= 22.5 (node:sqlite). */
require('./src/servidor').iniciar().catch((e) => { console.error(e); process.exit(1); });
