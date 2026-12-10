// La devolución de Chapadmalal en el cierre del vendedor que se pega en el asistente (spec-devolucion §6). Sin IA real.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-dev-tg-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
const { db } = require('../src/db');
const caja = require('../src/caja');
const { crearHerramientasCarga } = require('../src/ia/herramientas-carga');
const { crearPropuestas } = require('../src/ia/propuestas');
const { crearConfirmacion } = require('../src/ia/confirmacion');
const A = require('../public/static/asistente-calculo');

caja.guardarPrecioBowl({ efectivo: 1000000, transferencia: 1000000, desde: '2020-01-01' });
const propuestas = crearPropuestas(db);
const carga = crearHerramientasCarga({ simularCierre: b => caja.procesarCierre(b, true), propuestas });
const proponer = datos => carga.ejecutar('proponer_cierre', datos, { canal: 'telegram', propuestasCreadas: [] });
const datos = { punto_venta_id: 3, fecha: '2025-01-01', tipo: 'trabajado', fondo_inicial: 0, bowls_efectivo: 8, bowls_transferencia: 2, gastos: 10000,
  efectivo_contado: 90000, devolucion: 20000, devolucion_medio: 'efectivo', devolucion_motivo: '50 % de mercadería' };

test('la propuesta muestra la devolución y las dos utilidades, y al confirmar se guarda', () => {
  const r = proponer(datos);
  assert.ok(r.propuesta_id, JSON.stringify(r));
  const lineas = Object.fromEntries(A.lineasResumen('cierre', r.resumen));
  assert.equal(lineas['Devolución de mercadería'], '$20.000,00 en efectivo: 50 % de mercadería');
  assert.equal(lineas['Utilidad antes de devoluciones'], '$90.000,00');
  assert.equal(lineas['Utilidad relativa'], '$110.000,00');
  assert.equal(lineas['Diferencia'], 'Sin diferencia');
  const c = crearConfirmacion(propuestas).confirmar(r.propuesta_id);
  assert.ok(!c.cuerpo.errores, JSON.stringify(c.cuerpo));
  assert.deepEqual({ ...db.prepare('SELECT devolucion, devolucion_medio FROM cierres_caja').get() }, { devolucion: 2000000, devolucion_medio: 'efectivo' });
});

test('sin devolución no aparecen esas líneas; sin medio o en otro carro se explica', () => {
  const sin = proponer({ ...datos, fecha: '2025-01-02', devolucion: undefined, devolucion_medio: undefined, devolucion_motivo: undefined, efectivo_contado: 70000 });
  assert.ok(!A.lineasResumen('cierre', sin.resumen).some(([e]) => /devoluci|Utilidad/i.test(e)));
  assert.match(proponer({ ...datos, fecha: '2025-01-03', devolucion_medio: undefined }).error.join(' '), /medio de pago/i);
  assert.match(proponer({ ...datos, fecha: '2025-01-03', punto_venta_id: 1 }).error.join(' '), /Chapadmalal/);
});

test('la herramienta ya no manda a cargar la devolución por el panel', () => {
  const d = carga.definiciones.find(x => x.name === 'proponer_cierre');
  assert.ok(!/NO se carga acá/.test(d.description));
  for (const k of ['devolucion', 'devolucion_medio', 'devolucion_motivo']) assert.ok(d.input_schema.properties[k], k);
});
