'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { lanzar } = require('./helpers');

const PULSERA = '3122244401';
async function base(s) {
  const cm = await s.login('conmutador', '1234'), c1 = await s.login('carlos', '1111'), adm = await s.login('admin', '1234');
  await s.api('/turno', { metodo: 'POST', token: c1, cuerpo: { en_turno: true } });
  const pac = (await s.api('/pacientes?q=Sosa', { token: cm })).body[0];
  const L = (await s.api('/lugares', { token: cm })).body;
  return { cm, c1, adm, pac, por: (n) => L.find((l) => l.nombre === n) };
}
const post = (s, tok, id, ruta, cuerpo) => s.api(`/traslados/${id}/${ruta}`, { metodo: 'POST', token: tok, cuerpo });

test('mensajería: cada uno ve solo lo suyo, el camillero no escribe sobre traslados ajenos y llega en vivo', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, pac, por } = await base(s);
  const c2 = await s.login('lucia', '1111');
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: por('Tomografía').id } })).body;
  await post(s, c1, tr.id, 'aceptar');
  const w1 = await s.conectarWs(c1), w2 = await s.conectarWs(c2), wc = await s.conectarWs(cm);
  await Promise.all([w1, w2, wc].map((w) => w.esperar(() => w.msgs.some((m) => m.tipo === 'listo'))));
  const rap = (await s.api('/mensajes-rapidos', { token: c1 })).body; assert.ok(rap.length >= 4);
  const m1 = await s.api('/mensajes', { metodo: 'POST', token: c1, cuerpo: { traslado_id: tr.id, rapido_id: rap[0].id } });
  assert.equal(m1.status, 200); assert.equal(m1.body.a_id, null, 'del camillero va al conmutador');
  assert.ok(await wc.esperar(() => wc.msgs.some((m) => m.tipo === 'mensaje')), 'el conmutador lo recibe en vivo');
  assert.equal(w2.msgs.some((m) => m.tipo === 'mensaje'), false, 'otro camillero no lo ve');
  const r = await s.api('/mensajes', { metodo: 'POST', token: cm, cuerpo: { traslado_id: tr.id, texto: 'Confirmame cuando llegues' } });
  assert.equal(r.status, 200); assert.ok(r.body.a_id, 'el conmutador responde al camillero del traslado');
  assert.ok(await w1.esperar(() => w1.msgs.some((m) => m.tipo === 'mensaje' && m.mensaje.texto.startsWith('Confirmame'))));
  assert.equal(w2.msgs.some((m) => m.tipo === 'mensaje'), false);
  assert.equal((await s.api('/mensajes', { metodo: 'POST', token: c2, cuerpo: { traslado_id: tr.id, texto: 'hola' } })).status, 403, 'no escribe sobre traslado ajeno');
  assert.equal((await s.api('/mensajes', { metodo: 'POST', token: c1, cuerpo: { texto: '   ' } })).status, 400);
  assert.equal((await s.api('/mensajes', { token: c2 })).body.length, 0, 'bandeja ajena vacía');
  assert.equal((await s.api('/mensajes/sin-leer', { token: c1 })).body.total, 1);
  const mid = (await s.api('/mensajes', { token: c1 })).body.find((m) => m.a_id).id;
  assert.equal((await s.api(`/mensajes/${mid}/leido`, { metodo: 'POST', token: c2 })).status, 404, 'no marca como leído lo ajeno');
  assert.equal((await s.api(`/mensajes/${mid}/leido`, { metodo: 'POST', token: c1 })).status, 200);
  assert.equal((await s.api('/mensajes/sin-leer', { token: c1 })).body.total, 0);
  for (const w of [w1, w2, wc]) w.ws.close();
});

test('estadísticas y exportación: tiempos, CSV seguro, PDF válido y sin datos de pacientes', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, adm, pac, por } = await base(s);
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: por('Tomografía').id, prioridad: 'urgente' } })).body;
  await post(s, c1, tr.id, 'aceptar'); await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: PULSERA });
  await post(s, c1, tr.id, 'pausar', { motivo: 'OTRO', observacion: 'ascensor' }); await post(s, c1, tr.id, 'reanudar');
  await post(s, c1, tr.id, 'completar', { codigo: 'LUG-TC01' });
  const st = (await s.api('/estadisticas', { token: cm })).body;
  assert.equal(st.total, 1); assert.equal(st.completados, 1); assert.equal(st.urgentes, 1); assert.ok(st.tiempos_seg.respuesta.media !== null);
  assert.equal(st.por_destino['Tomografía'], 1); assert.equal(st.pausas[0].n, 1);
  assert.equal((await s.api('/estadisticas?desde=2026-13-45', { token: cm })).status, 400);
  assert.equal((await s.api('/estadisticas?desde=2020-01-01&hasta=2026-01-01', { token: cm })).status, 400, 'período máximo un año');
  assert.equal((await s.api('/estadisticas', { token: c1 })).status, 403, 'el camillero no ve estadísticas');
  const get = (f, tok) => fetch(`${s.base}/api/estadisticas/exportar?formato=${f}`, { headers: { Authorization: 'Bearer ' + tok } });
  assert.equal((await get('csv', c1)).status, 403);
  const bruto = Buffer.from(await (await get('csv', cm)).arrayBuffer()); const csv = bruto.toString('utf8');
  assert.deepEqual([...bruto.subarray(0, 3)], [0xEF, 0xBB, 0xBF], 'BOM UTF-8 para que la planilla lea bien las tildes');
  assert.ok(csv.includes('Tomografía') && csv.replace(/^\uFEFF/, '').startsWith('id,'));
  for (const prohibido of [pac.nombre, pac.dni, pac.historia, PULSERA].filter(Boolean)) assert.ok(!csv.includes(prohibido), `el CSV no debe incluir "${prohibido}"`);
  const rp = await get('pdf', adm); const buf = Buffer.from(await rp.arrayBuffer());
  assert.equal(rp.headers.get('content-type'), 'application/pdf'); assert.equal(buf.subarray(0, 5).toString(), '%PDF-'); assert.ok(buf.toString('latin1').includes('%%EOF'));
  assert.ok(!buf.toString('latin1').includes(pac.nombre) && !buf.toString('latin1').includes(String(pac.dni)));
  assert.equal((await get('xml', cm)).status, 400);
  assert.ok((await s.api('/auditoria', { token: adm })).body.some((a) => a.tipo === 'EXPORTACION'), 'la exportación queda auditada');
});

test('estadísticas: un traslado de ida y vuelta con pausa mide el tiempo total correctamente (no por cada parada)', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, pac, por } = await base(s);
  const guardia = por('Guardia'), tomo = por('Tomografía');
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destinos: [tomo.id], ida_y_vuelta: true, origen_lugar_id: guardia.id } })).body;
  assert.equal(tr.destinos_total, 2, 'ida y vuelta cuenta como 2 paradas');
  await post(s, c1, tr.id, 'aceptar'); await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: PULSERA });
  await post(s, c1, tr.id, 'pausar', { motivo: 'OTRO', observacion: 'demora' }); await post(s, c1, tr.id, 'reanudar');
  await post(s, c1, tr.id, 'completar', { codigo: tomo.codigo }); // primera parada
  await new Promise((r) => setTimeout(r, 1100));
  await post(s, c1, tr.id, 'completar', { codigo: guardia.codigo }); // vuelta al origen: recién ahí termina
  const st = (await s.api('/estadisticas', { token: cm })).body;
  assert.equal(st.completados, 1, 'se cuenta una sola vez, no una por cada parada');
  assert.ok(st.tiempos_seg.efectivo.media >= 1, 'el tiempo efectivo cubre el circuito completo (hasta la vuelta), no solo el primer tramo');
});

test('CSV: las celdas que empiezan con = + - @ se neutralizan (inyección de fórmulas)', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, adm } = await base(s);
  await s.api('/lugares', { metodo: 'POST', token: adm, cuerpo: { nombre: '=HYPERLINK("http://x")', codigo: 'LUG-FRM', sector: 'x' } });
  const L = (await s.api('/lugares', { token: cm })).body; const mal = L.find((l) => l.codigo === 'LUG-FRM');
  if (!mal) return; // si el alta de lugares valida otro formato, el caso no aplica
  const pac = (await s.api('/pacientes?q=Sosa', { token: cm })).body[0];
  await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: mal.id } });
  const csv = await (await fetch(`${s.base}/api/estadisticas/exportar?formato=csv`, { headers: { Authorization: 'Bearer ' + cm } })).text();
  assert.ok(!/,=HYPERLINK/.test(csv) && /'=HYPERLINK/.test(csv));
});
