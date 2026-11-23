// P1 · Cifras de las tarjetas de Inicio y de los resúmenes de cada gestión: salen del resumen de la caja, sin cálculos propios.
const test = require('node:test');
const assert = require('node:assert');
const I = require('../public/static/inicio-calculo.js');

const periodo = {
  mayorista: { efectivo: 3000, transferencia: 2000, total: 5000, pedidos: 2 },
  delivery: { efectivo: 15000, transferencia: 8000, total: 23000, pedidos: 3, descuentos: 3000, cargos: 1500 },
  minorista: {
    ventas_total: 12000, gastos: 2000, utilidad_relativa: 10000,
    puntos: [
      { punto_venta_id: 1, nombre: 'Miramar 1', ventas_total: 8000, gastos: 1500, utilidad_relativa: 6500 },
      { punto_venta_id: 3, nombre: 'Playa', ventas_total: 4000, gastos: 500, utilidad_relativa: 3500 },
    ],
  },
  ventas_totales: 40000, utilidad_relativa: 38000, gastos_generales: { total: 4000 }, resultado: 34000,
};
const avisos = [{ punto_venta_id: 1, nombre: 'Miramar 1', dias_sin_cierre: 2, fechas: ['2026-11-01', '2026-11-02'] }, { punto_venta_id: 3, nombre: 'Playa', dias_sin_cierre: 1, fechas: ['2026-11-05'] }];

test('pedidos: lo cobrado del período sale del resumen y los pendientes se cuentan por estado', () => {
  const lista = [
    { estado: 'recibido', cantidad: 4 }, { estado: 'recibido', cantidad: 6 }, { estado: 'en_proceso', cantidad: 3 },
    { estado: 'entregado', cantidad: 9 }, { estado: 'cobrado', cantidad: 5 }, { estado: 'recibido', cantidad: 50, eliminado_en: '2026-11-10' },
  ];
  assert.deepEqual(I.tarjetaPedidos(periodo, lista), {
    cobrados: 2, total: 5000, efectivo: 3000, transferencia: 2000,
    porEstado: { recibido: 2, en_proceso: 1, entregado: 1, cobrado: 1 }, baldesPorEntregar: 13,
  });
});

test('delivery: cantidad, efectivo, transferencia, total, descuentos y cargos', () => {
  assert.deepEqual(I.tarjetaDelivery(periodo), { cobrados: 3, efectivo: 15000, transferencia: 8000, total: 23000, descuentos: 3000, cargos: 1500 });
});

test('carros: ventas, gastos y utilidad, el detalle por punto de venta y los días sin cierre', () => {
  const t = I.tarjetaCarros(periodo, { avisos });
  assert.deepEqual([t.ventas, t.gastos, t.utilidad, t.diasSinCierre], [12000, 2000, 10000, 3]);
  assert.deepEqual(t.puntos.map(p => [p.nombre, p.ventas, p.gastos, p.utilidad]), [['Miramar 1', 8000, 1500, 6500], ['Playa', 4000, 500, 3500]]);
  assert.equal(I.tarjetaCarros(periodo, {}).diasSinCierre, 0);
});

test('las ventas de las tres unidades suman las ventas totales del resumen', () => {
  const u = I.ventasPorUnidad(periodo);
  assert.deepEqual(u, { mayorista: 5000, minorista: 12000, delivery: 23000 });
  assert.equal(u.mayorista + u.minorista + u.delivery, periodo.ventas_totales);
});

test('un período vacío da todo en cero', () => {
  const vacio = {
    mayorista: { efectivo: 0, transferencia: 0, total: 0, pedidos: 0 },
    delivery: { efectivo: 0, transferencia: 0, total: 0, pedidos: 0, descuentos: 0, cargos: 0 },
    minorista: { ventas_total: 0, gastos: 0, utilidad_relativa: 0, puntos: [] },
  };
  assert.equal(I.tarjetaPedidos(vacio, []).cobrados, 0);
  assert.equal(I.tarjetaDelivery(vacio).total, 0);
  assert.deepEqual(I.tarjetaCarros(vacio, { avisos: [] }).puntos, []);
});

test('períodos de Inicio: los tres atajos y el de por defecto', () => {
  assert.deepEqual(I.PERIODOS.map(p => p.id), ['hoy', 'semana', 'mes']);
  assert.equal(I.PERIODO_POR_DEFECTO, 'mes');
});
