'use strict';
/* Modo demo: simula el servidor dentro del navegador/celular (sin conexión).
   El estado se guarda en localStorage y se sincroniza entre pestañas con BroadcastChannel,
   así se puede abrir "conmutador" en una pestaña y "camillero" en otra. */
const Demo = (() => {
  const KEY = 'cj_demo_state';
  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('cj_demo') : null;
  let listener = null;
  const now = () => new Date().toISOString();
  const seed = () => ({
    seq: 1,
    usuarios: [
      { id: 1, usuario: 'conmutador', nombre: 'Conmutador', rol: 'conmutador', en_turno: 0 },
      { id: 2, usuario: 'elias', nombre: 'Elias Ferreira', rol: 'camillero', en_turno: 1 },
      { id: 3, usuario: 'lucia', nombre: 'Lucía Fernández', rol: 'camillero', en_turno: 1 },
      { id: 4, usuario: 'marcos', nombre: 'Marcos Giménez', rol: 'camillero', en_turno: 0 },
    ],
    lugares: [[1, 'LUG-RX01', 'Rayos X'], [2, 'LUG-TC01', 'Tomografía'], [3, 'LUG-RM01', 'Resonancia'], [4, 'LUG-QX01', 'Quirófano 1'],
      [5, 'LUG-LAB1', 'Laboratorio'], [6, 'LUG-HEM1', 'Hemodinamia'], [7, 'LUG-UTI1', 'Terapia Intensiva'], [8, 'LUG-GUA1', 'Guardia']]
      .map(([id, codigo, nombre]) => ({ id, codigo, nombre, activo: 1 })),
    pacientes: [
      [1, '20345678', 'HC-10231', 'González, María Elena', '304-A', 'Internación 3° piso', '2034567801', 0, 1, 'camilla'],
      [2, '14876543', 'HC-10244', 'Pereyra, Roberto', '212-B', 'Internación 2° piso', '1487654301', 0, 0, 'silla'],
      [3, '31222444', 'HC-10250', 'Sosa, Valentina', 'UTI-04', 'Terapia Intensiva', '3122244401', 1, 1, 'camilla'],
      [4, '9876543', 'HC-10262', 'Rodríguez, Hugo Alberto', '306-A', 'Internación 3° piso', '987654301', 0, 0, 'camilla'],
      [5, '27111222', 'HC-10270', 'Acosta, Lidia', 'GUA-02', 'Guardia', '2711122201', 0, 0, 'silla'],
    ].map(([id, dni, historia, nombre, cama, sector, pulsera, aislamiento, oxigeno, movilidad]) => ({ id, dni, historia, nombre, cama, sector, pulsera, aislamiento, oxigeno, movilidad })),
    // Catálogos de la Fase 9: medio de transporte y accesorios/cuidados estructurados (antes solo texto libre en "requisitos").
    medios_transporte: [[1, 'Camilla'], [2, 'Silla de ruedas'], [3, 'Cama con monitor'], [4, 'Ambulancia interna']]
      .map(([id, nombre]) => ({ id, nombre, activo: 1 })),
    accesorios: [[1, 'Oxígeno portátil', 0], [2, 'Bomba de infusión', 0], [3, 'Monitor de signos vitales', 0], [4, 'Aislamiento', 0], [5, 'Hemoderivados', 1]]
      .map(([id, nombre, requiere_verificacion]) => ({ id, nombre, requiere_verificacion, activo: 1 })),
    traslados: [], eventos: [],
  });
  let st = null;
  const load = () => { try { st = JSON.parse(localStorage.getItem(KEY)); } catch { st = null; } if (!st) { st = seed(); save(); } return st; };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };
  const reset = () => { st = seed(); save(); };
  const err = (m, code = 409) => { const e = new Error(m); e.code = code; throw e; };
  const norm = (s) => String(s ?? '').trim().toUpperCase();
  const usr = (id) => st.usuarios.find((u) => u.id === id);
  const pub = (u) => ({ id: u.id, usuario: u.usuario, nombre: u.nombre, rol: u.rol, en_turno: !!u.en_turno });
  const full = (t) => { const p = st.pacientes.find((x) => x.id === t.paciente_id), l = st.lugares.find((x) => x.id === t.destino_id);
    const medio = t.medio_transporte_id ? st.medios_transporte.find((x) => x.id === t.medio_transporte_id) : null;
    const origenLugar = t.origen_lugar_id ? st.lugares.find((x) => x.id === t.origen_lugar_id) : null;
    return { ...t, paciente: p.nombre, dni: p.dni, historia: p.historia, cama: p.cama, paciente_sector: p.sector, aislamiento: p.aislamiento, oxigeno: p.oxigeno, movilidad: p.movilidad,
      destino: l.nombre, destino_codigo: l.codigo, camillero: t.camillero_id ? usr(t.camillero_id).nombre : null, emisor: t.emitido_por ? usr(t.emitido_por).nombre : null,
      medio_transporte: medio ? medio.nombre : null, origen_lugar: origenLugar ? origenLugar.nombre : null,
      accesorios: (t.accesorios_ids || []).map((id) => st.accesorios.find((a) => a.id === id)).filter(Boolean).map((a) => ({ id: a.id, nombre: a.nombre, requiere_verificacion: !!a.requiere_verificacion, verificado: false })) }; };
  const ev = (id, u, tipo, detalle) => st.eventos.push({ id: st.eventos.length + 1, traslado_id: id, ts: now(), usuario: u, tipo, detalle: detalle || null });
  const emit = (tipo, traslado, extra = {}) => { const m = { tipo, traslado: traslado ? full(traslado) : null, ...extra };
    bc && bc.postMessage(m); listener && setTimeout(() => listener(m), 30); };
  // Igual que el servidor v2: coincidencia exacta con la pulsera ("<pulsera>" o "PAC:<pulsera>"); sin fragmentos, DNI ni historia.
  const pacPorCodigo = (c) => { let raw = norm(c); if (raw.startsWith('PAC:')) raw = raw.slice(4); if (!raw || !/^[A-Z0-9:_.\-]+$/.test(raw)) return null;
    const f = st.pacientes.filter((x) => norm(x.pulsera) === raw); return f.length === 1 ? f[0] : null; };
  const activos = ['EMITIDA', 'ACEPTADA', 'EN_TRASLADO'];

  async function api(path, method, body, token) {
    await new Promise((r) => setTimeout(r, 120)); load();
    const [p, qs] = path.split('?'); const q = new URLSearchParams(qs || ''); const me = token ? usr(Number(String(token).split(':')[1])) : null;
    const m = (re) => p.match(re);
    if (p === '/health') return { ok: true };
    if (p === '/login') { const u = st.usuarios.find((x) => x.usuario === body.usuario); if (!u) err('Usuario inválido', 401); return { token: 'demo:' + u.id, usuario: pub(u) }; }
    if (!me) err('Sesión vencida', 401);
    if (p === '/me') return pub(me);
    if (p === '/logout') { if (me.rol === 'camillero') me.en_turno = 0; save(); emit('equipo', null); return { ok: true }; }
    if (p === '/pin') return { ok: true };
    if (p === '/turno') { me.en_turno = body.en_turno ? 1 : 0; save(); emit('equipo', null); return { en_turno: !!me.en_turno }; }
    if (p === '/equipo') return st.usuarios.filter((u) => u.rol === 'camillero').map((u) => ({ id: u.id, nombre: u.nombre, en_turno: !!u.en_turno,
      // En la demo no hay una conexión real que se pueda perder: todos los de turno figuran conectados (nunca "⚠ Sin conexión" sin motivo).
      conectado: true,
      ocupado: st.traslados.some((t) => t.camillero_id === u.id && ['ACEPTADA', 'EN_TRASLADO'].includes(t.estado)) }));
    if (p === '/lugares') return st.lugares;
    if (p === '/catalogos') return { medios_transporte: st.medios_transporte, accesorios: st.accesorios };
    if (p === '/pacientes') { const s = (q.get('q') || '').toLowerCase(); return st.pacientes.filter((x) => [x.nombre, x.dni, x.cama, x.historia].some((v) => String(v).toLowerCase().includes(s))); }
    if (p === '/estadisticas') { const T = st.traslados; const min = (a, b) => (new Date(b) - new Date(a)) / 60000; const avg = (a) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null);
      return { total: T.length, completados: T.filter((t) => t.estado === 'COMPLETADA').length, pendientes: T.filter((t) => t.estado === 'EMITIDA').length,
        en_curso: T.filter((t) => ['ACEPTADA', 'EN_TRASLADO'].includes(t.estado)).length, min_respuesta: avg(T.filter((t) => t.aceptado_en).map((t) => min(t.emitido_en, t.aceptado_en))),
        min_traslado: avg(T.filter((t) => t.completado_en).map((t) => min(t.aceptado_en, t.completado_en))) }; }
    if (p === '/traslados' && method === 'GET') {
      let r;
      if (me.rol === 'camillero') r = q.get('historial') ? st.traslados.filter((t) => t.camillero_id === me.id && t.estado === 'COMPLETADA').reverse()
        : st.traslados.filter((t) => t.estado === 'EMITIDA' || (t.camillero_id === me.id && ['ACEPTADA', 'EN_TRASLADO'].includes(t.estado)))
            .sort((a, b) => (b.prioridad === 'urgente') - (a.prioridad === 'urgente') || a.id - b.id);
      else r = [...st.traslados].sort((a, b) => (activos.includes(b.estado) - activos.includes(a.estado)) || b.id - a.id);
      return r.map(full);
    }
    if (p === '/traslados' && method === 'POST') {
      const pa = st.pacientes.find((x) => x.id === body.paciente_id);
      // Fase 9: la interfaz manda "destinos" (array ordenado, el primero es el destino principal), ya no "destino_id" suelto.
      const idsDestinos = (Array.isArray(body.destinos) && body.destinos.length ? body.destinos : [body.destino_id]).map(Number);
      const lugaresDestino = idsDestinos.map((id) => st.lugares.find((x) => x.id === id));
      if (!pa || !idsDestinos.length || lugaresDestino.some((l) => !l)) err('Paciente o destino inválido', 400);
      if (st.traslados.some((t) => t.paciente_id === pa.id && activos.includes(t.estado))) err('Ese paciente ya tiene un traslado en curso');
      const idaYVuelta = body.ida_y_vuelta === true;
      const origenLugarId = body.origen_lugar_id ? Number(body.origen_lugar_id) : null;
      if (idaYVuelta && (!origenLugarId || !st.lugares.find((x) => x.id === origenLugarId))) err('Para un traslado de ida y vuelta indicá el lugar de origen al que se vuelve', 400);
      let medioId = null;
      if (body.medio_transporte_id != null) { medioId = Number(body.medio_transporte_id); if (!st.medios_transporte.find((x) => x.id === medioId)) err('Medio de transporte inválido', 400); }
      const accesoriosIds = [...new Set((Array.isArray(body.accesorios) ? body.accesorios : []).map(Number))];
      if (accesoriosIds.some((id) => !st.accesorios.find((a) => a.id === id))) err('Accesorio inválido', 400);
      const t = { id: st.seq++, paciente_id: pa.id, origen: body.origen || [pa.sector, pa.cama].filter(Boolean).join(' · '),
        destino_id: lugaresDestino[0].id, destinos_pendientes: lugaresDestino.slice(1).map((l) => l.id), destino_num: 1, destinos_total: lugaresDestino.length + (idaYVuelta ? 1 : 0),
        ida_y_vuelta: idaYVuelta, origen_lugar_id: origenLugarId, vuelta_en_curso: false, medio_transporte_id: medioId, accesorios_ids: accesoriosIds,
        prioridad: body.prioridad === 'urgente' ? 'urgente' : 'normal',
        requisitos: body.requisitos || '', nota_emision: body.nota || '', estado: 'EMITIDA', emitido_por: me.id, emitido_en: now(), camillero_id: null, aceptado_en: null, retirado_en: null, completado_en: null, nota_final: '' };
      st.traslados.push(t); ev(t.id, me.nombre, 'EMITIDA', body.nota); save(); emit('nueva', t); return full(t);
    }
    const mt = m(/^\/traslados\/(\d+)\/([\w-]+)$/);
    if (mt) {
      const t = st.traslados.find((x) => x.id === Number(mt[1])); const a = mt[2]; if (!t) err('No existe', 404);
      if (a === 'eventos') return st.eventos.filter((e) => e.traslado_id === t.id);
      if (a === 'aceptar') {
        if (!me.en_turno) err('Activá "En turno" para aceptar traslados');
        if (st.traslados.some((x) => x.camillero_id === me.id && ['ACEPTADA', 'EN_TRASLADO'].includes(x.estado))) err('Ya tenés un traslado en curso');
        if (t.estado !== 'EMITIDA') err('Otro camillero ya tomó este traslado');
        t.estado = 'ACEPTADA'; t.camillero_id = me.id; t.aceptado_en = now(); ev(t.id, me.nombre, 'ACEPTADA');
      } else if (a === 'liberar') { if (t.camillero_id !== me.id || t.estado !== 'ACEPTADA') err('No se puede devolver'); t.estado = 'EMITIDA'; t.camillero_id = null; t.aceptado_en = null; ev(t.id, me.nombre, 'DEVUELTA'); save(); emit('nueva', t, { devuelta: true }); return full(t); }
      else if (a === 'retirar') {
        if (t.camillero_id !== me.id || t.estado !== 'ACEPTADA') err('Traslado no disponible para retirar');
        const pa = pacPorCodigo(body.codigo); if (!pa) err('Pulsera no reconocida. Probá de nuevo.', 404);
        if (pa.id !== t.paciente_id) err('⚠ PACIENTE INCORRECTO: la pulsera no corresponde al paciente de esta orden. No lo retires.');
        t.estado = 'EN_TRASLADO'; t.retirado_en = now(); ev(t.id, me.nombre, 'PACIENTE_VERIFICADO');
      } else if (a === 'completar') {
        if (t.camillero_id !== me.id || t.estado !== 'EN_TRASLADO') err('Traslado no está en curso');
        const l = st.lugares.find((x) => x.id === t.destino_id); if (norm(body.codigo) !== norm(l.codigo)) err(`⚠ QR de otro lugar. El destino es "${l.nombre}".`);
        // Fase 9: si hay más paradas ordenadas pendientes, avanza a la siguiente sin cerrar el traslado.
        if (t.destinos_pendientes && t.destinos_pendientes.length) {
          t.destino_id = t.destinos_pendientes.shift(); t.destino_num++;
          ev(t.id, me.nombre, 'DESTINO_VERIFICADO', `${l.nombre} (${t.destino_num - 1}/${t.destinos_total})`);
        } else if (t.ida_y_vuelta && !t.vuelta_en_curso) {
          // Última parada de ida cumplida: ahora el regreso al lugar de origen cuenta como la parada final.
          t.vuelta_en_curso = true; t.destino_id = t.origen_lugar_id; t.destino_num++;
          ev(t.id, me.nombre, 'REGRESO_INICIADO', `${l.nombre} (${t.destino_num - 1}/${t.destinos_total})`);
        } else {
          t.estado = 'COMPLETADA'; t.completado_en = now(); t.nota_final = String(body.nota || '').slice(0, 500); ev(t.id, me.nombre, 'COMPLETADA', body.nota);
        }
      } else if (a === 'cancelar') {
        if (t.estado === 'EN_TRASLADO') err('El paciente ya fue retirado: usá "Solicitar cancelación" para que el camillero confirme la entrega.');
        t.estado = 'CANCELADA'; ev(t.id, me.nombre, 'CANCELADA', body.motivo); save(); emit('actualizada', t, { cancelada: true }); return full(t); }
      else if (a === 'solicitar-cancelacion') {
        if (t.estado !== 'EN_TRASLADO') err('Solo aplica a traslados con el paciente ya retirado');
        t.cancelacion_solicitada_en = now(); t.motivo_cancelacion = body.motivo || ''; ev(t.id, me.nombre, 'CANCELACION_SOLICITADA', body.motivo); save(); emit('actualizada', t, { cancelacion_solicitada: true }); return full(t); }
      else if (a === 'resolver-cancelacion') {
        if (t.camillero_id !== me.id || t.estado !== 'EN_TRASLADO' || !t.cancelacion_solicitada_en) err('No hay una cancelación pendiente en tu traslado');
        if (String(body.nota || '').trim().length < 5) err('Indicá dónde y a quién quedó entregado el paciente', 400);
        t.cancelacion_resuelta_en = now(); t.nota_final = body.nota; ev(t.id, me.nombre, 'ENTREGA_CONFIRMADA_POR_CAMILLERO', body.nota); save(); emit('actualizada', t); return full(t); }
      else if (a === 'confirmar-cancelacion') {
        if (t.estado !== 'EN_TRASLADO' || !t.cancelacion_resuelta_en) err('El camillero todavía no confirmó la entrega');
        t.estado = 'CANCELADA'; ev(t.id, me.nombre, 'CANCELADA_CONFIRMADA', t.motivo_cancelacion); save(); emit('actualizada', t, { cancelada: true }); return full(t); }
      else err('Acción desconocida', 404);
      save(); emit('actualizada', t); return full(t);
    }
    err('No disponible en la demo', 404);
  }

  /** Camilleros "virtuales": ayudan a que la demo tenga vida cuando se prueba solo. */
  async function bots(rol) {
    load();
    const tokL = 'demo:3';
    if (rol === 'camillero') { // el conmutador virtual emite un traslado urgente a los pocos segundos
      setTimeout(async () => { load(); if (!st.traslados.some((t) => activos.includes(t.estado)))
        await api('/traslados', 'POST', { paciente_id: 3, destinos: [2], prioridad: 'urgente', requisitos: 'Oxígeno, Aislamiento, Monitor', nota: 'Control con médico de guardia al llegar' }, 'demo:1').catch(() => {}); }, 4000);
    }
  }
  /** Lucía (virtual) atiende lo que emite el conmutador en la demo, para que se vea el seguimiento. */
  function lucia(t) {
    const step = async (ms, fn) => new Promise((r) => setTimeout(async () => { try { await fn(); } catch {} r(); }, ms));
    (async () => {
      await step(5000, () => load() && st.traslados.find((x) => x.id === t.id).estado === 'EMITIDA' && api(`/traslados/${t.id}/aceptar`, 'POST', {}, 'demo:3'));
      const pa = () => st.pacientes.find((x) => x.id === t.paciente_id);
      await step(6000, () => api(`/traslados/${t.id}/retirar`, 'POST', { codigo: pa().pulsera }, 'demo:3'));
      // Recorre cada parada en orden (incluido el regreso, si es ida y vuelta) hasta que el traslado quede completo.
      let sigue = true;
      while (sigue) {
        await step(6000, async () => {
          load(); const actual = st.traslados.find((x) => x.id === t.id);
          if (!actual || actual.estado !== 'EN_TRASLADO') { sigue = false; return; }
          const lg = st.lugares.find((x) => x.id === actual.destino_id);
          const r = await api(`/traslados/${t.id}/completar`, 'POST', { codigo: lg.codigo, nota: 'Paciente tranquilo' }, 'demo:3');
          if (r.estado === 'COMPLETADA') sigue = false;
        });
      }
    })();
  }
  if (bc) bc.onmessage = (e) => { listener && listener(e.data); };
  return { api, reset, load, bots, lucia, onMessage: (f) => { listener = f; }, pacienteCodigo: (id) => (st || load()).pacientes.find((x) => x.id === id)?.pulsera };
})();
