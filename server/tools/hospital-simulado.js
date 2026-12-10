#!/usr/bin/env node
'use strict';
/**
 * Servidor hospitalario SIMULADO (datos ficticios) para probar el adaptador sin tocar ningún sistema real.
 *   node tools/hospital-simulado.js [puerto]        → http://127.0.0.1:PUERTO/pacientes  (token: "token-simulado")
 * Modos de falla para pruebas: ?modo=500 | lento | basura | enorme | sinlista
 */
const http = require('http');
const PACIENTES = [
  { documento: '90000001', apellidoNombre: 'Ficticio, Ana', hc: 'SIM-0001', ubicacion: { cama: 'SIM-101', servicio: 'Clinica Medica' }, pulsera: 'SIM0000001', oxigeno: 'si', aislamiento: 'no', movilidad: 'silla', admision: 'A-1' },
  { documento: '90000002', apellidoNombre: 'Ficticio, Beto', hc: 'SIM-0002', ubicacion: { cama: 'SIM-102', servicio: 'Terapia' }, pulsera: 'SIM0000002', oxigeno: 'no', aislamiento: 'si', movilidad: 'camilla', admision: 'A-2' },
  { documento: 'xx', apellidoNombre: 'Registro inválido', hc: 'SIM-0003', ubicacion: {}, pulsera: 'SIM0000003' },       // debe descartarse
];
function crear({ token = 'token-simulado', pacientes = PACIENTES } = {}) {
  const visto = { pedidos: 0, ultimaAuth: null };
  const srv = http.createServer((req, res) => {
    visto.pedidos++; visto.ultimaAuth = req.headers.authorization || null;
    const u = new URL(req.url, 'http://x'), modo = u.searchParams.get('modo');
    if (req.headers.authorization !== `Bearer ${token}`) { res.statusCode = 401; return res.end('{"error":"no autorizado"}'); }
    res.setHeader('Content-Type', 'application/json');
    if (modo === '500') { res.statusCode = 500; return res.end('{}'); }
    if (modo === 'basura') return res.end('<html>no es json');
    if (modo === 'sinlista') return res.end('{"otra":"cosa"}');
    if (modo === 'enorme') return res.end(JSON.stringify({ datos: { items: 'x'.repeat(6 * 1024 * 1024) } }));
    const responder = () => res.end(JSON.stringify({ datos: { items: pacientes } }));
    return modo === 'lento' ? setTimeout(responder, 5000) : responder();
  });
  return { srv, visto };
}
module.exports = { crear, PACIENTES };
if (require.main === module) {
  const { srv } = crear(); const p = Number(process.argv[2] || 4010);
  srv.listen(p, '127.0.0.1', () => console.log(`Hospital SIMULADO en http://127.0.0.1:${p}/pacientes (token-simulado). Datos ficticios.`));
}
