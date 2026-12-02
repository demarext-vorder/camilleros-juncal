"""Genera la voz (español rioplatense, Piper 'Daniela') y video/narracion.js con las duraciones."""
import json, os, wave
M = os.environ.get('TTS_MODEL', '/tmp/tts/vits-piper-es_AR-daniela-high')
TXT = {
 'n0': 'Esta es Camilleros Juncal, la app que organiza en tiempo real los traslados de pacientes del sanatorio. El recorrido tiene cuatro pasos: el conmutador emite la orden, el camillero la acepta, escanea la pulsera del paciente, y lo entrega en el destino.',
 'n1': 'Paso uno. El conmutador busca al paciente por nombre, DNI o cama, elige el destino, marca la prioridad y lo que hace falta, como una camilla o un monitor, y emite el traslado.',
 'n2': 'Paso dos. Todos los camilleros que están de turno reciben el aviso al instante, con sonido y vibración, incluso con el teléfono bloqueado. El primero que toca "Me hago cargo" se queda con el traslado, y a los demás se les cierra el aviso.',
 'n3': 'Paso tres. Junto al paciente, el camillero escanea la pulsera, con código de barras o QR. La app verifica que sea la persona correcta antes de seguir.',
 'n4': 'Paso cuatro. Lo lleva al destino, agrega una nota si hace falta, por ejemplo que viaja con suero, y escanea el código QR del lugar para cerrar el traslado.',
 'n5': 'Mientras tanto, el conmutador ve todo en vivo: quién tomó el traslado, en qué paso va y cuánto tardó. Queda un historial completo, con la hora de cada paso y el camillero responsable.',
 'n6': 'Podés probarla ahora mismo: abrí la app y tocá "Probar demo". No necesita servidor y usa datos de ejemplo.',
}
from piper import PiperVoice, SynthesisConfig
P = f'{M}/es_AR-daniela-high.onnx'
voz = PiperVoice.load(P, config_path=P + '.json')
cfgv = SynthesisConfig(length_scale=1.08)
dur = {}
for k, t in TXT.items():
    with wave.open(f'video/audio/{k}.wav', 'wb') as w:
        voz.synthesize_wav(t, w, syn_config=cfgv)
    with wave.open(f'video/audio/{k}.wav') as r:
        dur[k] = round(r.getnframes() / r.getframerate(), 2)
    print(k, dur[k])
json.dump(TXT, open('video/narracion.json', 'w'), ensure_ascii=False, indent=1)
open('video/narracion.js', 'w').write('window.NARR_DUR=' + json.dumps(dur) + ';')
