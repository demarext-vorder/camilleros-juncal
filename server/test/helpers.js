'use strict';
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const WebSocket = require('ws');

async function lanzar(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cj-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const hijo = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { PATH: process.env.PATH, PORT: String(port), DB_FILE: path.join(dir, 'test.db'), BACKUP_DIR: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let salida = '';
  hijo.stdout.on('data', (d) => { salida += d; }); hijo.stderr.on('data', (d) => { salida += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { await fetch(base + '/api/health'); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
    if (hijo.exitCode !== null) throw new Error('El servidor no arrancó: ' + salida);
  }
  const api = async (ruta, { metodo = 'GET', token, cuerpo, cabeceras = {} } = {}) => {
    const r = await fetch(base + '/api' + ruta, { method: metodo, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...cabeceras }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    let j = null; try { j = await r.json(); } catch {}
    return { status: r.status, body: j, headers: r.headers };
  };
  const login = async (usuario, pin) => { const r = await api('/login', { metodo: 'POST', cuerpo: { usuario, pin } }); return r.body && r.body.token; };
  /** Conecta un WebSocket con el flujo seguro (ticket por HTTPS, primer mensaje auth). */
  async function conectarWs(token, { enviarAuth = true, ticket } = {}) {
    if (!ticket && enviarAuth) ticket = (await api('/ws-ticket', { metodo: 'POST', token })).body.ticket;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const msgs = []; let cierre = null;
    ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
    ws.on('close', (code) => { cierre = code; });
    await new Promise((r) => ws.on('open', r));
    if (enviarAuth) ws.send(JSON.stringify({ tipo: 'auth', ticket }));
    return { ws, msgs, get cierre() { return cierre; }, ticket,
      esperar: async (fn, ms = 2000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; } };
  }
  return { base, port, api, login, conectarWs, dir, salida: () => salida, parar: () => { hijo.kill(); } };
}
module.exports = { lanzar };
