'use strict';
/**
 * Qué ve cada rol de un traslado. Lista blanca: lo que no está acá no sale del servidor.
 * Nunca se envía el código esperado del QR de destino (destino_codigo).
 */
const COMUN = ['id', 'paciente_id', 'estado', 'prioridad', 'requisitos', 'nota_emision', 'origen', 'destino', 'destino_id',
  'emitido_en', 'aceptado_en', 'retirado_en', 'completado_en', 'camillero_id', 'camillero', 'nota_final',
  'cancelacion_solicitada_en', 'cancelacion_resuelta_en', 'cama', 'paciente_sector', 'aislamiento', 'oxigeno', 'movilidad', 'paciente',
  'medio_transporte', 'ida_y_vuelta', 'destinos', 'destinos_total', 'destino_num', 'accesorios', 'pausa_activa', 'pausa_acumulada_seg',
  'fase', 'fase_desde', 'tipo_traslado', 'pasos', 'proximo_paso', 'requiere_recepcion', 'asignado_a', 'postergado_motivo', 'alerta_demora',
  'respuesta_seg', 'desplazamiento_seg', 'espera_seg', 'total_seg', 'efectivo_seg'];
const pick = (t, campos) => { const o = {}; for (const k of campos) if (k in t) o[k] = t[k]; return o; };

function paraCamillero(t) {
  const o = pick(t, COMUN);
  o.dni = t.dni ? `•••${String(t.dni).slice(-3)}` : null; // identificación mínima, sin DNI completo ni historia clínica
  return o;
}
function paraConmutador(t) { return { ...pick(t, [...COMUN, 'emisor', 'motivo_cancelacion', 'emitido_por']), dni: t.dni, historia: t.historia }; }
/** Lo único que ve un camillero de un traslado que no es suyo (para cerrar su alerta). */
const minimo = (t) => pick(t, ['id', 'estado', 'camillero_id', 'camillero']);

function para(user, t) { return user.rol === 'camillero' ? paraCamillero(t) : paraConmutador(t); }
module.exports = { para, paraCamillero, paraConmutador, minimo };
