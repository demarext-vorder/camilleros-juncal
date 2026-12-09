'use strict';
const cfg = require('./config');

/** Datos iniciales. Los datos ficticios existen SOLO en modo demo; en modo real se crea únicamente un admin. */
module.exports = function sembrar(db, seg, log) {
  if (db.prepare('SELECT COUNT(*) c FROM usuarios').get().c > 0) return;
  if (cfg.MODO !== 'demo') {
    let pin = cfg.ADMIN_PIN, generado = false;
    if (pin) { const e = seg.validarPin(pin); if (e) throw new Error(`ADMIN_PIN no válido: ${e}`); }
    else { pin = String(100000 + Math.floor(Math.random() * 900000)); generado = true; }
    seg.crearUsuario('admin', 'Administrador', 'admin', pin);
    seg.audit('ADMIN_INICIAL_CREADO', null, 'primer arranque');
    log(generado ? `Usuario admin creado. PIN inicial (se muestra una sola vez, cambialo): ${pin}` : 'Usuario admin creado con ADMIN_PIN.');
    return;
  }
  log('MODO DEMO: datos ficticios y PIN de ejemplo. No usar con pacientes reales.');
  seg.crearUsuario('admin', 'Administrador', 'admin', '1234');
  seg.crearUsuario('conmutador', 'Conmutador', 'conmutador', '1234');
  for (const [u, n] of [['carlos', 'Carlos Méndez'], ['lucia', 'Lucía Fernández'], ['marcos', 'Marcos Giménez']]) seg.crearUsuario(u, n, 'camillero', '1111');
  const L = db.prepare('INSERT INTO lugares (codigo,nombre,sector) VALUES (?,?,?)');
  [['LUG-RX01', 'Rayos X', 'Diagnóstico'], ['LUG-TC01', 'Tomografía', 'Diagnóstico'], ['LUG-RM01', 'Resonancia', 'Diagnóstico'],
    ['LUG-QX01', 'Quirófano 1', 'Quirófano'], ['LUG-QX02', 'Quirófano 2', 'Quirófano'], ['LUG-LAB1', 'Laboratorio', 'Diagnóstico'],
    ['LUG-HEM1', 'Hemodinamia', 'Cardiología'], ['LUG-UTI1', 'Terapia Intensiva', 'UTI'], ['LUG-GUA1', 'Guardia', 'Emergencias'],
    ['LUG-INT2', 'Internación 2° piso', 'Internación'], ['LUG-INT3', 'Internación 3° piso', 'Internación'], ['LUG-END1', 'Endoscopía', 'Diagnóstico']].forEach((l) => L.run(...l));
  const P = db.prepare('INSERT INTO pacientes (dni,historia,nombre,cama,sector,pulsera,aislamiento,oxigeno,movilidad,actualizado) VALUES (?,?,?,?,?,?,?,?,?,?)');
  [['20345678', 'HC-10231', 'González, María Elena', '304-A', 'Internación 3° piso', '2034567801', 0, 1, 'camilla'],
    ['14876543', 'HC-10244', 'Pereyra, Roberto', '212-B', 'Internación 2° piso', '1487654301', 0, 0, 'silla'],
    ['31222444', 'HC-10250', 'Sosa, Valentina', 'UTI-04', 'Terapia Intensiva', '3122244401', 1, 1, 'camilla'],
    ['9876543', 'HC-10262', 'Rodríguez, Hugo Alberto', '306-A', 'Internación 3° piso', '987654301', 0, 0, 'camilla'],
    ['27111222', 'HC-10270', 'Acosta, Lidia', 'GUA-02', 'Guardia', '2711122201', 0, 0, 'silla'],
    ['36555111', 'HC-10281', 'Benítez, Tomás', '215-A', 'Internación 2° piso', '3655511101', 0, 0, 'camilla'],
    ['12345600', 'HC-10290', 'Molina, Carmen', '301-B', 'Internación 3° piso', '1234560001', 1, 0, 'camilla'],
    ['40100200', 'HC-10295', 'Ledesma, Julián', 'GUA-05', 'Guardia', '4010020001', 0, 0, 'camilla']].forEach((p) => P.run(...p, seg.ahora()));
};
