#!/usr/bin/env python3
"""
Pruebas de interfaz en navegador real (Playwright + Chromium). NO corren en el CI: se ejecutan a mano.
  pip install playwright && playwright install chromium
  python3 tests/e2e/ui_e2e.py
Levanta su propio servidor en modo demo (datos ficticios) y verifica: modo demo completo, alerta sin duplicados,
corte y reconexión con cola de mensajes. Sale con código != 0 si algo falla.
"""
import json, os, subprocess, sys, time, tempfile, urllib.request
from playwright.sync_api import sync_playwright

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
PUERTO = 38400 + os.getpid() % 500
B = f'http://127.0.0.1:{PUERTO}'
ENV = {**os.environ, 'MODO': 'demo', 'PORT': str(PUERTO), 'DB_FILE': os.path.join(tempfile.mkdtemp(), 'e2e.db'), 'BACKUP_DIR': ''}
resultados = []

def ok(nombre, cond, extra=''):
    resultados.append((nombre, bool(cond))); print(('OK   ' if cond else 'FALLA'), nombre, extra)

def arrancar():
    p = subprocess.Popen(['node', 'server.js'], cwd=os.path.join(RAIZ, 'server'), env=ENV, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(60):
        try: urllib.request.urlopen(B + '/api/health'); return p
        except Exception: time.sleep(0.2)
    raise SystemExit('el servidor no arrancó')

def api(path, m='GET', tok=None, body=None):
    r = urllib.request.Request(B + '/api' + path, method=m, data=json.dumps(body).encode() if body is not None else None,
                               headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + tok} if tok else {})})
    return json.loads(urllib.request.urlopen(r).read() or b'null')
login = lambda u, p: api('/login', 'POST', body={'usuario': u, 'pin': p})['token']
estado_conn = "(()=>{const e=document.getElementById('conn');return e?e.innerText:'?'})()"

srv = arrancar()
try:
    with sync_playwright() as p:
        br = p.chromium.launch(args=['--no-sandbox'])
        errs = []
        def pagina(ancho=390, alto=844):
            pg = br.new_page(viewport={'width': ancho, 'height': alto}, has_touch=True)
            pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
            return pg

        # 1) Modo demo completo: camillero acepta, escanea pulsera y destino y finaliza
        pg = pagina(); pg.goto(B); pg.wait_for_selector('.intro')
        for _ in range(3): pg.click('#i-next'); pg.wait_for_timeout(300)
        pg.wait_for_selector('#i-demo'); pg.click('#i-demo'); pg.click('#d-cam')
        pg.wait_for_selector('.alert-bg', timeout=15000); pg.click('#al-ok'); pg.wait_for_selector('#scan-pac')
        pg.click('#scan-pac'); pg.wait_for_selector('#scan-dest', timeout=8000)
        pg.click('#scan-dest'); pg.wait_for_selector('.done-card', timeout=8000)
        ok('demo: camillero completa el circuito (alerta → pulsera → destino → finalizado)', True)
        # demo conmutador: emite y el bot "Lucía" acepta
        pg2 = pagina(1100, 800); pg2.goto(B + '/?demo=conmutador'); pg2.wait_for_selector('#q')
        pg2.fill('#q', 'sosa'); pg2.click('.pick'); pg2.select_option('#dest', label='Tomografía'); pg2.click('#emitir')
        pg2.wait_for_timeout(9000)
        ok('demo: el conmutador emite y el camillero simulado acepta', any(('Aceptado' in t or 'En traslado' in t) for t in pg2.locator('.pill').all_inner_texts()))
        pg.close(); pg2.close()

        # 2) Alerta sin duplicados (servidor real)
        cm, c1 = login('conmutador', '1234'), login('carlos', '1111')
        api('/turno', 'POST', c1, {'en_turno': True})
        L = {l['nombre']: l for l in api('/lugares', tok=cm)}; pac = api('/pacientes?q=Sosa', tok=cm)[0]
        pg = pagina(); pg.goto(B); pg.wait_for_timeout(500); pg.click('text=Saltar'); pg.fill('#u', 'carlos'); pg.fill('#p', '1111'); pg.click('#go'); pg.wait_for_timeout(1500)
        t = api('/traslados', 'POST', cm, {'paciente_id': pac['id'], 'destino_id': L['Tomografía']['id']})
        pg.wait_for_selector('.alert-bg', timeout=6000); pg.click('#al-no'); pg.wait_for_timeout(300)
        cid = [u for u in api('/equipo', tok=cm) if u['nombre'].startswith('Carlos')][0]['id']
        api(f"/traslados/{t['id']}/asignar", 'POST', cm, {'camillero_id': cid}); api(f"/traslados/{t['id']}/asignar", 'POST', cm, {'camillero_id': None}); pg.wait_for_timeout(1200)   # el servidor reenvía 'nueva'
        ok('notificación duplicada: la misma alerta no vuelve a sonar', pg.locator('.alert-bg').count() == 0)

        # 3) Corte de conexión: cola de mensajes y reconexión automática
        api(f"/traslados/{t['id']}/aceptar", 'POST', c1, {}); pg.reload(); pg.wait_for_timeout(1800)
        ok('con conexión: estado "conectado"', 'conectado' in pg.evaluate(estado_conn))
        srv.terminate(); srv.wait(); time.sleep(3)
        ok('sin servidor: la app lo informa', 'sin conexión' in pg.evaluate(estado_conn))
        if not pg.query_selector('#msg-btn'): pg.click('text=Mi traslado'); pg.wait_for_timeout(400)
        pg.click('#msg-btn'); pg.wait_for_timeout(400); pg.fill('#msg-t', 'Ascensor ocupado'); pg.click('#msg-ok'); pg.wait_for_timeout(500)
        ok('sin servidor: el mensaje queda en cola local', pg.evaluate("JSON.parse(localStorage.getItem('cj_cola')||'[]').length") == 1)
        srv = arrancar(); time.sleep(12)
        ok('al volver el servidor: se reconecta sola y vacía la cola', 'conectado' in pg.evaluate(estado_conn) and pg.evaluate("JSON.parse(localStorage.getItem('cj_cola')||'[]').length") == 0)
        ok('el mensaje llegó al servidor', any('Ascensor' in m['texto'] for m in api('/mensajes', tok=login('conmutador', '1234'))))
        ok('sin errores de consola ni de CSP', not [e for e in errs if 'Failed to load resource' not in e and 'WebSocket' not in e and 'ERR_CONNECTION' not in e], str(errs[:3]))
        br.close()
finally:
    srv.terminate()
fallas = [n for n, c in resultados if not c]
print(f'\n{len(resultados) - len(fallas)}/{len(resultados)} verificaciones correctas'); sys.exit(1 if fallas else 0)
