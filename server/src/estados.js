'use strict';
/**
 * Máquina de estados del traslado (propia; no son códigos de ninguna API externa).
 * `fase` = estado operativo detallado. `estado` = macro compatible con la v1 (lo que ya entienden la app y la demo).
 */
const FASES = ['PENDIENTE', 'ASIGNADO', 'ACEPTADO', 'EN_CAMINO_ORIGEN', 'ORIGEN_VERIFICADO', 'PACIENTE_VERIFICADO', 'EN_TRASLADO',
  'DEMORADO', 'PAUSADO', 'REANUDADO', 'EN_DESTINO', 'ESPERANDO_RECEPCION', 'RETORNANDO', 'FINALIZADO', 'CANCELADO', 'POSTERGADO'];

const MACRO = { PENDIENTE: 'EMITIDA', ASIGNADO: 'EMITIDA', ACEPTADO: 'ACEPTADA', EN_CAMINO_ORIGEN: 'ACEPTADA', ORIGEN_VERIFICADO: 'ACEPTADA',
  PACIENTE_VERIFICADO: 'ACEPTADA', EN_TRASLADO: 'EN_TRASLADO', REANUDADO: 'EN_TRASLADO', EN_DESTINO: 'EN_TRASLADO',
  ESPERANDO_RECEPCION: 'EN_TRASLADO', RETORNANDO: 'EN_TRASLADO', FINALIZADO: 'COMPLETADA', CANCELADO: 'CANCELADA', POSTERGADO: 'POSTERGADA' };
const SUSPENDIDAS = ['PAUSADO', 'DEMORADO']; // el macro depende de la fase previa: un traslado pausado sigue activo y con responsable
const TERMINALES = ['FINALIZADO', 'CANCELADO'];
const ANTES_DE_RETIRAR = ['ACEPTADO', 'EN_CAMINO_ORIGEN', 'ORIGEN_VERIFICADO', 'PACIENTE_VERIFICADO'];
const EN_MOVIMIENTO = ['EN_TRASLADO', 'REANUDADO', 'RETORNANDO'];
const ACTIVAS = FASES.filter((f) => !TERMINALES.includes(f));

const T = {
  PENDIENTE: ['ASIGNADO', 'ACEPTADO', 'POSTERGADO', 'CANCELADO'],
  ASIGNADO: ['ASIGNADO', 'PENDIENTE', 'ACEPTADO', 'POSTERGADO', 'CANCELADO'],
  ACEPTADO: ['EN_CAMINO_ORIGEN', 'ORIGEN_VERIFICADO', 'PACIENTE_VERIFICADO', 'EN_TRASLADO', 'PAUSADO', 'DEMORADO', 'PENDIENTE', 'ASIGNADO', 'CANCELADO'],
  EN_CAMINO_ORIGEN: ['ORIGEN_VERIFICADO', 'PACIENTE_VERIFICADO', 'EN_TRASLADO', 'PAUSADO', 'DEMORADO', 'PENDIENTE', 'ASIGNADO', 'CANCELADO'],
  ORIGEN_VERIFICADO: ['PACIENTE_VERIFICADO', 'EN_TRASLADO', 'PAUSADO', 'DEMORADO', 'PENDIENTE', 'ASIGNADO', 'CANCELADO'],
  PACIENTE_VERIFICADO: ['EN_TRASLADO', 'PAUSADO', 'DEMORADO', 'PENDIENTE', 'CANCELADO'],
  EN_TRASLADO: ['EN_TRASLADO', 'RETORNANDO', 'EN_DESTINO', 'FINALIZADO', 'DEMORADO', 'PAUSADO', 'CANCELADO'],
  REANUDADO: ['EN_TRASLADO', 'RETORNANDO', 'EN_DESTINO', 'FINALIZADO', 'DEMORADO', 'PAUSADO', 'CANCELADO'],
  RETORNANDO: ['EN_DESTINO', 'FINALIZADO', 'DEMORADO', 'PAUSADO', 'CANCELADO'],
  DEMORADO: ['REANUDADO', 'EN_TRASLADO', 'RETORNANDO', 'EN_DESTINO', 'FINALIZADO', 'PAUSADO', 'ACEPTADO', 'EN_CAMINO_ORIGEN', 'ORIGEN_VERIFICADO', 'PACIENTE_VERIFICADO', 'CANCELADO'],
  PAUSADO: ['REANUDADO', 'EN_TRASLADO', 'RETORNANDO', 'EN_DESTINO', 'ESPERANDO_RECEPCION', 'ACEPTADO', 'EN_CAMINO_ORIGEN', 'ORIGEN_VERIFICADO', 'PACIENTE_VERIFICADO', 'CANCELADO'],
  EN_DESTINO: ['ESPERANDO_RECEPCION', 'FINALIZADO', 'DEMORADO', 'PAUSADO', 'CANCELADO'],
  ESPERANDO_RECEPCION: ['FINALIZADO', 'PAUSADO', 'CANCELADO'],
  POSTERGADO: ['PENDIENTE', 'ASIGNADO', 'CANCELADO'],
  FINALIZADO: [], CANCELADO: [],
};

const puede = (de, a) => !!T[de] && T[de].includes(a);
const macroDe = (fase, previa) => (SUSPENDIDAS.includes(fase) ? MACRO[previa] : MACRO[fase]);

class ErrorTransicion extends Error {
  constructor(de, a) { super(`Transición no permitida: ${de} → ${a}`); this.http = 409; this.codigo = 'TRANSICION_INVALIDA'; }
}
const COLUMNAS_EXTRA = new Set(['camillero_id', 'aceptado_en', 'retirado_en', 'completado_en', 'paciente_verificado_en', 'llegada_en', 'asignado_a',
  'nota_final', 'motivo_cancelacion', 'postergado_motivo', 'cancelacion_solicitada_en', 'cancelacion_resuelta_en', 'destino_id']);

/**
 * Cambia la fase de un traslado validando la transición y con control de concurrencia (compara la fase leída).
 * `extra` solo admite columnas de la lista blanca. Devuelve la nueva fase.
 */
function mover(db, t, nueva, ahora, extra = {}) {
  if (!FASES.includes(nueva)) throw new Error(`Fase desconocida: ${nueva}`);
  if (!puede(t.fase, nueva)) throw new ErrorTransicion(t.fase, nueva);
  const previa = SUSPENDIDAS.includes(nueva) ? (SUSPENDIDAS.includes(t.fase) ? t.fase_previa : t.fase) : null;
  const macro = macroDe(nueva, previa);
  const cols = Object.keys(extra);
  if (cols.some((c) => !COLUMNAS_EXTRA.has(c))) throw new Error('Columna no permitida');
  const sql = `UPDATE traslados SET fase=?, fase_desde=?, fase_previa=?, estado=?${cols.map((c) => `, ${c}=?`).join('')} WHERE id=? AND fase=?`;
  const r = db.prepare(sql).run(nueva, ahora, previa, macro, ...cols.map((c) => extra[c]), t.id, t.fase);
  if (r.changes === 0) { const e = new Error('El traslado cambió mientras lo operabas. Actualizá e intentá de nuevo.'); e.http = 409; e.codigo = 'CONCURRENCIA'; throw e; }
  return nueva;
}

/** Fase a la que se vuelve al reanudar: se retoma donde estaba; solo el traslado en marcha pasa a REANUDADO. */
const alReanudar = (previa) => (previa === 'EN_TRASLADO' ? 'REANUDADO' : previa);

module.exports = { FASES, MACRO, T, TERMINALES, ACTIVAS, ANTES_DE_RETIRAR, EN_MOVIMIENTO, SUSPENDIDAS, puede, macroDe, mover, alReanudar, ErrorTransicion };
