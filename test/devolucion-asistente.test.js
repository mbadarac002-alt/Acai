// D4 · El asistente informa la devolución con las mismas cifras que el panel, y no la carga (spec-devolucion §4 y §6).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { crearHerramientasLectura } = require('../src/ia/herramientas-lectura');

test('listar_cierres incluye la devolución, su medio, motivo y las dos utilidades', () => {
  const cierre = { id: 1, punto_venta: 'Chapadmalal', fecha: '2025-01-01', tipo: 'trabajado', motivo: '', ventas: 100000, gastos: 10000,
    devolucion: 20000, devolucion_medio: 'efectivo', devolucion_motivo: '50 % de mercadería', utilidad_antes_devoluciones: 90000, utilidad_relativa: 110000,
    efectivo_esperado: 90000, efectivo_contado: 90000, diferencia: 0, nota_diferencia: '' };
  const h = crearHerramientasLectura({ listarCierres: () => ({ status: 200, cuerpo: [cierre] }) });
  const salida = JSON.stringify(h.ejecutar('listar_cierres', {}));
  for (const k of ['devolucion', 'devolucion_medio', 'devolucion_motivo', 'utilidad_antes_devoluciones', 'utilidad_relativa']) assert.ok(salida.includes(`"${k}"`), k);
});

test('la documentación de la API describe los campos nuevos', () => {
  const spec = require('../src/openapi');
  const s = spec.components.schemas;
  for (const k of ['devolucion', 'devolucion_medio', 'devolucion_motivo']) {
    assert.ok(s.CierreEntrada.properties[k], 'entrada ' + k);
    assert.ok(s.Cierre.properties[k], 'salida ' + k);
  }
  assert.ok(s.Cierre.properties.utilidad_antes_devoluciones);
  assert.ok(s.PeriodoResumen.properties.devoluciones && s.PeriodoResumen.properties.utilidad_antes_devoluciones);
});
