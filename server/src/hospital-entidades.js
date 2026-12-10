'use strict';
/**
 * Arquitectura modular del adaptador hospitalario, por entidad (Fase 2.2).
 *
 * `hospital.js` (sin tocar en este archivo) ya hace, de verdad, la importación de pacientes
 * desde un sistema externo — es real, probada y en uso. Este módulo es distinto a propósito:
 * es el armazón para las DEMÁS entidades que pide la integración completa (usuarios, traslados,
 * estados, destinos, sitios, medios de transporte, accesorios, observaciones, pausas, mensajes,
 * sincronización, registro de dispositivos), que todavía NO tienen un contrato oficial del
 * sanatorio. Mientras no exista ese contrato:
 *   - Cada entidad solo puede usar el PROVEEDOR SIMULADO (datos de prueba, en memoria).
 *   - No hay ningún camino de código que llegue a hacer una petición real por estas entidades:
 *     `proveedorReal(entidad)` existe como lugar donde se conectaría ese contrato el día que
 *     esté documentado y autorizado, pero hoy mismo lanza un error explícito en vez de intentar
 *     adivinar una URL o un formato.
 *
 * Modelo de datos interno normalizado: cada registro que entra por acá se separa siempre en
 *   - `interno`: el id que usa esta app (si el registro ya existe de este lado).
 *   - `externo`: el id tal como lo tiene el sistema institucional (nunca se mezcla con el interno).
 *   - `origen`: 'institucional' siempre que venga de acá (nunca aparece como si fuera dato propio).
 *   - `sincronizado_en` / `error_sincronizacion`: estado de sincronización por registro, no global,
 *     para poder saber exactamente qué entró bien y qué falló sin tener que adivinar.
 */

const ENTIDADES = ['usuarios', 'pacientes', 'traslados', 'estados_traslado', 'destinos', 'sitios', 'medios_transporte', 'accesorios', 'observaciones', 'pausas', 'mensajes', 'dispositivos'];

/** Normaliza un registro crudo del proveedor a la forma interna común a todas las entidades. */
function normalizar(entidad, crudo, { idInterno = null } = {}) {
  return {
    entidad, interno: idInterno, externo: crudo && crudo.id != null ? String(crudo.id) : null,
    origen: 'institucional', datos: crudo && crudo.datos ? crudo.datos : {},
    sincronizado_en: new Date().toISOString(), error_sincronizacion: null,
  };
}

/**
 * Proveedor simulado: datos de ejemplo fijos, en memoria, para desarrollar y probar la
 * arquitectura de cada entidad sin depender de (ni arriesgar) ningún sistema real.
 * Nunca hace una petición de red.
 */
function proveedorSimulado() {
  const fijo = {
    usuarios: [{ id: 'U-1', datos: { nombre: 'Camillero de ejemplo (simulado)', rol: 'camillero' } }],
    pacientes: [{ id: 'P-1', datos: { nombre: 'Paciente de ejemplo (simulado)', dni: '00000000' } }],
    traslados: [{ id: 'T-1', datos: { estado: 'EMITIDA' } }],
    estados_traslado: [{ id: 'E-1', datos: { nombre: 'EMITIDA' } }],
    destinos: [{ id: 'D-1', datos: { nombre: 'Rayos X (simulado)' } }],
    sitios: [{ id: 'S-1', datos: { nombre: 'Internación 3° piso (simulado)' } }],
    medios_transporte: [{ id: 'M-1', datos: { nombre: 'Camilla (simulado)' } }],
    accesorios: [{ id: 'A-1', datos: { nombre: 'Oxígeno portátil (simulado)' } }],
    observaciones: [{ id: 'O-1', datos: { texto: 'Observación de ejemplo (simulada)' } }],
    pausas: [{ id: 'PA-1', datos: { motivo: 'Ejemplo (simulado)' } }],
    mensajes: [{ id: 'MSG-1', datos: { texto: 'Mensaje de ejemplo (simulado)' } }],
    dispositivos: [{ id: 'DEV-1', datos: { plataforma: 'android' } }],
  };
  return {
    simulado: true,
    async listar(entidad) {
      if (!ENTIDADES.includes(entidad)) throw new Error(`Entidad desconocida: ${entidad}`);
      return (fijo[entidad] || []).map((c) => normalizar(entidad, c));
    },
  };
}

/**
 * El proveedor real todavía no existe para ninguna entidad de este módulo: no hay contrato
 * oficial documentado por Sistemas (ver docs/REQUISITOS-INTEGRACION-SISTEMAS.md). Se deja esta
 * función como el único lugar donde se conectaría — hoy rechaza explícitamente, para que nadie
 * termine haciendo una petición real "por las dudas" basada en nombres de clases o rutas
 * extraídas de la APK de referencia.
 */
function proveedorReal(_entidad) {
  throw new Error('No hay contrato oficial de integración todavía para esta entidad: falta documentación y autorización de Sistemas (ver docs/REQUISITOS-INTEGRACION-SISTEMAS.md). No se realiza ninguna petición real.');
}

/**
 * Crea el adaptador. `cfg.HOSPITAL_ENTIDADES_PROVEEDOR` solo admite 'simulado' (o queda sin usar).
 * Cualquier otro valor deja el adaptador inhabilitado con el motivo explícito, en vez de intentar
 * algo contra un servidor real sin contrato.
 */
function crearAdaptadorEntidades(cfg = {}) {
  const modoProveedor = cfg.HOSPITAL_ENTIDADES_PROVEEDOR || 'simulado';
  const habilitado = modoProveedor === 'simulado';
  const proveedor = habilitado ? proveedorSimulado() : null;
  const estado = { habilitado, proveedor: modoProveedor, motivo: habilitado ? '' : 'Proveedor no soportado: solo "simulado" hasta tener contrato oficial.' };

  async function listar(entidad) {
    if (!ENTIDADES.includes(entidad)) return { ok: false, entidad, motivo: `Entidad desconocida: ${entidad}`, registros: [] };
    if (!habilitado) return { ok: false, entidad, motivo: estado.motivo, registros: [] };
    try { return { ok: true, entidad, registros: await proveedor.listar(entidad) }; }
    catch (e) { return { ok: false, entidad, motivo: e.message, registros: [] }; }
  }

  const interfaz = {};
  for (const e of ENTIDADES) interfaz[e] = () => listar(e);
  return { estado, entidades: ENTIDADES, listar, ...interfaz, proveedorReal };
}

module.exports = { crearAdaptadorEntidades, proveedorSimulado, proveedorReal, normalizar, ENTIDADES };
