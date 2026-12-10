'use strict';
/** Estadísticas operativas por período y exportación CSV/PDF. Los reportes no incluyen nombre, DNI ni historia clínica (minimización de datos). */
const { pdf } = require('./pdf');

module.exports = function rutasEstadisticas(app, { db, seg, auth, err }) {
  const FECHA = /^\d{4}-\d{2}-\d{2}$/;
  /** Período [desde, hasta] en hora local del servidor; por defecto hoy. Máximo 366 días. */
  function periodo(q) {
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const ini = (s) => { const d = new Date(`${s}T00:00:00`); return Number.isNaN(d.getTime()) ? null : d; };
    const d = q.desde ? (FECHA.test(q.desde) ? ini(q.desde) : null) : hoy;
    const h = q.hasta ? (FECHA.test(q.hasta) ? ini(q.hasta) : null) : hoy;
    if (!d || !h || h < d) return { error: 'Período inválido (usá AAAA-MM-DD y desde ≤ hasta)' };
    if ((h - d) / 86400000 > 366) return { error: 'El período máximo es de un año' };
    const fin = new Date(h); fin.setDate(fin.getDate() + 1);
    return { desde: d.toISOString(), hasta: fin.toISOString(), d: q.desde || hoy.toISOString().slice(0, 10), h: q.hasta || hoy.toISOString().slice(0, 10) };
  }
  const seg_ = (a, b) => (a && b ? Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 1000)) : null);
  const media = (v) => (v.length ? Math.round(v.reduce((x, y) => x + y, 0) / v.length) : null);
  const p90 = (v) => (v.length ? [...v].sort((x, y) => x - y)[Math.min(v.length - 1, Math.floor(v.length * 0.9))] : null);
  const cuenta = (arr, f) => { const o = {}; for (const x of arr) { const k = f(x) || '—'; o[k] = (o[k] || 0) + 1; } return o; };

  function datos(p) {
    const rows = db.prepare(`SELECT t.id,t.prioridad,t.estado,t.fase,t.emitido_en,t.aceptado_en,t.retirado_en,t.completado_en,t.pausa_acumulada_seg,t.motivo_cancelacion,
      l.nombre AS destino, c.nombre AS camillero, tt.nombre AS tipo FROM traslados t JOIN lugares l ON l.id=t.destino_id LEFT JOIN usuarios c ON c.id=t.camillero_id
      LEFT JOIN tipos_traslado tt ON tt.id=t.tipo_traslado_id WHERE t.emitido_en >= ? AND t.emitido_en < ? ORDER BY t.emitido_en`).all(p.desde, p.hasta);
    const f = rows.map((t) => ({ ...t, respuesta: seg_(t.emitido_en, t.aceptado_en), desplaz: seg_(t.aceptado_en, t.retirado_en),
      total: t.completado_en ? seg_(t.emitido_en, t.completado_en) : null,
      efectivo: t.retirado_en && t.completado_en ? Math.max(0, seg_(t.retirado_en, t.completado_en) - (t.pausa_acumulada_seg || 0)) : null }));
    const v = (k) => f.map((x) => x[k]).filter((x) => x != null);
    const pausas = db.prepare(`SELECT m.nombre AS motivo, pa.tipo, COUNT(*) n, COALESCE(SUM(pa.duracion_seg),0) seg FROM traslado_pausas pa JOIN motivos_pausa m ON m.id=pa.motivo_id
      JOIN traslados t ON t.id=pa.traslado_id WHERE t.emitido_en >= ? AND t.emitido_en < ? GROUP BY m.nombre, pa.tipo ORDER BY n DESC`).all(p.desde, p.hasta);
    return { filas: f, pausas, resumen: {
      periodo: { desde: p.d, hasta: p.h }, total: f.length,
      completados: f.filter((x) => x.estado === 'COMPLETADA').length, cancelados: f.filter((x) => x.estado === 'CANCELADA').length,
      pendientes: f.filter((x) => x.estado === 'EMITIDA').length, postergados: f.filter((x) => x.estado === 'POSTERGADA').length,
      en_curso: f.filter((x) => ['ACEPTADA', 'EN_TRASLADO'].includes(x.estado)).length, urgentes: f.filter((x) => x.prioridad === 'urgente').length,
      tiempos_seg: { respuesta: { media: media(v('respuesta')), p90: p90(v('respuesta')) }, desplazamiento: { media: media(v('desplaz')) },
        total: { media: media(v('total')), p90: p90(v('total')) }, efectivo: { media: media(v('efectivo')) } },
      por_destino: cuenta(f, (x) => x.destino), por_camillero: cuenta(f.filter((x) => x.estado === 'COMPLETADA'), (x) => x.camillero),
      por_tipo: cuenta(f, (x) => x.tipo), pausas } };
  }

  app.get('/api/estadisticas', auth('conmutador', 'admin'), (req, res) => {
    const p = periodo(req.query); if (p.error) return err(res, 400, p.error);
    const { resumen: r } = datos(p), mn = (s) => (s == null ? null : Math.round((s / 60) * 10) / 10);
    res.json({ ...r, // claves de la v1 (se conservan para la app): minutos
      completados: r.completados, pendientes: r.pendientes, en_curso: r.en_curso, min_respuesta: mn(r.tiempos_seg.respuesta.media),
      min_traslado: mn(r.tiempos_seg.efectivo.media) });
  });

  // Protege contra inyección de fórmulas al abrir el CSV en una planilla.
  const celda = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const hms = (s) => (s == null ? '' : s);

  app.get('/api/estadisticas/exportar', auth('conmutador', 'admin'), (req, res) => {
    const p = periodo(req.query); if (p.error) return err(res, 400, p.error);
    const formato = req.query.formato === 'pdf' ? 'pdf' : req.query.formato === 'csv' ? 'csv' : null; if (!formato) return err(res, 400, 'Formato: csv o pdf');
    const { filas, resumen: r } = datos(p);
    seg.audit('EXPORTACION', req.user.id, `${formato} ${p.d}..${p.h} (${filas.length} traslados)`, req.ip);
    const nombre = `traslados_${p.d}_${p.h}.${formato}`;
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`); res.setHeader('Cache-Control', 'no-store');
    if (formato === 'csv') {
      const cab = ['id', 'emitido', 'prioridad', 'tipo', 'destino', 'camillero', 'estado', 'fase', 'respuesta_seg', 'desplazamiento_seg', 'espera_seg', 'total_seg', 'efectivo_seg'];
      const lineas = [cab.join(',')].concat(filas.map((x) => [x.id, x.emitido_en, x.prioridad, x.tipo, x.destino, x.camillero, x.estado, x.fase, hms(x.respuesta), hms(x.desplaz), x.pausa_acumulada_seg || 0, hms(x.total), hms(x.efectivo)].map(celda).join(',')));
      res.type('text/csv; charset=utf-8'); return res.send('﻿' + lineas.join('\r\n') + '\r\n');
    }
    const m = (s) => (s == null ? '-' : `${Math.floor(s / 60)} min ${s % 60} s`);
    const L = [`Periodo: ${p.d} a ${p.h}`, '', '# Resumen', `Traslados: ${r.total} (completados ${r.completados}, cancelados ${r.cancelados}, pendientes ${r.pendientes}, postergados ${r.postergados}, en curso ${r.en_curso}, urgentes ${r.urgentes})`,
      `Respuesta media: ${m(r.tiempos_seg.respuesta.media)} (p90 ${m(r.tiempos_seg.respuesta.p90)})`, `Desplazamiento medio: ${m(r.tiempos_seg.desplazamiento.media)}`,
      `Duracion total media: ${m(r.tiempos_seg.total.media)} (p90 ${m(r.tiempos_seg.total.p90)})`, `Tiempo efectivo medio: ${m(r.tiempos_seg.efectivo.media)}`, '',
      '# Por destino', ...Object.entries(r.por_destino).map(([k, v]) => `${k}: ${v}`), '', '# Completados por camillero', ...Object.entries(r.por_camillero).map(([k, v]) => `${k}: ${v}`), '',
      '# Pausas y demoras', ...(r.pausas.length ? r.pausas.map((x) => `${x.tipo} - ${x.motivo}: ${x.n} (${m(x.seg)})`) : ['Sin pausas']), '',
      '# Detalle (sin datos de pacientes)', ...filas.map((x) => `#${x.id} ${x.emitido_en.slice(0, 16).replace('T', ' ')} ${x.prioridad} -> ${x.destino} | ${x.camillero || 'sin asignar'} | ${x.fase} | ${m(x.total)}`)]
      .map((l) => String(l).normalize('NFC').replace(/[^\x20-\x7E\xA0-\xFF#]/g, '?'));
    res.type('application/pdf'); res.send(pdf('Camilleros Juncal - Reporte de traslados', L));
  });
};
