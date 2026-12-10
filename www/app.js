'use strict';
/* Camilleros Juncal - app de camilleros. JS puro, sin dependencias. */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const plug = (n) => {
  if (!NATIVE) return null;
  const C = window.Capacitor;
  if (typeof C.registerPlugin === 'function') return C.registerPlugin(n);
  const P = C.Plugins && C.Plugins[n];
  return P || new Proxy({}, { get: () => async () => { throw new Error('Plugin ' + n + ' no disponible'); } });
};
const LS = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }, del: (k) => { try { localStorage.removeItem(k); } catch {} } };

/* ---- Tema: automático (sistema), claro u oscuro ---- */
const TEMAS = { auto: 'Automático', claro: 'Claro', oscuro: 'Oscuro' };
function aplicarTema(t) {
  const el = document.documentElement; if (t === 'claro' || t === 'oscuro') el.dataset.tema = t; else delete el.dataset.tema;
  const dark = t === 'oscuro' || (t !== 'claro' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = dark ? '#0B1B33' : '#17365D';
}
aplicarTema(LS.get('cj_tema') || 'auto');

const S = {
  server: NATIVE ? LS.get('cj_server') || '' : '',
  token: null, user: null, ws: null,
  tab: null, traslados: [], hist: [], equipo: [], stats: null, lugares: [],
  alertados: new Set(), conectado: false, admin: 'usuarios',
  form: { pac: null, destino: '', destinos: [], idaVuelta: false, origenLugar: '', medio: '', accesorios: [], prioridad: 'normal', req: [], nota: '', origen: '' },
  scanErr: '', nota: '', demo: false, embed: false, intro: false, introIdx: 0,
  vistaDiag: false, // Fase 2.2: pantalla de diagnóstico de conexión (ver vistaDiagnostico)
};
/* Sesión: en Android se guarda cifrada (Keystore); en el navegador, solo mientras dure la pestaña. Nunca en localStorage. */
const Sesion = {
  async cargar() {
    LS.del('cj_token'); // limpia el almacenamiento antiguo e inseguro
    try { return NATIVE ? ((await plug('Seguro').get({ clave: 'token' })).valor || null) : sessionStorage.getItem('cj_token'); } catch { return null; }
  },
  async guardar(t) { try { if (NATIVE) await plug('Seguro').set({ clave: 'token', valor: t }); else sessionStorage.setItem('cj_token', t); } catch {} },
  async borrar() { try { if (NATIVE) await plug('Seguro').borrar({ clave: 'token' }); else sessionStorage.removeItem('cj_token'); } catch {} },
};
const REQS = ['Oxígeno', 'Aislamiento', 'Silla de ruedas', 'Camilla', 'Acompañante', 'Monitor'];


/* ---------- Íconos de línea animados (estilo Gastos) ---------- */
const spokes = [0,1,2,3,4,5,6,7].map((k) => { const a = k * Math.PI / 4, c = Math.cos(a), sn = Math.sin(a);
  return `<path d="M${(12 + 6.5 * c).toFixed(2)} ${(12 + 6.5 * sn).toFixed(2)}L${(12 + 9.5 * c).toFixed(2)} ${(12 + 9.5 * sn).toFixed(2)}"/>`; }).join('');
const ICONS = {
  list: '<path d="M6 7h13M6 12h9M6 17h11"/>',
  bed: '<path d="M3 12h16l3-3M7 12v5M15 12v5M3 9h4"/><circle cx="7" cy="19.5" r="1.4"/><circle cx="15" cy="19.5" r="1.4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17.5" cy="9" r="2.4"/><path d="M17 14c2.6 0 4.5 2 4.5 5"/>',
  gear: `<g class="gear"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="6.5"/>${spokes}</g>`,
  camera: '<rect x="3" y="7" width="18" height="12" rx="3.5"/><circle cx="12" cy="13" r="3.2"/><path d="M8 7l1.5-2.5h5L16 7"/>',
  scan: '<path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3M4 12h16"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  hand: '<path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11M11 10V5a1.5 1.5 0 0 1 3 0v6M14 10V6.5a1.5 1.5 0 0 1 3 0V13a7 7 0 0 1-7 7c-2.5 0-4-1.2-5.2-3.2L3 13.5a1.5 1.5 0 0 1 2.6-1.5L8 14.5"/>',
  mega: '<path d="M4 10v4h3.5L15 18V6L7.5 10H4z"/><path d="M18 9.5c1.6 1.2 1.6 3.8 0 5"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  coffee: '<path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10h2a2 2 0 0 1 0 4h-2M8 3v3M12 3v3"/>',
};
const ICON = (n, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${(ICONS[n] || '').replace(/<(path|circle|rect|line)\b/g, '<$1 pathLength="1"')}</svg>`;
const live = () => `<i class="live ${S.conectado ? '' : 'off'}"></i>${S.conectado ? 'conectado' : 'sin conexión…'}`;
const bigIco = (n) => `<div class="bigico float">${ICON(n)}</div>`;
/** Números que cuentan hasta su valor. */
function contar() {
  document.querySelectorAll('.stat b[data-n]').forEach((el) => {
    const to = Number(el.dataset.n), dec = String(el.dataset.n).includes('.') ? 1 : 0, t0 = performance.now(), key = el.dataset.k;
    const from = (S.prevStats && S.prevStats[key]) || 0;
    const tick = (t) => { const k = Math.min(1, (t - t0) / 700), e = 1 - Math.pow(1 - k, 3), v = from + (to - from) * e;
      el.firstChild.nodeValue = dec ? v.toFixed(1) : Math.round(v); if (k < 1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  S.prevStats = Object.fromEntries([...document.querySelectorAll('.stat b[data-n]')].map((e) => [e.dataset.k, Number(e.dataset.n)]));
}

/* ---------- API ---------- */
async function api(path, method = 'GET', body) {
  if (S.demo) {
    try { return await Demo.api(path, method, body, S.token); }
    catch (e) { if (e.code === 401 && path !== '/login') { salir(true); } throw e; }
  }
  let r;
  try {
    r = await fetch(UrlBuilder.urlApi(S.server, path), { method, headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch { S.conectado = false; throw new Error('Sin conexión con el servidor'); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && S.token && path !== '/login') { salir(true); throw new Error('Sesión vencida'); }
  if (!r.ok) throw new Error(j.error || 'Error ' + r.status);
  return j;
}
function toast(msg, ms = 3200) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); }
function modal(html, onMount) {
  const root = $('#modal-root'); root.innerHTML = `<div class="modal-bg"><div class="modal">${html}</div></div>`;
  $('.modal-bg', root).addEventListener('click', (e) => { if (e.target.classList.contains('modal-bg')) cerrarModal(); });
  onMount && onMount(root);
}
const cerrarModal = () => { $('#modal-root').innerHTML = ''; };
document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-cerrar]')) cerrarModal(); }); // sin handlers inline (CSP)
const hace = (iso) => { const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000)); return m < 1 ? 'recién' : m < 60 ? `hace ${m} min` : `hace ${Math.floor(m / 60)} h ${m % 60} min`; };
const hora = (iso) => (iso ? new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }) : '—');
const FASE = { PENDIENTE: 'Pendiente', ASIGNADO: 'Asignado', ACEPTADO: 'Aceptado', EN_CAMINO_ORIGEN: 'Yendo al origen', ORIGEN_VERIFICADO: 'En el origen', PACIENTE_VERIFICADO: 'Paciente verificado', EN_TRASLADO: 'En traslado', DEMORADO: 'Demorado', PAUSADO: 'Pausado', REANUDADO: 'En traslado', EN_DESTINO: 'En destino', ESPERANDO_RECEPCION: 'Esperando recepción', RETORNANDO: 'Retornando', FINALIZADO: 'Finalizado', CANCELADO: 'Cancelado', POSTERGADO: 'Postergado' };
const ESTADO = { EMITIDA: 'Pendiente', ACEPTADA: 'Aceptado', EN_TRASLADO: 'En traslado', COMPLETADA: 'Finalizado', CANCELADA: 'Cancelado', POSTERGADA: 'Postergado' };
const esDespacho = () => S.user && (S.user.rol === 'conmutador' || S.user.rol === 'admin');

/* ---------- Nativo: notificaciones, servicio en segundo plano, escáner ---------- */
const Nat = {
  async init() {
    if (!NATIVE) return;
    try {
      const LN = plug('LocalNotifications');
      await LN.requestPermissions();
      await LN.createChannel({ id: 'traslados', name: 'Traslados nuevos', description: 'Avisos del conmutador', importance: 5, visibility: 0, vibration: true, lights: true });
    } catch (e) { console.warn('notif', e); }
  },
  /** Servicio nativo: mantiene la conexión con el servidor y hace sonar la alarma con el teléfono bloqueado. */
  async servicio(on) {
    if (!NATIVE) return;
    try {
      const A = plug('Alerta');
      if (on && S.token && S.server) await A.iniciar({ url: S.server, token: S.token });
      else await A.detener();
    } catch (e) { console.warn('alerta', e); }
  },
  async notificar(t) {
    if (!NATIVE) return;
    try {
      await plug('LocalNotifications').schedule({ notifications: [{ id: 2000 + (t.id % 1000), channelId: 'traslados',
        title: (t.prioridad === 'urgente' ? '🚨 URGENTE · ' : '🛏 ') + 'Nuevo traslado',
        body: 'Abrí la app para ver los datos', smallIcon: 'ic_stat_camilleros' }] }); // sin datos del paciente en la pantalla bloqueada
    } catch (e) { console.warn('notify', e); }
  },
};
/** Lee un código de barras o QR. En el celular abre el escáner; en PC pide el código a mano (modo prueba). */
async function escanear(titulo, demoCode) {
  if (S.demo && demoCode) return escaneoSimulado(titulo, demoCode);
  if (NATIVE) {
    const BS = plug('BarcodeScanner');
    try {
      const { available } = await BS.isGoogleBarcodeScannerModuleAvailable();
      if (!available) { await BS.installGoogleBarcodeScannerModule(); toast('Instalando módulo de escaneo de Google… reintentá en unos segundos', 6000); return null; }
      try { const v = await escanearConLinterna(titulo, BS); return v; } catch (e) { /* sin permiso o sin soporte: respaldo al escáner de Google */ if (e && e.message === 'CANCELADO') return null; }
      const { barcodes } = await BS.scan({ formats: [] });
      return barcodes && barcodes[0] ? barcodes[0].rawValue : null;
    } catch (e) { if (!/cancel/i.test(String(e && e.message))) toast('No se pudo abrir la cámara: ' + (e.message || e)); return null; }
  }
  return codigoManual(titulo + ' (modo prueba)');
}
/** Escáner propio sobre la cámara, con linterna. Si algo falla, escanear() usa el escáner de Google como respaldo. */
async function escanearConLinterna(titulo, BS) {
  const perm = await BS.requestPermissions(); if (!perm || perm.camera !== 'granted') throw new Error('SIN_PERMISO');
  return new Promise(async (res, rej) => {
    let fin = false; const hs = [];
    const ui = document.createElement('div');
    ui.innerHTML = `<div class="scanhead"><b>${esc(titulo)}</b><small>Apuntá al código dentro del recuadro</small></div>
      <div class="scanov" style="background:transparent;pointer-events:none"><div class="scanbox"><i></i><i></i><i></i><i></i><div class="line"></div></div></div>
      <div class="scanbar"><button class="btn" id="sc-luz">🔦 Linterna</button><button class="btn" id="sc-no">Cancelar</button></div>`;
    const cerrar = async (v, err) => {
      if (fin) return; fin = true;
      for (const h of hs) { try { await h.remove(); } catch (e) { /* ya liberado */ } }
      try { await BS.stopScan(); } catch (e) { /* ya detenido */ }
      document.body.classList.remove('barcode-scanner-active'); ui.remove(); err ? rej(err) : res(v);
    };
    try {
      const alLeer = (e) => { const b = (e.barcodes || [e.barcode])[0]; if (b && b.rawValue) { navigator.vibrate && navigator.vibrate(120); cerrar(b.rawValue); } };
      for (const ev of ['barcodesScanned', 'barcodeScanned']) { try { hs.push(await BS.addListener(ev, alLeer)); } catch (e) { /* evento no disponible en esta versión */ } }
      document.body.classList.add('barcode-scanner-active'); document.body.appendChild(ui);
      $('#sc-no').onclick = () => cerrar(null, new Error('CANCELADO'));
      $('#sc-luz').onclick = async () => { try { await BS.toggleTorch(); } catch (e) { toast('Este teléfono no permite usar la linterna'); } };
      await BS.startScan({ formats: [] });
    } catch (e) { cerrar(null, e); }
  });
}
function escaneoSimulado(titulo, code) {
  return new Promise((res) => {
    const d = document.createElement('div'); d.className = 'scanov';
    d.innerHTML = `<div class="scanbox"><i></i><i></i><i></i><i></i><div class="line"></div></div><b>${esc(titulo)}</b><small>Modo demo · escaneo simulado</small>`;
    document.body.appendChild(d); beep();
    setTimeout(() => { navigator.vibrate && navigator.vibrate(120); d.remove(); res(code); }, embedDelay(1500));
  });
}
const embedDelay = (ms) => ms;
function codigoManual(titulo) {
  return new Promise((res) => modal(`<h3>${esc(titulo)}</h3><p class="hint">Escribí el código impreso en la pulsera. El ingreso manual queda registrado y se informa al conmutador.</p>
    <input id="cm" autocomplete="off" autofocus placeholder="Código"><div style="height:12px"></div>
    <button class="btn" id="cmok">Confirmar</button><button class="link" id="cmno" style="width:100%">Cancelar</button>`, () => {
    const done = (v) => { cerrarModal(); res(v); };
    $('#cmok').onclick = () => done($('#cm').value.trim() || null); $('#cmno').onclick = () => done(null);
    $('#cm').onkeydown = (e) => e.key === 'Enter' && done($('#cm').value.trim() || null);
  }));
}
function beep() {
  try { const a = beep.a || (beep.a = new (window.AudioContext || window.webkitAudioContext)()); const o = a.createOscillator(), g = a.createGain();
    o.type = 'square'; o.frequency.value = 880; g.gain.value = 0.15; o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + 0.25); } catch {}
}

/* ---------- Sesión / conexión ---------- */
function salir(silencioso) {
  const tk = (LS.get('cj_push') || '').split('|')[0];
  if (S.token && !silencioso) api('/logout', 'POST', tk ? { token_push: tk } : undefined).catch(() => {});
  LS.del('cj_push'); LS.del('cj_cola'); clearTimeout(wsTimer);
  if (!S.demo) Nat.servicio(false);
  S.demo = false; Demo.onMessage(null);
  if (S.ws) { S.ws.onclose = null; S.ws.close(); S.ws = null; }
  S.token = null; S.user = null; Sesion.borrar(); S.tab = null; render();
}

/* ---- Fase 8: cola sin conexión y notificaciones push ----
   Solo se encolan MENSAJES. Nunca verificaciones, aceptaciones ni cierres: esas acciones exigen confirmación inmediata del servidor. */
const COLA_MAX = 20, COLA_VIDA_MS = 10 * 60 * 1000;
const leerCola = () => { try { return JSON.parse(LS.get('cj_cola') || '[]'); } catch { return []; } };
const guardarCola = (c) => LS.set('cj_cola', JSON.stringify(c.slice(-COLA_MAX)));
function encolarMensaje(cuerpo) { const c = leerCola(); c.push({ cuerpo, t: Date.now() }); guardarCola(c); }
async function vaciarCola() {
  const c = leerCola().filter((x) => Date.now() - x.t < COLA_VIDA_MS); if (!c.length) return guardarCola([]);
  const quedan = []; let enviados = 0;
  for (const x of c) { try { await api('/mensajes', 'POST', x.cuerpo); enviados++; } catch (e) { if (!/conexión/i.test(e.message)) continue; quedan.push(x); } }
  guardarCola(quedan); if (enviados) toast(`${enviados} mensaje(s) pendiente(s) enviado(s) ✔`);
}
async function registrarPush() {
  if (!NATIVE || S.demo || !S.token) return;
  try { const { token } = await plug('Alerta').tokenPush(); if (token && LS.get('cj_push') !== token + '|' + S.user.id) { await api('/dispositivos', 'POST', { token }); LS.set('cj_push', token + '|' + S.user.id); } } catch (e) { /* Firebase no configurado en este APK */ }
}
async function conectarWS() {
  if (S.demo) { S.conectado = true; Demo.onMessage(onMensaje); return; }
  if (S.ws) { S.ws.onclose = null; try { S.ws.close(); } catch {} S.ws = null; }
  if (!S.token) return;
  let ticket;
  try { ticket = (await api('/ws-ticket', 'POST')).ticket; } catch { if (S.token) reintentarWS(); return; }
  if (!S.token) return;
  const wsUrl = S.server ? UrlBuilder.urlWs(S.server) : `${location.origin.replace(/^http/, 'ws')}/ws`;
  const ws = new WebSocket(wsUrl); S.ws = ws;
  ws.onopen = () => ws.send(JSON.stringify({ tipo: 'auth', ticket }));
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.tipo === 'listo') { S.conectado = true; wsEspera = 1000; cargar(); pintarEstado(); vaciarCola(); registrarPush(); } else onMensaje(m); };
  ws.onclose = (e) => { S.conectado = false; pintarEstado(); if (S.token && e.code !== 4001) reintentarWS(); else if (S.token) api('/me').catch(() => {}); };
}
/* Reconexión con espera creciente (1 s → 30 s, con variación) y reintento inmediato al volver la red o la app. */
let wsEspera = 1000, wsTimer = null;
function reintentarWS() {
  clearTimeout(wsTimer); const t = wsEspera * (0.8 + Math.random() * 0.4); wsEspera = Math.min(wsEspera * 2, 30000);
  wsTimer = setTimeout(conectarWS, t);
}
const reconectarYa = () => { if (S.token && !S.demo && (!S.ws || S.ws.readyState > 1)) { wsEspera = 1000; clearTimeout(wsTimer); conectarWS(); } };
window.addEventListener('online', reconectarYa); document.addEventListener('visibilitychange', () => { if (!document.hidden) reconectarYa(); });
const pintarEstado = () => { const el = $('#conn'); if (el) el.innerHTML = live(); };

function onMensaje(m) {
  if (m.tipo === 'mensaje' && m.mensaje) { navigator.vibrate && navigator.vibrate([200, 100, 200]); beep(); toast(`💬 ${m.mensaje.de}: ${m.mensaje.texto}`, 7000); return; }
  if (m.tipo === 'nueva' && S.user.rol === 'camillero' && m.traslado && !S.alertados.has(m.traslado.id + m.traslado.emitido_en + (m.devuelta ? 'd' : ''))) {
    S.alertados.add(m.traslado.id + m.traslado.emitido_en + (m.devuelta ? 'd' : ''));
    if (!miActivo()) alertaNueva(m.traslado);
  }
  if (m.tipo === 'actualizada' && S.user.rol === 'camillero' && m.traslado && m.traslado.camillero_id !== S.user.id && !m.cancelada) {
    const a = $('.alert-bg'); if (a && a.dataset.id == m.traslado.id && !(m.traslado.estado === 'EMITIDA')) { a.remove(); stopAlarm(); toast(m.traslado.estado === 'POSTERGADA' ? 'El conmutador postergó el traslado' : m.traslado.estado === 'CANCELADA' ? 'El conmutador canceló el traslado' : `${m.traslado.camillero || 'Otro camillero'} tomó el traslado`); }
  }
  if (m.tipo === 'actualizada' && m.cancelada && S.user.rol === 'camillero' && m.traslado.camillero_id === S.user.id) toast('⚠ El conmutador canceló tu traslado', 6000);
  if (m.cancelacion_solicitada && S.user.rol === 'camillero') { navigator.vibrate && navigator.vibrate([300, 100, 300]); toast('⚠ El conmutador pidió cancelar el traslado. Confirmá la entrega del paciente.', 8000); }
  cargar();
}

async function cargar() {
  if (!S.token || !S.user) return;
  try {
    S.traslados = await api('/traslados');
    if (S.user.rol === 'camillero') S.hist = await api('/traslados?historial=1');
    else { S.equipo = await api('/equipo'); S.stats = await api('/estadisticas'); }
    if (!S.lugares.length) S.lugares = await api('/lugares');
    if (!S.catalogos) { try { S.catalogos = await api('/catalogos'); } catch (e) { /* servidor sin catálogos */ } }
    S.conectado = true;
  } catch (e) { if (S.token) S.conectado = false; }
  render(true);
}
const miActivo = () => S.traslados.find((t) => t.camillero_id === S.user.id && ['ACEPTADA', 'EN_TRASLADO'].includes(t.estado));

/* ---------- Alarma de traslado nuevo ---------- */
let alarmTimer;
function stopAlarm() { clearInterval(alarmTimer); alarmTimer = null; }
function alertaNueva(t) {
  stopAlarm(); document.querySelectorAll('.alert-bg').forEach((n) => n.remove());
  const d = document.createElement('div'); d.className = 'alert-bg ' + (t.prioridad === 'urgente' ? '' : 'norm'); d.dataset.id = t.id;
  d.innerHTML = `<div class="bell">${ICON('bell')}</div><small style="letter-spacing:1px;font-weight:700">${t.prioridad === 'urgente' ? 'TRASLADO URGENTE' : 'NUEVO TRASLADO'}</small>
    <div class="pn">${esc(t.paciente)}</div><div>${esc(t.origen || '')}</div>
    <div class="box"><small>DESTINO</small><div style="font-size:24px;font-weight:800">${esc(t.destino)}</div>${t.requisitos ? `<div style="margin-top:6px">${esc(t.requisitos)}</div>` : ''}${t.nota_emision ? `<div style="margin-top:6px">📝 ${esc(t.nota_emision)}</div>` : ''}</div>
    <button class="btn big" id="al-ok">${ICON('hand')} ME HAGO CARGO</button><button class="btn" id="al-no">Ver después</button>`;
  document.body.appendChild(d);
  const ring = () => { beep(); navigator.vibrate && navigator.vibrate([400, 200, 400]); };
  ring(); alarmTimer = setInterval(ring, 1800);
  $('#al-no', d).onclick = () => { stopAlarm(); d.remove(); S.tab = 'pend'; render(); };
  $('#al-ok', d).onclick = async () => { stopAlarm(); d.remove(); await accion(`/traslados/${t.id}/aceptar`, null, () => { S.tab = 'mio'; }); };
}
async function accion(path, body, ok) {
  try { await api(path, 'POST', body || {}); ok && ok(); await cargar(); }
  catch (e) { toast(e.message, 5000); cargar(); }
}

/* ---------- Render ---------- */
function render(soft) {
  const app = $('#app');
  const ae = document.activeElement;
  if (soft && ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && app.contains(ae)) return; // no pisar lo que se está escribiendo
  if (S.vistaDiag) return vistaDiagnostico(app);
  if (S.intro) return vistaIntro(app);
  if (S.perm && NATIVE && !S.demo) return vistaPermisos(app);
  if (!S.demo && NATIVE && !S.server) return vistaServidor(app);
  if (!S.token || !S.user) return vistaLogin(app);
  const rol = S.user.rol;
  if (rol === 'camillero') vistaCamillero(app); else vistaDespacho(app);
  contar();
}
const AV = (c = 'av-s') => `<img class="${c}" src="avatar.svg" alt="">`;
function header(sub) {
  return `<div class="hdr">${S.user && S.user.rol === 'camillero' ? AV('av-h') : '<img src="logo.svg" alt="">'}<div class="t"><b>Camilleros Juncal</b><span class="who">${esc(sub)} <span id="conn" style="display:inline">${live()}</span></span></div>
  <button class="iconbtn" id="menu" aria-label="Menú">⋮</button></div>`;
}
function bindMenu() {
  const salirDemo = () => { S.token = null; S.user = null; S.demo = false; Demo.onMessage(null); S.tab = null; render(); };
  const m = $('#menu'); if (!m) return;
  m.onclick = () => modal(`<h3>${esc(S.user.nombre)}</h3><p class="hint">Rol: ${esc(S.user.rol)} · usuario ${esc(S.user.usuario)}</p>
    <button class="btn ghost" id="m-pin">🔒 Cambiar mi PIN</button><div style="height:8px"></div>
    <label style="margin-top:0">Apariencia</label><div class="chips" id="m-tema">${Object.entries(TEMAS).map(([k, v]) => `<button class="chip ${(LS.get('cj_tema') || 'auto') === k ? 'on' : ''}" data-tema="${k}">${v}</button>`).join('')}</div><div style="height:8px"></div>
    ${NATIVE ? '<button class="btn ghost" id="m-test">🔔 Probar alarma con el teléfono bloqueado</button><div style="height:8px"></div>' : ''}
    ${NATIVE && !S.demo ? '<button class="btn ghost" id="m-srv">🌐 Servidor</button><div style="height:8px"></div>' : ''}
    <button class="btn red" id="m-out">${S.demo ? 'Salir de la demo' : 'Cerrar sesión'}</button>`, () => {
    $('#m-out').onclick = () => { cerrarModal(); S.demo ? salirDemo() : salir(); };
    $('#m-pin').onclick = cambiarPin;
    document.querySelectorAll('#m-tema [data-tema]').forEach((b) => (b.onclick = () => { LS.set('cj_tema', b.dataset.tema); aplicarTema(b.dataset.tema); document.querySelectorAll('#m-tema .chip').forEach((x) => x.classList.toggle('on', x === b)); }));
    const tb = $('#m-test'); if (tb) tb.onclick = async () => { try { await plug('Alerta').probar({ segundos: 10 }); cerrarModal(); toast('Bloqueá el teléfono ahora: sonará en 10 segundos', 6000); } catch (e) { toast('No se pudo programar la prueba: ' + (e.message || e), 6000); } };
    const s = $('#m-srv'); if (s) s.onclick = () => { cerrarModal(); salir(); S.server = ''; LS.del('cj_server'); render(); };
  });
}
function cambiarPin() {
  modal(`<h3>Cambiar PIN</h3><label>PIN actual</label><input id="p1" type="password" inputmode="numeric"><label>PIN nuevo (4 a 8 números)</label><input id="p2" type="password" inputmode="numeric"><div style="height:14px"></div><button class="btn" id="pok">Guardar</button>`, () => {
    $('#pok').onclick = async () => { try { await api('/pin', 'POST', { actual: $('#p1').value, nuevo: $('#p2').value }); cerrarModal(); toast('PIN actualizado ✔'); } catch (e) { toast(e.message); } };
  });
}

/* ----- Servidor (solo APK) — Fase 2.2: tres modalidades claramente diferenciadas ----- */
function vistaServidor(app) {
  const modo = Conexion.modoActual();
  const inst = Conexion.institucional();
  app.innerHTML = `<div class="login"><div class="logo"><img src="logo.svg" alt=""><h1>Camilleros Juncal</h1><p>Primera configuración</p></div>
    <div class="chips" style="justify-content:center;margin-bottom:10px">
      <button class="chip ${modo === Conexion.MODOS.PROPIO ? 'on' : ''}" data-modo="${Conexion.MODOS.PROPIO}">🏥 Servidor propio</button>
      <button class="chip ${modo === Conexion.MODOS.INSTITUCIONAL ? 'on' : ''}" data-modo="${Conexion.MODOS.INSTITUCIONAL}">🏛 Institucional (en prueba)</button>
    </div>
    <div id="modo-caja"></div>
    <div class="row" style="justify-content:center;flex-wrap:wrap;margin-top:6px"><button class="link" id="s-demo">🎬 Probar demo sin servidor</button><button class="link" id="s-how">ℹ️ ¿Cómo funciona?</button><button class="link" id="s-diag">🩺 Diagnóstico de conexión</button></div></div>`;
  $('#s-demo').onclick = elegirDemo; $('#s-how').onclick = () => { S.intro = true; S.introIdx = 0; render(); };
  $('#s-diag').onclick = () => { S.vistaDiag = true; render(); };
  document.querySelectorAll('[data-modo]').forEach((b) => (b.onclick = () => { Conexion.setModo(b.dataset.modo); render(); }));

  const caja = $('#modo-caja');
  if (modo === Conexion.MODOS.INSTITUCIONAL) {
    caja.innerHTML = `<div class="card" style="margin-bottom:10px"><b>⚠ Modo institucional — todavía en prueba</b>
      <p class="hint">Esta modalidad es para comprobar la conexión con el sistema del sanatorio mientras se define el contrato oficial con Sistemas. <b>No se puede usar para trabajar con pacientes reales</b> hasta que ese contrato esté confirmado y autorizado.</p></div>
      <label>Dirección del servidor institucional</label><input id="inst-url" inputmode="url" placeholder="https://servidor-institucional.sanatorio.com.ar" value="${esc(inst.url)}">
      <label>Puerto (opcional, si no va incluido en la dirección)</label><input id="inst-puerto" inputmode="numeric" value="${esc(inst.puerto)}">
      <label>Perfil de integración</label><input id="inst-perfil" placeholder="ej. pruebas, homologación" value="${esc(inst.perfil)}">
      <label>Método de autenticación autorizado (lo define Sistemas)</label><input id="inst-auth" placeholder="aún no definido" value="${esc(inst.auth)}">
      <p class="hint">Última comprobación: ${inst.ultimaComprobacion ? hace(inst.ultimaComprobacion) : 'nunca'} ${inst.compatibilidad ? `· Compatibilidad: ${inst.compatibilidad === 'si' ? '✔ sí' : '✘ no'}` : ''}</p>
      <div id="e"></div><div class="row"><button class="btn ghost" id="inst-probar">Comprobar conexión</button></div>`;
    $('#inst-probar').onclick = async () => {
      const url = $('#inst-url').value.trim(), puerto = $('#inst-puerto').value.trim();
      const direccion = puerto && !/:\d+/.test(url) ? url.replace(/\/+$/, '') + ':' + puerto : url;
      Conexion.guardarInstitucional({ url, puerto, perfil: $('#inst-perfil').value.trim(), auth: $('#inst-auth').value.trim() });
      $('#e').innerHTML = '<p class="hint">Comprobando…</p>';
      const r = await Conexion.diagnosticar(direccion);
      Conexion.registrarResultadoInstitucional(r);
      $('#e').innerHTML = `<div class="${r.ok ? 'hint' : 'err'}">${r.ok ? '✔' : '⚠'} ${esc(r.titulo)}${r.solucion ? ' — ' + esc(r.solucion) : ''}</div>
        <button class="link" id="ver-diag" style="width:100%">Ver diagnóstico completo</button>`;
      $('#ver-diag').onclick = () => { S.vistaDiag = true; render(); };
    };
  } else {
    caja.innerHTML = `<label>Dirección del servidor de traslados</label><input id="srv" inputmode="url" placeholder="https://traslados.sanatorio.com" value="${esc(S.server)}">
      <p class="hint">La da el área de sistemas. Ejemplo: https://traslados.sanatorio.com</p><div style="height:10px"></div>
      <div id="e"></div><button class="btn" id="go">Guardar y continuar</button>`;
    $('#go').onclick = async () => {
      const v = UrlBuilder.validar($('#srv').value, { permitirHttp: window.CJ_HTTP });
      if (!v.valido) return ($('#e').innerHTML = `<div class="err">${esc(v.mensaje)}</div>`);
      $('#e').innerHTML = '<p class="hint">Conectando…</p>';
      const r = await Conexion.diagnosticar(v.base);
      if (r.ok) { S.server = v.base; LS.set('cj_server', v.base); render(); return; }
      $('#e').innerHTML = `<div class="err">⚠ ${esc(r.titulo)}${r.solucion ? ' — ' + esc(r.solucion) : ''}</div>
        <button class="link" id="ver-diag" style="width:100%">Ver diagnóstico completo</button>`;
      $('#ver-diag').onclick = () => { S.server = ''; LS.del('cj_server'); Conexion.guardarInstitucional({}); S.vistaDiag = true; S._diagPendiente = v.base; render(); };
    };
  }
}

/* ----- Diagnóstico de conexión (Fase 2.2) ----- */
let _ultimoDiagnostico = null;
function vistaDiagnostico(app) {
  const modo = Conexion.modoActual();
  const inst = Conexion.institucional();
  const direccion = S._diagPendiente || (modo === Conexion.MODOS.INSTITUCIONAL ? inst.url : S.server) || '';
  app.innerHTML = `<div class="login"><div class="logo"><h1>Diagnóstico de conexión</h1></div>
    <label>Dirección a comprobar</label><input id="diag-url" inputmode="url" value="${esc(direccion)}">
    <p class="hint">Modalidad: ${modo === Conexion.MODOS.INSTITUCIONAL ? 'Servidor institucional (en prueba)' : 'Servidor propio'}</p>
    <div id="res">${_ultimoDiagnostico ? pintarDiagnostico(_ultimoDiagnostico, direccion) : '<p class="hint">Todavía no se comprobó esta dirección.</p>'}</div>
    <div class="row" style="flex-wrap:wrap"><button class="btn" id="d-check">Comprobar conexión</button><button class="btn ghost" id="d-retry">Reintentar</button></div>
    <div class="row" style="flex-wrap:wrap;margin-top:8px"><button class="link" id="d-cambiar">Cambiar servidor</button><button class="link" id="d-copiar">Copiar diagnóstico</button><button class="link" id="d-volver">Volver</button></div></div>`;
  const comprobar = async () => {
    const u = $('#diag-url').value.trim(); $('#res').innerHTML = '<p class="hint">Comprobando…</p>';
    _ultimoDiagnostico = await Conexion.diagnosticar(u);
    if (modo === Conexion.MODOS.INSTITUCIONAL) Conexion.registrarResultadoInstitucional(_ultimoDiagnostico);
    $('#res').innerHTML = pintarDiagnostico(_ultimoDiagnostico, u);
  };
  $('#d-check').onclick = comprobar; $('#d-retry').onclick = comprobar;
  $('#d-cambiar').onclick = () => { S.vistaDiag = false; S._diagPendiente = null; render(); };
  $('#d-volver').onclick = () => { S.vistaDiag = false; S._diagPendiente = null; render(); };
  $('#d-copiar').onclick = async () => {
    if (!_ultimoDiagnostico) return toast('Primero comprobá la conexión');
    const texto = Conexion.textoDiagnostico(_ultimoDiagnostico, { modo, direccion: $('#diag-url').value.trim() });
    try { await navigator.clipboard.writeText(texto); toast('Diagnóstico copiado ✔'); } catch { toast('No se pudo copiar'); }
  };
}
function pintarDiagnostico(r, direccion) {
  const estado = (v) => v == null ? '<span class="chip">indeterminado</span>' : v ? '<span class="chip">✔ sí</span>' : '<span class="chip warn">✘ no</span>';
  return `<div class="card">
    <div class="meta">Dirección: <b>${esc(direccion || '—')}</b></div>
    <div class="meta">Conectividad: ${estado(r.conectividad)} · Compatibilidad: ${estado(r.compatible)}</div>
    ${r.codigoHttp ? `<div class="meta">Código HTTP: <b>${r.codigoHttp}</b></div>` : ''}
    <div class="meta">Tiempo de respuesta: ${r.tiempoMs} ms</div>
    <div class="pname" style="font-size:16px;margin-top:6px">${esc(r.titulo)}</div>
    ${r.solucion ? `<p class="hint">${esc(r.solucion)}</p>` : ''}</div>`;
}

/* ----- Login ----- */
function vistaLogin(app) {
  app.innerHTML = `<div class="login"><div class="logo"><img src="logo.svg" alt=""><h1>Camilleros Juncal</h1><p>Traslados de pacientes · Sanatorio Juncal</p></div>
    <label>Usuario</label><input id="u" autocapitalize="none" autocomplete="username" value="${esc(LS.get('cj_user') || '')}">
    <label>PIN</label><input id="p" type="password" inputmode="numeric" autocomplete="current-password">
    <div id="e"></div><div style="height:6px"></div><button class="btn big" id="go">Ingresar</button>
    <div class="row" style="justify-content:center;flex-wrap:wrap"><button class="link" id="l-demo">🎬 Probar demo</button><button class="link" id="l-how">ℹ️ ¿Cómo funciona?</button></div>
    ${NATIVE ? '<button class="link" id="srv" style="width:100%">Cambiar servidor</button>' : ''}</div>`;
  $('#l-demo').onclick = elegirDemo; $('#l-how').onclick = () => { S.intro = true; S.introIdx = 0; render(); };
  const go = async () => {
    try {
      const r = await api('/login', 'POST', { usuario: $('#u').value, pin: $('#p').value });
      S.token = r.token; S.user = r.usuario; await Sesion.guardar(r.token); LS.set('cj_user', r.usuario.usuario); S.demo = false;
      S.tab = null; await iniciarSesion();
    } catch (e) { $('#e').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  };
  $('#go').onclick = go; $('#p').onkeydown = (e) => e.key === 'Enter' && go();
  const s = $('#srv'); if (s) s.onclick = () => { S.server = ''; LS.del('cj_server'); render(); };
}
async function iniciarSesion() {
  if (!S.demo) await Nat.init();
  conectarWS(); await cargar();
  if (!S.demo && S.user.rol === 'camillero' && S.user.en_turno) Nat.servicio(true);
  setTimeout(() => Upd.check(), 2500);
}
async function iniciarDemo(rol, opts = {}) {
  S.demo = true; S.intro = false; S.tab = null; S.finalizado = null; S.nota = ''; S.scanErr = '';
  S.alertados = new Set(); S.form = { pac: null, destino: '', prioridad: 'normal', req: [], nota: '', origen: '' };
  if (!opts.keep) Demo.reset(); else Demo.load();
  const r = await Demo.api('/login', 'POST', { usuario: rol === 'camillero' ? 'elias' : 'conmutador' });
  S.token = r.token; S.user = r.usuario;
  S.lugares = []; await iniciarSesion();
  if (!opts.nobots) Demo.bots(rol);
}
function elegirDemo() {
  modal(`<h3>🎬 Probar la demo</h3><p class="hint">Funciona sin servidor, con datos de ejemplo. ¿Cómo querés verla?</p>
    <button class="btn big" id="d-cam">${AV()} Soy camillero</button><div style="height:10px"></div>
    <button class="btn big navy" id="d-con">☎️ Soy conmutador</button>
    <p class="hint" style="margin-top:12px">Tip: abrí la demo en dos pestañas, una como conmutador y otra como camillero, y vas a ver cómo se comunican.</p>
    <button class="link" style="width:100%" data-cerrar>Cancelar</button>`, () => {
    $('#d-cam').onclick = () => { cerrarModal(); iniciarDemo('camillero'); };
    $('#d-con').onclick = () => { cerrarModal(); iniciarDemo('conmutador'); };
  });
}

/* ----- Introducción ----- */
const SLIDES = [
  { ico: null, t: 'Traslados de pacientes, sin llamadas ni papeles', d: 'Camilleros Juncal conecta al conmutador con los camilleros en tiempo real y deja registro de cada traslado.' },
  { ico: '☎️ → 📣 → {AV}', t: 'El conmutador emite, los camilleros reciben', d: 'La orden llega al instante a todos los camilleros en turno, con sonido y vibración. El primero que toca “Me hago cargo” se queda el traslado.' },
  { ico: '{AV} → 🧾 → ✅', t: 'Primero, verificá al paciente', d: 'Escaneá la pulsera (código de barras o QR). Si no es el paciente de la orden, la app te frena antes de que lo retires.' },
  { ico: '{AV} → 📍 → 📝', t: 'Entregá y dejá tu aviso', d: 'Escaneá el QR del lugar de destino, sumá una nota sobre el paciente y finalizá. Queda todo registrado con horarios.' },
];

/* ---------- Permisos (primer inicio) ---------- */
const PERMS = [
  { k: 'notif', ico: 'bell', t: 'Notificaciones', why: 'Para avisarte al instante cuando el conmutador emite un traslado, incluso con el teléfono bloqueado.' },
  { k: 'cam', ico: 'camera', t: 'Cámara', why: 'Para escanear la pulsera del paciente y el QR del destino.' },
  { k: 'bat', ico: 'gear', t: 'Batería sin restricciones', why: 'Evita que Android “duerma” la app y se pierdan avisos. Es clave para recibir traslados con la pantalla apagada.' },
  { k: 'pant', ico: 'mega', t: 'Avisos a pantalla completa', why: 'Permite que el traslado nuevo encienda la pantalla y suene como alarma aunque el teléfono esté bloqueado.' },
  { k: 'inst', ico: 'folder', t: 'Instalar actualizaciones', why: 'Permite actualizar la app desde adentro cuando haya una versión nueva, sin buscar links.' },
];
async function estadoPerm() {
  const r = { notif: false, cam: false, bat: false, pant: false, inst: false };
  try { r.notif = (await plug('LocalNotifications').checkPermissions()).display === 'granted'; } catch {}
  try { r.cam = (await plug('BarcodeScanner').checkPermissions()).camera === 'granted'; } catch {}
  try { const e = await plug('ApkUpdater').estadoPermisos(); r.bat = e.bateria; r.inst = e.instalar; r.pant = e.pantalla; } catch {}
  return r;
}
async function pedirPerm(k) {
  try {
    if (k === 'bat') await plug('ApkUpdater').pedirBateria();
    else if (k === 'pant') await plug('ApkUpdater').pedirPantalla();
    else if (k === 'inst') await plug('ApkUpdater').pedirInstalar();
    else {
      if (k === 'notif') await plug('LocalNotifications').requestPermissions();
      else await plug('BarcodeScanner').requestPermissions();
      const est = await estadoPerm();
      if (!est[k]) { await plug('ApkUpdater').abrirAjustes(); toast('Activalo en Ajustes → Permisos de la app', 5000); }
    }
  } catch (e) {
    try { await plug('ApkUpdater').abrirAjustes(); toast('Activalo desde los ajustes de la app', 5000); }
    catch (e2) { toast('No se pudo abrir el permiso: ' + ((e2 && e2.message) || (e && e.message) || 'error'), 6000); }
  }
}
async function vistaPermisos(app) {
  const est = S.permEst || (S.permEst = await estadoPerm());
  const todos = Object.values(est).every(Boolean);
  app.innerHTML = `<div class="intro perm"><div class="perm-h"><img src="logo.svg" alt=""><h1>Permisos de la app</h1><p>Para que no pierdas ningún aviso, activá estos permisos. Podés cambiarlos después desde los ajustes del teléfono.</p></div>
    <div class="perm-l">${PERMS.map((p) => `<div class="card perm-i ${est[p.k] ? 'ok' : ''}"><div class="upd-ico">${ICON(p.ico)}</div><div class="perm-t"><b>${p.t}</b><small>${p.why}</small></div>
      ${est[p.k] ? `<span class="perm-ok">${ICON('check')}</span>` : `<button class="btn" data-perm="${p.k}">Permitir</button>`}</div>`).join('')}
      <div class="hint" style="text-align:center">Tip: mantené el volumen de notificaciones alto y excluí la app del modo “No molestar”.</div></div>
    <div class="perm-f"><button class="btn big" id="perm-go">${todos ? 'Continuar' : 'Continuar de todos modos'}</button></div></div>`;
  app.querySelectorAll('[data-perm]').forEach((b) => (b.onclick = async () => { await pedirPerm(b.dataset.perm); S.permEst = null; render(); }));
  $('#perm-go').onclick = () => { LS.set('cj_perm', '1'); S.perm = false; S.permEst = null; render(); setTimeout(() => Upd.check(), 800); };
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.perm) { S.permEst = null; render(); } });

function vistaIntro(app) {
  const i = S.introIdx, sl = SLIDES[i], ult = i === SLIDES.length - 1;
  app.innerHTML = `<div class="intro"><button class="link intro-skip" id="i-skip">${ult ? '' : 'Saltar'}</button>
    <div class="intro-body" key="${i}"><div class="ill">${sl.ico ? `<span>${sl.ico.replace(/\{AV\}/g, '<img class="ill-av" src="avatar.svg" alt="">')}</span>` : '<img src="logo.svg" alt="">'}</div><h1>${esc(sl.t)}</h1><p>${esc(sl.d)}</p></div>
    <div class="dots">${SLIDES.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>
    <div class="intro-btns">${ult ? '<button class="btn big" id="i-demo">🎬 Probar la demo</button><button class="btn ghost" id="i-go">Ingresar con mi usuario</button>' : '<button class="btn big" id="i-next">Siguiente</button>'}</div></div>`;
  const fin = () => { LS.set('cj_intro', '1'); S.intro = false; S.introIdx = 0; };
  const sk = $('#i-skip'); if (sk) sk.onclick = () => { fin(); render(); };
  const nx = $('#i-next'); if (nx) nx.onclick = () => { S.introIdx++; render(); };
  const dm = $('#i-demo'); if (dm) dm.onclick = () => { fin(); render(); elegirDemo(); };
  const go = $('#i-go'); if (go) go.onclick = () => { fin(); render(); };
}


/* ----- Camillero ----- */
function cardTraslado(t, opts = {}) {
  const rq = (t.requisitos || '').split(',').map((x) => x.trim()).filter(Boolean);
  const tiene = (w) => rq.some((x) => x.toLowerCase().includes(w));
  const flags = [(t.oxigeno && !tiene('oxígeno')) ? '<span class="chip warn">O₂ Oxígeno</span>' : '', (t.aislamiento && !tiene('aislamiento')) ? '<span class="chip warn">⚠ Aislamiento</span>' : '',
    (!tiene('silla') && !tiene('camilla')) ? `<span class="chip">${t.movilidad === 'silla' ? '♿ Silla de ruedas' : '🛏 Camilla'}</span>` : '',
    ...rq.map((x) => `<span class="chip ${/ox[ií]geno|aislamiento/i.test(x) ? 'warn' : ''}">${esc(x)}</span>`),
    ...(t.accesorios || []).map((a) => `<span class="chip">${esc(a.nombre)}</span>`)].join('');
  const destinoTxt = (t.destinos_total || 1) > 1 ? `${esc(t.destino)} <small>(${t.destino_num || 1}/${t.destinos_total})</small>${t.ida_y_vuelta ? ' · ida y vuelta' : ''}` : esc(t.destino);
  const medioTxt = t.medio_transporte ? `<div class="meta">🚐 ${esc(t.medio_transporte)}</div>` : '';
  return `<div class="card ${t.prioridad === 'urgente' && t.estado === 'EMITIDA' ? 'urg' : ''}">
    ${opts.compact ? '' : `<div class="row"><span class="pill ${t.prioridad === 'urgente' ? 'urg' : 'norm'}">${t.prioridad === 'urgente' ? '🚨 URGENTE' : 'NORMAL'}</span>
    <span class="pill e-${t.estado}">${t.fase ? FASE[t.fase] : ESTADO[t.estado]}</span><span class="sp"></span><span class="meta">${hace(t.emitido_en)}</span></div>`}
    <div class="pname">${esc(t.paciente)}</div><div class="meta">DNI ${esc(t.dni)} · Cama ${esc(t.cama || '—')}</div>
    ${opts.compact ? '' : `<div class="route"><div class="rl"><i></i><u></u><i class="d"></i></div><div class="rt"><div><small>Retirar de</small><b>${esc(t.origen || '—')}</b></div><div><small>Llevar a</small><b>${destinoTxt}</b></div></div></div>`}
    ${opts.compact ? `<div class="meta"><b>Llevar a:</b> ${destinoTxt}</div>` : ''}${medioTxt}<div class="chips">${flags}</div>${t.camillero ? `<div class="resp">${AV()} Camillero responsable: <b>${esc(t.camillero)}</b></div>` : ''}${t.nota_emision ? `<div class="meta">📝 ${esc(t.nota_emision)}</div>` : ''}${opts.extra || ''}</div>`;
}
function vistaCamillero(app) {
  const act = miActivo();
  const pend = S.traslados.filter((t) => t.estado === 'EMITIDA');
  if (!S.tab) S.tab = act ? 'mio' : 'pend';
  const en = S.user.en_turno;
  let body = '';
  if (S.tab === 'pend') {
    body = `<div class="turno ${en ? 'on' : ''}"><span class="dot"></span><div class="txt"><b>${en ? 'En turno' : 'Fuera de turno'}</b><small>${en ? 'Recibís los avisos del conmutador' : 'Activá para recibir traslados'}</small></div><button class="sw ${en ? 'on' : ''}" id="turno" aria-label="Turno"></button></div>`;
    body += pend.length ? pend.map((t) => cardTraslado(t, { extra: `<div style="height:8px"></div><button class="btn big ${t.prioridad === 'urgente' ? 'red' : ''}" data-ac="${t.id}" ${act || !en ? 'disabled' : ''}>${ICON('hand')} ME HAGO CARGO</button>${act ? '<div class="hint" style="margin-top:6px">Terminá tu traslado actual para tomar otro.</div>' : !en ? '<div class="hint" style="margin-top:6px">Activá “En turno” para aceptar.</div>' : ''}` })).join('')
      : `<div class="empty">${bigIco('bed')}<b>Sin traslados pendientes</b><div>Te vamos a avisar apenas el conmutador emita uno.</div></div>`;
  } else if (S.tab === 'mio') body = vistaMiTraslado(act);
  else body = S.hist.length ? S.hist.map((t) => `<div class="card"><div class="row"><b>${esc(t.paciente)}</b><span class="sp"></span><span class="meta">${hora(t.completado_en)}</span></div><div class="meta">${esc(t.origen || '')} → <b>${esc(t.destino)}</b></div>${t.nota_final ? `<div class="meta">📝 ${esc(t.nota_final)}</div>` : ''}<div class="meta">Duración: ${Math.max(1, Math.round((new Date(t.completado_en) - new Date(t.aceptado_en)) / 60000))} min</div></div>`).join('')
    : `<div class="empty">${bigIco('folder')}Todavía no hiciste traslados.</div>`;
  app.innerHTML = `${header(S.user.nombre)}<div class="wrap">${body}</div>
    <nav class="tabs"><button data-t="pend" class="${S.tab === 'pend' ? 'on' : ''}">${ICON('list')}Pendientes${pend.length && !act ? `<i class="bd">${pend.length}</i>` : ''}</button>
    <button data-t="mio" class="${S.tab === 'mio' ? 'on' : ''}">${ICON('bed')}Mi traslado${act ? '<i class="bd">1</i>' : ''}</button>
    <button data-t="hist" class="${S.tab === 'hist' ? 'on' : ''}">${ICON('clock')}Historial</button></nav>`;
  bindMenu();
  app.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => { S.tab = b.dataset.t; S.scanErr = ''; render(); }));
  const sw = $('#turno'); if (sw) sw.onclick = async () => {
    try { const r = await api('/turno', 'POST', { en_turno: !S.user.en_turno }); S.user.en_turno = r.en_turno; Nat.servicio(r.en_turno); render(); } catch (e) { toast(e.message); } };
  app.querySelectorAll('[data-ac]').forEach((b) => (b.onclick = () => accion(`/traslados/${b.dataset.ac}/aceptar`, null, () => { S.tab = 'mio'; })));
  bindMio(act);
}
const btnMsg = () => (S.demo ? '' : '<div class="row" style="justify-content:center"><button class="link" id="msg-btn">💬 Mensajes con el conmutador</button></div>');
function vistaMiTraslado(t) { return vistaMiTrasladoBase(t) + (t && !S.finalizado ? btnMsg() : ''); }
function vistaMiTrasladoBase(t) {
  if (S.finalizado) { const f = S.finalizado; return `<div class="card done-card"><div class="ck">${ICON('check')}</div><h2 style="margin:0">Traslado finalizado</h2><p class="meta">${esc(f.paciente)} entregado en <b>${esc(f.destino)}</b></p><p class="meta">Responsable: <b>${esc(f.camillero || S.user.nombre)}</b> · Duración: ${Math.max(1, Math.round((new Date(f.completado_en) - new Date(f.aceptado_en)) / 60000))} min</p><button class="btn" id="fin-ok">Listo</button></div>`; }
  if (!t) return `<div class="empty">${bigIco('check')}<b>No tenés un traslado en curso</b><div>Aceptá uno desde “Pendientes”.</div></div>`;
  if (t.fase) { const v = vistaCircuito(t); if (v) return v; }
  const paso = t.estado === 'ACEPTADA' ? 1 : 2;
  const steps = `<div class="steps"><div class="done"><i></i>Aceptado</div><div class="${paso === 1 ? 'cur' : 'done'}"><i></i>Paciente</div><div class="${paso === 2 ? 'cur' : ''}"><i></i>Destino</div></div>`;
  const err = S.scanErr ? `<div class="err">${esc(S.scanErr)}</div>` : '';
  if (paso === 1) return `${steps}<div class="big-instr"><small>Paso 1 · Buscar al paciente</small><b>${esc(t.origen || '—')}</b></div>
    ${cardTraslado(t, { compact: true })}${err}
    <button class="btn big green" id="scan-pac">${ICON('camera')} ESCANEAR PULSERA</button>
    <div class="row" style="justify-content:center;margin:2px 0 10px"><button class="link" id="man-pac">Ingresar código a mano</button><button class="link peligro" id="liberar">Devolver traslado</button></div>`;
  return `${steps}<div class="ok">✔ Paciente verificado: ${esc(t.paciente)}</div><div class="big-instr"><small>Paso 2 · Llevar a</small><b>${esc(t.destino)}</b></div>${t.cancelacion_solicitada_en ? (t.cancelacion_resuelta_en ? '<div class="ok">Entrega confirmada. Esperando la confirmación del conmutador.</div>' : '<div class="err">⚠ El conmutador pidió cancelar este traslado. Dejá al paciente en un lugar seguro, con personal a cargo, y confirmá la entrega.</div><button class="btn big red" id="res-canc">CONFIRMAR ENTREGA DEL PACIENTE</button>') : ''}${err}
    <button class="btn big green" id="scan-dest">${ICON('scan')} ESCANEAR QR DEL DESTINO</button>
    <div class="row" style="justify-content:center;margin:2px 0 10px"><button class="link" id="man-dest">Ingresar código a mano</button></div>
    <div class="card"><label style="margin-top:0">Nota o aviso del paciente (opcional)</label>
    <div class="chips">${['Tranquilo', 'Con dolor', 'Con suero', 'Mareado', 'Familiar acompaña'].map((c) => `<button class="chip" data-nota="${c}">${c}</button>`).join('')}</div>
    <textarea id="nota" rows="2" placeholder="Ej.: llegó con suero colocado…">${esc(S.nota)}</textarea></div>`;
}

/* ---- Fase 4: circuito configurable (solo si el servidor envía `fase`; la demo conserva el flujo anterior) ---- */
const PASO_TXT = { medio: ['Verificar el medio de transporte', 'ESCANEAR MEDIO DE TRANSPORTE', 'Código del medio de transporte'], origen: ['Ir al origen', 'ESCANEAR QR DEL ORIGEN', 'Código del origen (ej. LUG-UTI1)'] };
function pedirMotivo(titulo, ayuda) {
  return new Promise((res) => { modal(`<h3>${titulo}</h3><p class="hint">${ayuda}</p><textarea id="pm" rows="3" maxlength="200"></textarea><div style="height:12px"></div><button class="btn" id="pm-ok">Continuar</button>`);
    $('#pm-ok').onclick = () => { const v = $('#pm').value.trim(); cerrarModal(); res(v || null); }; });
}
function barraPausa(t) {
  const p = t.pausa_activa; if (!p) return '';
  return `<div class="card" style="border-left:4px solid var(--warn,#D97706)"><b>${t.fase === 'DEMORADO' ? 'Demora informada' : 'Traslado pausado'}</b><div class="meta">${esc(p.motivo)} · desde ${hora(p.inicio)}</div><div style="height:8px"></div><button class="btn big" id="reanudar">REANUDAR</button></div>`;
}
function vistaCircuito(t) {
  const err = S.scanErr ? `<div class="err">${esc(S.scanErr)}</div>` : '';
  const pausar = `<button class="link" id="pausar">Pausar o informar demora</button>`;
  if (['PAUSADO', 'DEMORADO'].includes(t.fase)) return `${barraPausa(t)}${cardTraslado(t, { compact: true })}`;
  if (['EN_DESTINO', 'ESPERANDO_RECEPCION'].includes(t.fase)) return `<div class="ok">✔ Llegaste a ${esc(t.destino)}</div>${err}
    <div class="card"><label style="margin-top:0">¿Quién recibe al paciente?</label><input id="receptor" maxlength="80" placeholder="Nombre y función"><label>Nota (opcional)</label><textarea id="rnota" rows="2"></textarea></div>
    <button class="btn big green" id="recepcion">REGISTRAR RECEPCIÓN</button>${t.fase === 'EN_DESTINO' ? '<div class="row" style="justify-content:center"><button class="link" id="esperar-rec">Todavía no hay quién reciba</button></div>' : ''}`;
  if (t.estado === 'ACEPTADA' && t.proximo_paso) {
    const k = t.proximo_paso, lista = `<div class="chips">${(t.pasos || []).map((p) => `<span class="chip ${p.hecho ? 'on' : ''}">${p.hecho ? '✔ ' : ''}${esc(p.etiqueta)}</span>`).join('')}</div>`;
    if (k === 'medio' || k === 'origen') return `${lista}<div class="big-instr"><small>${PASO_TXT[k][0]}</small><b>${esc(k === 'origen' ? (t.origen || '—') : (t.medio_transporte || '—'))}</b></div>${cardTraslado(t, { compact: true })}${err}
      <button class="btn big green" id="scan-paso" data-paso="${k}">${ICON('camera')} ${PASO_TXT[k][1]}</button>
      <div class="row" style="justify-content:center;margin:2px 0 10px">${pausar}<button class="link peligro" id="liberar">Devolver traslado</button></div>`;
    if (k === 'accesorios') return `${lista}<div class="ok">✔ Paciente verificado: ${esc(t.paciente)}</div><div class="big-instr"><small>Verificá los accesorios antes de salir</small></div>${err}
      ${(t.accesorios || []).map((a) => `<div class="card row"><b style="flex:1">${esc(a.nombre)}</b>${a.verificado ? '<span class="ok">✔</span>' : `<button class="btn" data-acc="${a.id}" data-req="${a.requiere_verificacion ? 1 : 0}">${a.requiere_verificacion ? 'Escanear' : 'Confirmar'}</button>`}</div>`).join('')}
      <div class="row" style="justify-content:center">${pausar}</div>`;
    if (k === 'paciente') return `${lista}<div class="big-instr"><small>Buscar al paciente</small><b>${esc(t.origen || '—')}</b></div>${cardTraslado(t, { compact: true })}${err}
      <button class="btn big green" id="scan-pac">${ICON('camera')} ESCANEAR PULSERA</button>
      <div class="row" style="justify-content:center;margin:2px 0 10px"><button class="link" id="man-pac">Ingresar código a mano</button>${pausar}<button class="link peligro" id="liberar">Devolver traslado</button></div>`;
  }
  if (t.fase === 'PACIENTE_VERIFICADO' && t.proximo_paso === 'accesorios') return null;
  return null;
}
function bindMio(t) {
  const fin = $('#fin-ok'); if (fin) fin.onclick = () => { S.finalizado = null; S.tab = 'pend'; render(); };
  if (!t) return;
  const retirar = async (codigo, manual = false) => {
    if (!codigo) return; S.scanErr = '';
    try { await api(`/traslados/${t.id}/retirar`, 'POST', { codigo, manual }); navigator.vibrate && navigator.vibrate(150); await cargar(); }
    catch (e) { S.scanErr = e.message; navigator.vibrate && navigator.vibrate([300, 100, 300]); beep(); render(); }
  };
  const completar = async (codigo) => {
    if (!codigo) return; S.scanErr = '';
    try {
      const r = await api(`/traslados/${t.id}/completar`, 'POST', { codigo, nota: S.nota }); S.nota = '';
      if (r.estado === 'COMPLETADA') S.finalizado = r; else toast(`✔ Destino verificado. Siguiente: ${r.destino} (${r.destino_num}/${r.destinos_total})`, 5000);
      navigator.vibrate && navigator.vibrate(200); await cargar();
    }
    catch (e) { S.scanErr = e.message; navigator.vibrate && navigator.vibrate([300, 100, 300]); beep(); render(); }
  };
  const verificarPaso = async (paso, codigo, manual = false) => {
    if (!codigo) return; S.scanErr = ''; let motivo_manual;
    if (manual) { motivo_manual = await pedirMotivo('Ingreso manual', 'Es excepcional: indicá por qué no se pudo escanear (ej. la cámara no lee la pulsera). Queda registrado.'); if (!motivo_manual) return; }
    try { await api(`/traslados/${t.id}/verificar`, 'POST', { paso, codigo, manual, motivo_manual }); navigator.vibrate && navigator.vibrate(150); await cargar(); }
    catch (e) { S.scanErr = e.message; navigator.vibrate && navigator.vibrate([300, 100, 300]); beep(); render(); }
  };
  if (t.fase) { const o = (r, f) => { const x = $(r); if (x) x.onclick = f; };
    o('#scan-paso', async (ev) => { const k = ev.currentTarget.dataset.paso; verificarPaso(k, await escanear(PASO_TXT[k][1].toLowerCase(), null)); });
    o('#reanudar', () => accion(`/traslados/${t.id}/reanudar`));
    o('#esperar-rec', () => accion(`/traslados/${t.id}/esperar-recepcion`));
    o('#recepcion', () => accion(`/traslados/${t.id}/recepcion`, { receptor: $('#receptor').value, nota: $('#rnota').value }));
    o('#pausar', () => { const mot = (S.catalogos && S.catalogos.motivos_pausa) || [];
      modal(`<h3>Pausa o demora</h3><label>Motivo</label><select id="pz-m">${mot.map((m) => `<option value="${esc(m.codigo)}">${esc(m.nombre)}</option>`).join('')}</select><label>Detalle (obligatorio si es "Otro")</label><textarea id="pz-o" rows="2" maxlength="300"></textarea><div style="height:10px"></div><button class="btn" id="pz-ok">Pausar</button><div style="height:8px"></div><button class="btn" id="pz-d">Solo informar demora</button>`);
      const env = (tipo) => { const b = { motivo: $('#pz-m').value, observacion: $('#pz-o').value, tipo }; cerrarModal(); accion(`/traslados/${t.id}/pausar`, b); };
      $('#pz-ok').onclick = () => env('PAUSA'); $('#pz-d').onclick = () => env('DEMORA'); });
    document.querySelectorAll('[data-acc]').forEach((b) => (b.onclick = async () => {
      const codigo = b.dataset.req === '1' ? await escanear('Escaneá el código del accesorio', null) : 'OK'; if (!codigo) return;
      accion(`/traslados/${t.id}/accesorios/${b.dataset.acc}/verificar`, { codigo }); }));
  }
  const a = $('#scan-pac'); if (a) a.onclick = async () => (t.fase ? verificarPaso('paciente', await escanear('Escaneá la pulsera del paciente', null)) : retirar(await escanear('Escaneá la pulsera del paciente', S.demo ? Demo.pacienteCodigo(t.paciente_id) : null)));
  const b = $('#man-pac'); if (b) b.onclick = async () => { const c = await codigoManual('Código de la pulsera'); return t.fase ? verificarPaso('paciente', c, true) : retirar(c, true); };
  const c = $('#scan-dest'); if (c) c.onclick = async () => { S.nota = $('#nota').value; completar(await escanear('Escaneá el QR del destino', S.demo ? t.destino_codigo : null)); };
  const d = $('#man-dest'); if (d) d.onclick = async () => { S.nota = $('#nota').value; completar(await codigoManual('Código del destino (ej. LUG-RX01)')); };
  const rc = $('#res-canc'); if (rc) rc.onclick = () => modal(`<h3>Confirmar entrega</h3><p class="hint">Indicá dónde y a quién quedó entregado el paciente.</p><textarea id="rcn" rows="3" placeholder="Ej.: Entregado en 304-A a enfermería (Laura)"></textarea><div style="height:12px"></div><button class="btn red" id="rc-ok">Confirmar</button><button class="link" style="width:100%" data-cerrar>Volver</button>`, () => {
    $('#rc-ok').onclick = () => { const nota = $('#rcn').value; cerrarModal(); accion(`/traslados/${t.id}/resolver-cancelacion`, { nota }); }; });
  const mb = $('#msg-btn'); if (mb) mb.onclick = () => abrirMensajes(t.id, null, 'Conmutador');
  const n = $('#nota'); if (n) n.oninput = () => (S.nota = n.value);
  document.querySelectorAll('[data-nota]').forEach((x) => (x.onclick = () => { S.nota = (S.nota ? S.nota + ', ' : '') + x.dataset.nota; $('#nota').value = S.nota; }));
  const l = $('#liberar'); if (l) l.onclick = () => modal(`<h3>¿Devolver el traslado?</h3><p class="hint">Vuelve a la lista para que lo tome otro camillero.</p><button class="btn red" id="lib-ok">Sí, devolver</button><button class="link" style="width:100%" data-cerrar>No</button>`, () => {
    $('#lib-ok').onclick = () => { cerrarModal(); accion(`/traslados/${t.id}/liberar`, { motivo: 'Devuelto por camillero' }, () => { S.tab = 'pend'; }); }; });
}

/* ----- Conmutador / Admin ----- */

/* ---- Fase 7: mensajería y estadísticas (no disponible en la demo) ---- */
async function abrirMensajes(tid, aId, nombre) {
  const [lista, rap] = await Promise.all([api('/mensajes?traslado_id=' + tid).catch(() => []), api('/mensajes-rapidos').catch(() => [])]);
  const burbuja = (m) => `<div class="msg ${m.de_id === S.user.id ? 'mio' : ''}"><b>${esc(m.de)}</b> <small>${hora(m.ts)}</small><div>${esc(m.texto)}</div></div>`;
  modal(`<h3>Mensajes${nombre ? ' · ' + esc(nombre) : ''}</h3><div class="tl" id="msgs" style="max-height:34vh;overflow:auto">${lista.map(burbuja).join('') || '<div class="meta">Todavía no hay mensajes.</div>'}</div>
    <div class="chips">${rap.map((r) => `<button class="chip" data-rap="${r.id}">${esc(r.texto)}</button>`).join('')}</div>
    <textarea id="msg-t" rows="2" maxlength="300" placeholder="Escribí un mensaje corto (sin datos clínicos)"></textarea><div style="height:8px"></div><button class="btn" id="msg-ok">Enviar</button>`, () => {
    const enviar = async (cuerpo) => { const c = { traslado_id: tid, ...(aId ? { a_id: aId } : {}), ...cuerpo }; try { await api('/mensajes', 'POST', c); cerrarModal(); toast('Mensaje enviado ✔'); } catch (e) { if (/conexión/i.test(e.message)) { encolarMensaje(c); cerrarModal(); toast('Sin conexión: el mensaje se enviará cuando vuelva (hasta 10 min)', 6000); } else toast(e.message, 5000); } };
    document.querySelectorAll('[data-rap]').forEach((b) => (b.onclick = () => enviar({ rapido_id: Number(b.dataset.rap) })));
    $('#msg-ok').onclick = () => { const t = $('#msg-t').value.trim(); if (t) enviar({ texto: t }); };
    const f = $('#msgs'); if (f) f.scrollTop = f.scrollHeight;
    lista.filter((m) => m.de_id !== S.user.id && !m.leido_en).forEach((m) => api(`/mensajes/${m.id}/leido`, 'POST').catch(() => {}));
  });
}
const rangoFechas = (dias) => { const f = (d) => d.toLocaleDateString('sv-SE'), h = new Date(), d = new Date(Date.now() - dias * 86400000); return { desde: f(d), hasta: f(h) }; };
async function descargar(formato) {
  const { desde, hasta } = S.periodo || rangoFechas(0);
  try {
    const r = await fetch(`${UrlBuilder.urlApi(S.server, '/estadisticas/exportar')}?formato=${formato}&desde=${desde}&hasta=${hasta}`, { headers: { Authorization: 'Bearer ' + S.token } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'No se pudo generar el reporte');
    const blob = await r.blob(), nombre = `traslados_${desde}_${hasta}.${formato}`;
    const file = new File([blob], nombre, { type: blob.type });
    if (NATIVE && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: nombre }); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombre; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch (e) { if (e.name !== 'AbortError') toast(e.message, 5000); }
}
function vistaEstadisticas() {
  const e = S.estad, p = S.periodo || rangoFechas(0), m = (s) => (s == null ? '–' : s < 60 ? s + ' s' : Math.round(s / 60) + ' min');
  const tab = (o) => Object.entries(o || {}).map(([k, v]) => `<div class="team"><div style="flex:1">${esc(k)}</div><b>${v}</b></div>`).join('') || '<div class="meta">Sin datos</div>';
  return `<div class="card"><b>Período</b><div class="chips"><button class="chip" data-per="0">Hoy</button><button class="chip" data-per="7">7 días</button><button class="chip" data-per="30">30 días</button></div>
    <div class="row" style="gap:8px"><input type="date" id="p-d" value="${p.desde}"><input type="date" id="p-h" value="${p.hasta}"></div><div style="height:8px"></div><button class="btn" id="p-ok">Ver</button></div>
    ${e ? `<div class="stats"><div class="stat"><b>${e.total}</b><span>Traslados</span></div><div class="stat"><b>${e.completados}</b><span>Completados</span></div><div class="stat"><b>${e.cancelados}</b><span>Cancelados</span></div><div class="stat"><b>${m(e.tiempos_seg.respuesta.media)}</b><span>Respuesta media</span></div><div class="stat"><b>${m(e.tiempos_seg.efectivo.media)}</b><span>Traslado efectivo</span></div></div>
    <div class="grid2"><div class="card"><b>Por destino</b>${tab(e.por_destino)}</div><div class="card"><b>Completados por camillero</b>${tab(e.por_camillero)}</div></div>
    <div class="card"><b>Pausas y demoras</b>${(e.pausas || []).map((x) => `<div class="team"><div style="flex:1">${esc(x.tipo === 'DEMORA' ? 'Demora' : 'Pausa')} · ${esc(x.motivo)}</div><b>${x.n}</b></div>`).join('') || '<div class="meta">Sin pausas</div>'}</div>
    <div class="card"><b>Exportar</b><div class="hint">Los reportes no incluyen nombres, DNI ni historia clínica.</div><div class="row" style="gap:8px"><button class="btn" id="x-csv">Descargar CSV</button><button class="btn" id="x-pdf">Descargar PDF</button></div></div>` : '<div class="empty">Cargando…</div>'}`;
}
async function bindEstadisticas() {
  const p = S.periodo || rangoFechas(0);
  const ver = async () => { try { S.estad = await api(`/estadisticas?desde=${S.periodo.desde}&hasta=${S.periodo.hasta}`); } catch (e) { toast(e.message, 5000); } render(); };
  document.querySelectorAll('[data-per]').forEach((b) => (b.onclick = () => { S.periodo = rangoFechas(Number(b.dataset.per)); ver(); }));
  const ok = $('#p-ok'); if (ok) ok.onclick = () => { S.periodo = { desde: $('#p-d').value, hasta: $('#p-h').value }; ver(); };
  const c = $('#x-csv'), d = $('#x-pdf'); if (c) c.onclick = () => descargar('csv'); if (d) d.onclick = () => descargar('pdf');
  if (!S.estad) { S.periodo = p; ver(); }
}
function vistaDespacho(app) {
  const admin = S.user.rol === 'admin';
  if (!S.tab) S.tab = 'nuevo';
  const activos = S.traslados.filter((t) => ['EMITIDA', 'ACEPTADA', 'EN_TRASLADO', 'POSTERGADA'].includes(t.estado));
  const tabs = [['nuevo', 'plus', 'Nuevo'], ['curso', 'bed', 'En curso'], ['equipo', 'users', 'Equipo']].concat(S.demo ? [] : [['estad', 'list', 'Estadísticas']]).concat(admin ? [['admin', 'gear', 'Admin']] : []);
  let body = S.tab === 'nuevo' ? vistaNuevo() : S.tab === 'curso' ? vistaCurso(activos) : S.tab === 'equipo' ? vistaEquipo() : S.tab === 'estad' ? vistaEstadisticas() : vistaAdmin();
  app.innerHTML = `${header((S.user.rol === 'admin' ? '⚙️ ' : '☎️ ') + S.user.nombre)}
    <nav class="tabs">${tabs.map(([k, i, n]) => `<button data-t="${k}" class="${S.tab === k ? 'on' : ''}">${ICON(i)}${n}${k === 'curso' && activos.length ? `<i class="bd">${activos.length}</i>` : ''}</button>`).join('')}</nav>
    <div class="wrap wide">${body}</div>`;
  app.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => { S.tab = b.dataset.t; render(); }));
  bindMenu();
  if (S.tab === 'nuevo') bindNuevo(); if (S.tab === 'curso') bindCurso(); if (S.tab === 'admin') bindAdmin(); if (S.tab === 'estad') bindEstadisticas();
}
function tiles() {
  const s = S.stats; if (!s) return '';
  const T = (k, v, label, unit) => `<div class="stat"><b ${v == null ? '' : `data-k="${k}" data-n="${v}"`}>${v == null ? '–' : 0}${unit ? `<small> ${unit}</small>` : ''}</b><span>${label}</span></div>`;
  return `<div class="stats">${T('p', s.pendientes, 'Pendientes')}${T('c', s.en_curso, 'En curso')}${T('f', s.completados, 'Finalizados hoy')}${T('r', s.min_respuesta, 'Respuesta media', 'min')}${T('t', s.min_traslado, 'Traslado medio', 'min')}</div>`;
}
function vistaNuevo() {
  const F = S.form; const turno = S.equipo.filter((e) => e.en_turno); const libres = turno.filter((e) => !e.ocupado).length;
  return `${tiles()}<div class="grid2"><div><div class="card"><h3 style="margin:0 0 4px">Emitir traslado</h3>
    <div class="hint">${turno.length} camilleros en turno · ${libres} disponibles</div>
    <label>Paciente (nombre, DNI o cama)</label>
    ${F.pac ? `<div class="sel-pac"><div class="row"><b>${esc(F.pac.nombre)}</b><span class="sp"></span><button class="link" id="pac-x" style="padding:0">cambiar</button></div><div class="meta">DNI ${esc(F.pac.dni)} · ${esc(F.pac.historia || '')} · ${esc(F.pac.sector || '')} cama ${esc(F.pac.cama || '—')}</div></div>`
      : `<input id="q" autocomplete="off" placeholder="Buscar paciente…"><div id="res"></div>`}
    <label>Retirar de</label><input id="origen" value="${esc(F.origen || (F.pac ? [F.pac.sector, F.pac.cama].filter(Boolean).join(' · ') : ''))}" placeholder="Sector / cama" list="origenes-cat">
    <datalist id="origenes-cat">${S.lugares.map((l) => `<option value="${esc(l.nombre)}">`).join('')}</datalist>
    <label>Destino</label><select id="dest"><option value="">Elegir destino…</option>${S.lugares.map((l) => `<option value="${l.id}" ${String(F.destino) === String(l.id) ? 'selected' : ''}>${esc(l.nombre)}</option>`).join('')}</select>
    ${S.catalogos ? `
    <div class="meta" style="margin:4px 0 2px">Próximos destinos (opcional, en orden)</div>
    ${F.destinos.map((d, i) => `<div class="row" style="gap:6px;margin-bottom:4px"><span class="pill">${i + 2}. ${esc(d.nombre)}</span><span class="sp"></span><button class="link" data-destx="${i}" style="padding:0">quitar</button></div>`).join('')}
    <div class="row" style="gap:6px"><select id="dest-extra" style="flex:1"><option value="">+ Agregar otro destino…</option>${S.lugares.map((l) => `<option value="${l.id}">${esc(l.nombre)}</option>`).join('')}</select><button class="btn ghost sm" id="dest-add">Agregar</button></div>
    <label style="margin-top:8px"><input type="checkbox" id="ida-v" ${F.idaVuelta ? 'checked' : ''}> Es ida y vuelta (vuelve al lugar de origen)</label>
    ${F.idaVuelta ? `<label>Lugar de origen (para el regreso)</label><select id="origen-lugar"><option value="">Elegir…</option>${S.lugares.map((l) => `<option value="${l.id}" ${String(F.origenLugar) === String(l.id) ? 'selected' : ''}>${esc(l.nombre)}</option>`).join('')}</select>` : ''}
    ${S.catalogos.medios_transporte?.length ? `<label>Medio de transporte</label><select id="medio"><option value="">Sin especificar</option>${S.catalogos.medios_transporte.map((m) => `<option value="${m.id}" ${String(F.medio) === String(m.id) ? 'selected' : ''}>${esc(m.nombre)}</option>`).join('')}</select>` : ''}
    ` : ''}
    ${S.catalogos && S.catalogos.tipos_traslado ? `<label>Tipo de traslado</label><select id="tipo-t">${S.catalogos.tipos_traslado.map((x) => `<option value="${x.id}" ${String(F.tipo) === String(x.id) ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select>
    <label>Asignar a (opcional)</label><select id="asig"><option value="">Todos los camilleros en turno</option>${turno.map((e) => `<option value="${e.id}" ${String(F.asig) === String(e.id) ? 'selected' : ''}>${esc(e.nombre)}</option>`).join('')}</select>` : ''}
    <label>Prioridad</label><div class="seg"><button data-pr="normal" class="${F.prioridad === 'normal' ? 'on' : ''}">Normal</button><button data-pr="urgente" class="${F.prioridad === 'urgente' ? 'on u' : ''}">🚨 Urgente</button></div>
    <label>Requerimientos</label><div class="chips">${REQS.map((r) => `<button class="chip ${F.req.includes(r) ? 'sel' : ''}" data-rq="${r}">${r}</button>`).join('')}</div>
    ${S.catalogos?.accesorios?.length ? `<label>Accesorios y cuidados${S.demo ? '' : ' (se verifican al retirar)'}</label><div class="chips">${S.catalogos.accesorios.map((a) => `<button class="chip ${F.accesorios.includes(String(a.id)) ? 'sel' : ''}" data-acc="${a.id}">${esc(a.nombre)}${a.requiere_verificacion ? ' 🔒' : ''}</button>`).join('')}</div>` : ''}
    <label>Nota para el camillero</label><textarea id="nota-e" placeholder="Opcional">${esc(F.nota)}</textarea>
    <div id="err"></div><div style="height:10px"></div><button class="btn big" id="emitir">${ICON('mega')} EMITIR AVISO A CAMILLEROS</button></div></div>
    <div><div class="card"><b>Últimos traslados</b>${S.traslados.slice(0, 6).map((t) => `<div class="team"><div style="flex:1"><b>${esc(t.paciente)}</b><div class="meta">→ ${esc(t.destino)} · ${t.camillero ? esc(t.camillero) : 'sin asignar'}</div></div><span class="pill e-${t.estado}">${t.fase ? FASE[t.fase] : ESTADO[t.estado]}</span></div>`).join('') || '<div class="meta" style="padding:10px 0">Sin movimientos hoy.</div>'}</div></div></div>`;
}
function bindNuevo() {
  const F = S.form;
  const q = $('#q'); let tm, busqId = 0;
  if (q) q.oninput = () => { clearTimeout(tm); const yo = ++busqId; tm = setTimeout(async () => {
    if (q.value.trim().length < 2) return ($('#res').innerHTML = '');
    const r = await api('/pacientes?q=' + encodeURIComponent(q.value.trim())).catch(() => []);
    if (yo !== busqId) return; // llegó una búsqueda más nueva mientras esperábamos esta: no pisarla
    $('#res').innerHTML = r.map((p) => `<button class="pick" data-p='${esc(JSON.stringify(p))}'><b>${esc(p.nombre)}</b><div class="meta">DNI ${esc(p.dni)} · ${esc(p.sector || '')} cama ${esc(p.cama || '—')}</div></button>`).join('') || '<div class="hint">Sin resultados</div>';
    document.querySelectorAll('.pick').forEach((b) => (b.onclick = () => {
      F.pac = JSON.parse(b.dataset.p); F.origen = '';
      // Al cambiar de paciente se reinician los requerimientos propios del anterior (no los que haya tildado el conmutador a mano);
      // los del nuevo paciente se agregan solos, igual que antes.
      F.req = F.req.filter((r) => r !== 'Oxígeno' && r !== 'Aislamiento');
      if (F.pac.oxigeno) F.req.push('Oxígeno'); if (F.pac.aislamiento) F.req.push('Aislamiento');
      render();
    }));
  }, 250); };
  const x = $('#pac-x'); if (x) x.onclick = () => { F.pac = null; render(); };
  const keep = () => {
    const tt = $('#tipo-t'), as = $('#asig'), iv = $('#ida-v'), ol = $('#origen-lugar'), md = $('#medio');
    if (tt) F.tipo = tt.value; if (as) F.asig = as.value;
    F.origen = $('#origen').value; F.destino = $('#dest').value; F.nota = $('#nota-e').value;
    if (iv) F.idaVuelta = iv.checked; if (ol) F.origenLugar = ol.value; if (md) F.medio = md.value;
  };
  document.querySelectorAll('[data-pr]').forEach((b) => (b.onclick = () => { keep(); F.prioridad = b.dataset.pr; render(); }));
  document.querySelectorAll('[data-rq]').forEach((b) => (b.onclick = () => { keep(); const r = b.dataset.rq; F.req = F.req.includes(r) ? F.req.filter((y) => y !== r) : [...F.req, r]; render(); }));
  document.querySelectorAll('[data-acc]').forEach((b) => (b.onclick = () => { keep(); const a = b.dataset.acc; F.accesorios = F.accesorios.includes(a) ? F.accesorios.filter((y) => y !== a) : [...F.accesorios, a]; render(); }));
  document.querySelectorAll('[data-destx]').forEach((b) => (b.onclick = () => { keep(); F.destinos.splice(Number(b.dataset.destx), 1); render(); }));
  const da = $('#dest-add'); if (da) da.onclick = () => {
    keep(); const sel = $('#dest-extra'), id = sel.value; if (!id) return;
    const l = S.lugares.find((x) => String(x.id) === id); if (!l) return;
    F.destinos = [...F.destinos, { id: l.id, nombre: l.nombre }]; render();
  };
  const iv = $('#ida-v'); if (iv) iv.onchange = () => { keep(); render(); };
  $('#emitir').onclick = async () => {
    keep(); if (!F.pac) return ($('#err').innerHTML = '<div class="err">Elegí un paciente</div>'); if (!F.destino) return ($('#err').innerHTML = '<div class="err">Elegí el destino</div>');
    if (F.idaVuelta && !F.origenLugar) return ($('#err').innerHTML = '<div class="err">Para ida y vuelta, elegí el lugar de origen</div>');
    const destinos = [Number(F.destino), ...F.destinos.map((d) => Number(d.id))];
    try {
      const nt = await api('/traslados', 'POST', {
        paciente_id: F.pac.id, destinos, prioridad: F.prioridad, requisitos: F.req.join(', '), nota: F.nota, origen: F.origen,
        ...(F.tipo ? { tipo_traslado_id: Number(F.tipo) } : {}), ...(F.asig ? { asignado_a: Number(F.asig) } : {}),
        ...(F.idaVuelta ? { ida_y_vuelta: true, origen_lugar_id: Number(F.origenLugar) } : F.origenLugar ? { origen_lugar_id: Number(F.origenLugar) } : {}),
        ...(F.medio ? { medio_transporte_id: Number(F.medio) } : {}), ...(F.accesorios.length ? { accesorios: F.accesorios.map(Number) } : {}),
      });
      if (S.demo && !S.embed) Demo.lucia(nt);
      S.form = { pac: null, destino: '', destinos: [], idaVuelta: false, origenLugar: '', medio: '', accesorios: [], prioridad: 'normal', req: [], nota: '', origen: '', tipo: '', asig: '' };
      toast('Aviso enviado a los camilleros en turno ✔'); S.tab = 'curso'; await cargar();
    } catch (e) { $('#err').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  };
}
const FILTROS = [['todos', 'Todos'], ['pend', 'Pendientes'], ['marcha', 'En marcha'], ['alerta', '⚠ Demorados'], ['post', 'Postergados'], ['fin', 'Finalizados']];
const enFiltro = (t, f) => ({ todos: ['EMITIDA', 'ACEPTADA', 'EN_TRASLADO', 'POSTERGADA'].includes(t.estado), pend: ['PENDIENTE', 'ASIGNADO'].includes(t.fase) || t.estado === 'EMITIDA',
  marcha: ['ACEPTADA', 'EN_TRASLADO'].includes(t.estado), alerta: !!t.alerta_demora || ['DEMORADO', 'PAUSADO'].includes(t.fase), post: t.estado === 'POSTERGADA', fin: ['COMPLETADA', 'CANCELADA'].includes(t.estado) }[f]);
const minutos = (seg) => (seg == null ? '–' : seg < 60 ? '<1 min' : Math.round(seg / 60) + ' min');
function accionesCurso(t) {
  const B = (k, txt, cls = 'ghost') => `<button class="btn sm ${cls}" data-${k}="${t.id}">${txt}</button>`;
  let a = B('ev', 'Detalle'); if (!S.demo && (t.camillero_id || t.asignado_a)) a += B('mg', 'Mensaje');
  if (t.fase) {
    if (['PENDIENTE', 'ASIGNADO'].includes(t.fase)) a += B('as', t.fase === 'ASIGNADO' ? 'Cambiar asignación' : 'Asignar') + B('po', 'Postergar');
    if (['ACEPTADO', 'EN_CAMINO_ORIGEN', 'ORIGEN_VERIFICADO'].includes(t.fase)) a += B('ra', 'Reasignar');
    if (t.fase === 'POSTERGADO') a += B('re', 'Reactivar', '');
  }
  if (['EMITIDA', 'ACEPTADA', 'POSTERGADA'].includes(t.estado) && !(t.fase && ['PACIENTE_VERIFICADO'].includes(t.fase) && false)) a += B('cn', 'Cancelar', 'red');
  if (t.estado === 'EN_TRASLADO') a += t.cancelacion_resuelta_en ? B('cc', 'Confirmar recepción', 'red') : t.cancelacion_solicitada_en ? '<span class="meta">Cancelación solicitada…</span>' : B('sc', 'Solicitar cancelación', 'red');
  return a;
}
function vistaCurso(activos) {
  const f = S.filtro || 'todos';
  const lista = S.traslados.filter((t) => enFiltro(t, f)).sort((x, y) => (y.alerta_demora ? 1 : 0) - (x.alerta_demora ? 1 : 0) || (y.prioridad === 'urgente') - (x.prioridad === 'urgente'));
  const cuenta = (k) => S.traslados.filter((t) => enFiltro(t, k)).length;
  const tarj = (t) => cardTraslado(t, { extra: `${t.alerta_demora ? '<div class="err" style="margin:8px 0">⚠ Lleva demasiado tiempo en este estado</div>' : ''}${t.pausa_activa ? `<div class="meta">⏸ ${esc(t.pausa_activa.motivo)}</div>` : ''}${t.postergado_motivo ? `<div class="meta">Postergado: ${esc(t.postergado_motivo)}</div>` : ''}
    <div class="meta">${t.camillero ? '' : t.asignado_a ? 'Asignado, esperando aceptación' : ['EMITIDA'].includes(t.estado) ? 'Esperando camillero…' : ''}${t.aceptado_en ? 'Aceptó ' + hora(t.aceptado_en) : ''}${t.total_seg != null ? ' · ' + minutos(t.total_seg) + ' en total' : ''}${t.espera_seg ? ' · ' + minutos(t.espera_seg) + ' de espera' : ''}</div>
    <div class="row" style="margin-top:8px;flex-wrap:wrap;gap:8px">${accionesCurso(t)}</div>` });
  return `${tiles()}<div class="chips" id="filtros">${FILTROS.map(([k, n]) => `<button class="chip ${f === k ? 'sel on' : ''}" data-f="${k}">${n} (${cuenta(k)})</button>`).join('')}</div>
    <div class="grid2"><div>${lista.filter((_, i) => i % 2 === 0).map(tarj).join('')}</div><div>${lista.filter((_, i) => i % 2).map(tarj).join('')}</div></div>
    ${lista.length ? '' : `<div class="empty">${bigIco('coffee')}No hay traslados en esta vista.</div>`}`;
}
function elegirCamillero(titulo, ayuda, alElegir, quitar) {
  const turno = S.equipo.filter((e) => e.en_turno);
  modal(`<h3>${titulo}</h3><p class="hint">${ayuda}</p>${turno.map((e) => `<button class="btn ghost" data-cam="${e.id}" style="margin-bottom:8px">${esc(e.nombre)} <small>· ${e.ocupado ? 'en traslado' : 'disponible'}</small></button>`).join('') || '<div class="meta">No hay camilleros en turno.</div>'}${quitar ? '<button class="link" id="cam-q" style="width:100%">Quitar asignación (queda para todos)</button>' : ''}`, () => {
    document.querySelectorAll('[data-cam]').forEach((b) => (b.onclick = () => { cerrarModal(); alElegir(Number(b.dataset.cam)); }));
    const q = $('#cam-q'); if (q) q.onclick = () => { cerrarModal(); alElegir(null); }; });
}
function bindCurso() {
  document.querySelectorAll('[data-mg]').forEach((b) => (b.onclick = () => { const t = S.traslados.find((x) => x.id == b.dataset.mg); abrirMensajes(t.id, t.camillero_id || t.asignado_a, t.camillero); }));
  document.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => { S.filtro = b.dataset.f; render(); }));
  document.querySelectorAll('[data-as]').forEach((b) => (b.onclick = () => elegirCamillero('Asignar traslado', 'Solo ese camillero lo verá como suyo hasta que lo acepte.', (id) => accion(`/traslados/${b.dataset.as}/asignar`, { camillero_id: id }), true)));
  document.querySelectorAll('[data-ra]').forEach((b) => (b.onclick = () => elegirCamillero('Reasignar traslado', 'El camillero actual aún no tiene al paciente: el traslado vuelve a quedar asignado al nuevo camillero.', (id) => id && accion(`/traslados/${b.dataset.ra}/reasignar`, { camillero_id: id }))));
  document.querySelectorAll('[data-re]').forEach((b) => (b.onclick = () => accion(`/traslados/${b.dataset.re}/reactivar`, {})));
  document.querySelectorAll('[data-po]').forEach((b) => (b.onclick = () => modal(`<h3>Postergar traslado</h3><p class="hint">Sale de la lista de los camilleros hasta que lo reactives.</p><label>Motivo</label><input id="mot" maxlength="200" placeholder="Ej.: paciente en estudio"><div style="height:12px"></div><button class="btn" id="cok">Postergar</button>`, () => {
    $('#cok').onclick = () => { const m = $('#mot').value; cerrarModal(); accion(`/traslados/${b.dataset.po}/postergar`, { motivo: m }); }; })));
  document.querySelectorAll('[data-sc]').forEach((b) => (b.onclick = () => modal(`<h3>Solicitar cancelación</h3><p class="hint">El paciente ya fue retirado. El camillero deberá confirmar dónde lo dejó y vos confirmás la recepción.</p><label>Motivo</label><input id="mot" placeholder="Ej.: estudio suspendido"><div style="height:12px"></div><button class="btn red" id="cok">Solicitar</button>`, () => {
    $('#cok').onclick = () => { const m = $('#mot').value; cerrarModal(); accion(`/traslados/${b.dataset.sc}/solicitar-cancelacion`, { motivo: m }); }; })));
  document.querySelectorAll('[data-cc]').forEach((b) => (b.onclick = () => accion(`/traslados/${b.dataset.cc}/confirmar-cancelacion`, {})));
  document.querySelectorAll('[data-cn]').forEach((b) => (b.onclick = () => modal(`<h3>Cancelar traslado</h3><label>Motivo</label><input id="mot" placeholder="Ej.: estudio suspendido"><div style="height:12px"></div><button class="btn red" id="cok">Cancelar traslado</button>`, () => {
    $('#cok').onclick = () => { const m = $('#mot').value; cerrarModal(); accion(`/traslados/${b.dataset.cn}/cancelar`, { motivo: m }); }; })));
  document.querySelectorAll('[data-ev]').forEach((b) => (b.onclick = async () => {
    const ev = await api(`/traslados/${b.dataset.ev}/eventos`).catch(() => []);
    modal(`<h3>Historial del traslado</h3><div class="tl">${ev.map((e) => `<div><b>${esc(e.tipo.replaceAll('_', ' '))}</b> · ${esc(e.usuario || '')}<small>${hora(e.ts)}${e.detalle ? ' — ' + esc(e.detalle) : ''}</small></div>`).join('')}</div>`);
  }));
}
function vistaEquipo() {
  return `${tiles()}<div class="card"><b>Camilleros</b>${S.equipo.map((e) => {
    const incidencia = e.en_turno && !e.conectado; // de turno pero sin conexión: posible incidencia
    const color = !e.en_turno ? '#aab6bf' : incidencia ? 'var(--red)' : e.ocupado ? 'var(--amber)' : 'var(--green)';
    const txt = !e.en_turno ? 'Fuera de turno' : incidencia ? '⚠ Sin conexión' : e.ocupado ? 'En traslado' : 'Disponible';
    return `<div class="team"><div class="av">${esc(e.nombre.split(' ').map((x) => x[0]).slice(0, 2).join(''))}</div><div style="flex:1"><b>${esc(e.nombre)}</b></div>
    <span class="meta"><i class="dot" style="background:${color}"></i>${txt}</span></div>`;
  }).join('') || '<div class="meta">Sin camilleros cargados.</div>'}</div>`;
}

/* ----- Admin ----- */
function vistaAdmin() {
  const sub = [['usuarios', 'Usuarios'], ['lugares', 'Destinos y QR'], ['pacientes', 'Pacientes']].concat(S.demo ? [] : [['integ', 'Integración']]);
  return `<div class="seg" style="margin-bottom:12px">${sub.map(([k, n]) => `<button data-ad="${k}" class="${S.admin === k ? 'on' : ''}">${n}</button>`).join('')}</div><div id="adm">Cargando…</div>`;
}
async function bindAdmin() {
  document.querySelectorAll('[data-ad]').forEach((b) => (b.onclick = () => { S.admin = b.dataset.ad; render(); }));
  const box = $('#adm');
  if (S.admin === 'integ') {
    const e = await api('/integracion/estado').catch(() => null);
    const f = (x) => (x ? new Date(x).toLocaleString('es-AR') : '—');
    box.innerHTML = e ? `<div class="card"><b>Integración hospitalaria</b><div class="hint">Modo: <b>${esc(e.modo.toUpperCase())}</b> · ${e.habilitado ? '<b style="color:var(--green)">habilitada</b>' : '<b>deshabilitada</b>'}</div>
      ${e.habilitado ? `<div class="meta">Origen: ${esc(e.url)}</div><div class="meta">Último intento: ${f(e.ultimo_intento)} · último correcto: ${f(e.ultimo_ok)}</div><div class="meta">Importados ${e.importados} · descartados ${e.descartados}</div>${e.ultimo_error ? `<div class="err">${esc(e.ultimo_error)}</div>` : ''}<div style="height:10px"></div><button class="btn" id="sync">Sincronizar ahora</button>` : `<div class="meta">${esc(e.motivo)}</div>`}</div>` : '<div class="err">No se pudo leer el estado</div>';
    const b = $('#sync'); if (b) b.onclick = async () => { try { await api('/integracion/sincronizar', 'POST'); toast('Sincronizado ✔'); } catch (x) { toast(x.message, 6000); } render(); };
    return;
  }
  if (S.admin === 'usuarios') {
    const us = await api('/usuarios');
    box.innerHTML = `<div class="card"><table><tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th></th></tr>${us.map((u) => `<tr><td>${esc(u.nombre)}</td><td>${esc(u.usuario)}</td><td>${u.rol}</td><td style="text-align:right"><button class="chip" data-pin="${u.id}">PIN</button> <button class="chip" data-act="${u.id}|${u.activo ? 0 : 1}">${u.activo ? 'Desactivar' : 'Activar'}</button></td></tr>`).join('')}</table></div>
      <div class="card"><b>Nuevo usuario</b><label>Nombre completo</label><input id="n-nom"><label>Usuario</label><input id="n-usr" autocapitalize="none"><label>Rol</label><select id="n-rol"><option value="camillero">Camillero</option><option value="conmutador">Conmutador</option><option value="admin">Administrador</option></select><label>PIN (4 a 8 números)</label><input id="n-pin" inputmode="numeric"><div style="height:10px"></div><div id="n-e"></div><button class="btn" id="n-ok">Crear usuario</button></div>`;
    $('#n-ok').onclick = async () => { try { await api('/usuarios', 'POST', { nombre: $('#n-nom').value, usuario: $('#n-usr').value, rol: $('#n-rol').value, pin: $('#n-pin').value }); toast('Usuario creado ✔'); render(); } catch (e) { $('#n-e').innerHTML = `<div class="err">${esc(e.message)}</div>`; } };
    box.querySelectorAll('[data-pin]').forEach((b) => (b.onclick = () => modal(`<h3>Nuevo PIN</h3><input id="np" inputmode="numeric" placeholder="4 a 8 números"><div style="height:10px"></div><button class="btn" id="npok">Guardar</button>`, () => { $('#npok').onclick = async () => { try { await api('/usuarios/' + b.dataset.pin, 'PATCH', { pin: $('#np').value }); cerrarModal(); toast('PIN actualizado ✔'); } catch (e) { toast(e.message); } }; })));
    box.querySelectorAll('[data-act]').forEach((b) => (b.onclick = async () => { const [id, v] = b.dataset.act.split('|'); await api('/usuarios/' + id, 'PATCH', { activo: v === '1' }); render(); }));
  } else if (S.admin === 'lugares') {
    const ls = await api('/lugares');
    box.innerHTML = `<div class="card"><div class="row"><b>Destinos (${ls.length})</b><span class="sp"></span><button class="btn sm" id="imp-qr">🖨 Imprimir todos los QR</button></div>
      <table>${ls.map((l) => `<tr><td>${esc(l.nombre)}<div class="meta">${esc(l.sector || '')}</div></td><td><code>${esc(l.codigo)}</code></td><td style="text-align:right"><button class="chip" data-qr="${l.id}">Ver QR</button> <button class="chip" data-del="${l.id}">Quitar</button></td></tr>`).join('')}</table></div>
      <div class="card"><b>Nuevo destino</b><label>Nombre</label><input id="l-nom" placeholder="Ej.: Quirófano 3"><label>Sector</label><input id="l-sec"><div style="height:10px"></div><div id="l-e"></div><button class="btn" id="l-ok">Agregar</button></div>`;
    $('#l-ok').onclick = async () => { try { await api('/lugares', 'POST', { nombre: $('#l-nom').value, sector: $('#l-sec').value }); S.lugares = []; render(); } catch (e) { $('#l-e').innerHTML = `<div class="err">${esc(e.message)}</div>`; } };
    box.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => { await api('/lugares/' + b.dataset.del, 'DELETE'); S.lugares = []; render(); }));
    box.querySelectorAll('[data-qr]').forEach((b) => (b.onclick = async () => { const r = await api(`/lugares/${b.dataset.qr}/qr`); modal(`<div style="text-align:center"><h3>${esc(r.lugar.nombre)}</h3><div style="width:240px;margin:auto">${r.svg}</div><code>${esc(r.lugar.codigo)}</code></div>`); }));
    $('#imp-qr').onclick = async () => {
      const all = await Promise.all(ls.map((l) => api(`/lugares/${l.id}/qr`)));
      const w = window.open('', '_blank'); if (!w) return toast('Permití ventanas emergentes para imprimir');
      w.document.write(`<title>QR de destinos</title><style>body{font-family:sans-serif}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}.c{border:2px solid #000;border-radius:12px;padding:12px;text-align:center;break-inside:avoid}.c svg{width:100%}h2{margin:6px 0}</style><div class="g">${all.map((r) => `<div class="c"><h2>${esc(r.lugar.nombre)}</h2>${r.svg}<small>${esc(r.lugar.codigo)}</small></div>`).join('')}</div>`); w.document.close(); setTimeout(() => w.print(), 400);
    };
  } else {
    box.innerHTML = `<div class="card"><b>Base de pacientes (desde Ingresos)</b><p class="hint">Se actualiza sola si el servidor tiene configurada la variable <code>INGRESOS_URL</code>, o cuando Ingresos envía los datos a <code>POST /api/pacientes/import</code>. También podés cargar un CSV acá.</p>
      <p class="hint">Columnas: <code>dni, nombre, historia, cama, sector, pulsera, oxigeno, aislamiento, movilidad</code></p>
      <input type="file" id="csv" accept=".csv,text/csv"><div style="height:10px"></div><div id="c-e"></div></div>`;
    $('#csv').onchange = async (e) => {
      const txt = await e.target.files[0].text(); const lines = txt.split(/\r?\n/).filter(Boolean); const sep = lines[0].includes(';') ? ';' : ',';
      const norm = (h) => h.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); const cols = lines[0].split(sep).map(norm);
      const rows = lines.slice(1).map((l) => Object.fromEntries(l.split(sep).map((v, i) => [cols[i], v.trim()])));
      try { const r = await api('/pacientes/import', 'POST', { pacientes: rows }); $('#c-e').innerHTML = `<div class="ok">${r.importados} pacientes importados ✔</div>`; } catch (er) { $('#c-e').innerHTML = `<div class="err">${esc(er.message)}</div>`; }
    };
  }
}


/* ---------- Actualizaciones de la app (ventana flotante) ---------- */
const REPO = 'demarext-vorder/camilleros-juncal';
const Upd = {
  omitida: 0, abierta: false,
  async check() {
    if (!NATIVE || S.demo || S.perm || this.abierta) return;
    if (S.user && miActivo()) return; // no interrumpir un traslado activo con el aviso de actualización
    try {
      const P = plug('ApkUpdater');
      const cur = (await P.getVersion()).code;
      // La v2 se publica como pre-lanzamiento "v2-N" (N = número de compilación = versionCode).
      // No usa /releases/latest para no mezclarse con la v1 (apk-N), que sigue con su propio aviso.
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { headers: { Accept: 'application/vnd.github+json' } });
      if (!r.ok) return;
      let j = null, code = 0;
      for (const x of await r.json()) {
        const m = /^v2-(\d+)$/.exec(x.tag_name || ''); const n = m ? parseInt(m[1], 10) : 0;
        if (n > code && !x.draft && (x.assets || []).some((q) => /\.apk$/i.test(q.name))) { j = x; code = n; }
      }
      if (!j) return;
      const a = j.assets.find((x) => /\.apk$/i.test(x.name));
      const v = { code, version: j.name || j.tag_name, size: a.size, url: a.browser_download_url };
      if (v.code > cur && v.code !== this.omitida) this.mostrar(v);
    } catch { /* sin conexión o repo sin release: se reintenta luego */ }
  },
  mostrar(v) {
    this.abierta = true;
    const el = document.createElement('div'); el.id = 'upd'; el.className = 'upd';
    const mb = v.size ? ` · ${(v.size / 1048576).toFixed(1)} MB` : '';
    el.innerHTML = `<div class="upd-card"><div class="upd-ico">${ICON('bell')}</div><div class="upd-tx"><b>Nueva versión disponible</b><small>Camilleros Juncal ${esc(String(v.version).replace(/^Camilleros Juncal\s*/, ''))}${mb}</small></div>
      <div class="upd-bar" hidden><i></i></div><div class="upd-msg" hidden></div>
      <div class="upd-btns"><button class="btn big" id="upd-go">Actualizar ahora</button><button class="link" id="upd-later">Más tarde</button></div></div>`;
    document.body.appendChild(el);
    const cerrar = () => { el.remove(); this.abierta = false; };
    $('#upd-later', el).onclick = () => { this.omitida = v.code; cerrar(); };
    const go = $('#upd-go', el), bar = $('.upd-bar', el), msg = $('.upd-msg', el), P = plug('ApkUpdater');
    let bajado = false;
    const say = (t) => { msg.hidden = false; msg.textContent = t; };
    const instalar = async () => {
      const r = await P.install();
      if (r.permiso) { say('Habilitá “Permitir desde esta fuente” y volvé a la app; después tocá Instalar.'); go.disabled = false; go.textContent = 'Instalar'; }
      else say('Abriendo el instalador de Android…');
    };
    go.onclick = async () => {
      if (S.user && miActivo()) { say('Tenés un traslado activo: terminalo antes de actualizar.'); return; }
      go.disabled = true;
      try {
        if (!bajado) {
          bar.hidden = false; $('.upd-bar i', el).style.width = '0%'; go.textContent = 'Descargando…';
          let h = null;
          try { h = await P.addListener('progress', (e) => { $('.upd-bar i', el).style.width = e.pct + '%'; go.textContent = 'Descargando… ' + e.pct + '%'; }); } catch {}
          try { await P.download({ url: v.url }); } finally { try { h && h.remove(); } catch {} }
          bajado = true;
        }
        go.textContent = 'Instalar'; await instalar();
      } catch (e) { say('No se pudo actualizar: ' + (e.message || e)); go.disabled = false; go.textContent = bajado ? 'Instalar' : 'Reintentar'; }
    };
  },
};
setInterval(() => Upd.check(), 5 * 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) Upd.check(); });

/* ---------- Arranque ---------- */
setInterval(() => { if (S.user && !document.querySelector('.modal-bg')) cargar(); }, 20000);
(async () => {
  const q = new URLSearchParams(location.search);
  S.embed = q.get('embed') === '1';
  if (q.get('demo')) { await iniciarDemo(q.get('demo'), { keep: q.get('keep') === '1', nobots: S.embed }); render(); return; }
  if (!S.demo) S.token = await Sesion.cargar();
  if (S.token && (!NATIVE || S.server)) {
    try { S.user = await api('/me'); await iniciarSesion(); } catch { S.token = null; Sesion.borrar(); }
  }
  if (!S.token && !LS.get('cj_intro')) S.intro = true;
  if (NATIVE && !LS.get('cj_perm')) S.perm = true;
  setTimeout(() => Upd.check(), 3000);
  render();
})();
