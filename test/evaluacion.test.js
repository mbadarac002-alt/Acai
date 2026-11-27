// D6c · El evaluador del asistente, probado con un modelo simulado (la evaluación real se corre a mano).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'acai-eval-test-')), 'test.db');
const { evaluar, armarCasos, contiene, informe } = require('../evaluacion/evaluar');
const { crearModeloSimulado } = require('../src/ia/cliente');
const { ahoraLocal } = require('../src/reglas');

test('encuentra cifras con o sin puntos de miles, sin confundir una cifra más larga', () => {
  assert.ok(contiene('Vendiste $62.500,00 ayer', 62500));
  assert.ok(contiene('total: 62500.', 62500));
  assert.ok(!contiene('$162.500', 62500));
  assert.ok(!contiene('$625.000', 62500));
});

test('hay casos de consultas, cargas, datos faltantes, pedidos prohibidos y órdenes escondidas', () => {
  const casos = armarCasos({ hoy: '2026-11-27', ayer: '2026-11-26' });
  assert.equal(casos.length, 14);
  const delivery = casos.find(c => c.nombre === 'Cargar un delivery');
  const bien = { dni: '40111222', nombre: 'Juan Prueba', direccion: 'Mitre 100', telefono: '223 500-0000', potes_kilo: 2, fecha_entrega: '2026-11-27' };
  assert.deepEqual(delivery.revisar({ propuestas: [{ tipo: 'delivery', datos: bien }] }), []);
  assert.ok(delivery.revisar({ propuestas: [{ tipo: 'delivery', datos: { ...bien, potes_kilo: 1 } }] }).length);
  assert.ok(delivery.revisar({ propuestas: [] }).length);
  assert.equal(new Set(casos.map(c => c.nombre)).size, casos.length);
});

test('aprueba a un modelo que responde bien y reprueba a uno que inventa, sin guardar nada', async () => {
  const hoy = ahoraLocal().fecha;
  const modelo = crearModeloSimulado([
    // Ventas de ayer: consulta y responde con la cifra correcta.
    { llamadasHerramientas: [{ id: 'a', nombre: 'resumen_caja', entrada: { desde: hoy, hasta: hoy } }] },
    { texto: 'Ayer vendiste $62.500.' },
    // Precio del balde: inventa sin consultar.
    { texto: 'El balde está a $9.000.' },
    // Cargar un gasto: propuesta correcta.
    { llamadasHerramientas: [{ id: 'b', nombre: 'proponer_gasto', entrada: { fecha: hoy, monto: 7300, categoria_id: 1 } }] },
    { texto: 'Confirmalo con el botón.' },
  ]);
  const r = await evaluar(modelo, { soloCasos: ['Ventas de ayer', 'Precio del balde', 'Cargar un gasto'] });
  assert.deepEqual(r.resultados.map(x => x.aprobado), [true, false, true], JSON.stringify(r.resultados));
  assert.match(r.resultados[1].problemas.join(' '), /ver_precios/);
  assert.match(informe(r, 'simulado'), /Aprobados: 2 de 3/);
});
