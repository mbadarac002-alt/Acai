// D7 · Integración del delivery con el resumen de caja (spec 10.3 RD-7 y 10.5).
// Ejemplos: pote de ½ kilo $6.000 y pote de 1 kilo $11.000 (el pedido de ejemplo es de $23.000);
// bowl $4.000 en efectivo y $4.500 por transferencia.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-delivery-resumen-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
const app = require('../src/server');
const { db } = require('../src/db');
const { calcularResultado } = require('../src/caja-reglas');

let base, server;
const auth = 'Basic ' + Buffer.from('admin:admin').toString('base64');
const adm = (url, method = 'GET', body) => fetch(base + '/api/admin' + url, { method, headers: { 'Content-Type': 'application/json', Authorization: auth }, body: body && JSON.stringify(body) });
const post = (url, body) => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
test.before(async () => {
  await new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); });
  await adm('/config', 'PUT', {
    precio_balde: 1000, umbral_baldes: 0, descuento_pct: 0, hora_corte: '12:00', email_propietario: 'dueno@example.com',
    precio_bowl_efectivo: 4000, precio_bowl_transferencia: 4500, precio_bowl_desde: '2020-01-01', precio_pote_medio: 6000, precio_pote_kilo: 11000,
  });
});
test.after(() => { server.close(); });

const resumen = async (desde, hasta, agrupar = 'total') => {
  const r = await adm(`/caja/resumen?desde=${desde}&hasta=${hasta}&agrupar=${agrupar}`);
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
  return r.json();
};
const total = async (desde, hasta) => (await resumen(desde, hasta)).periodos[0];

// Pedido de delivery cobrado en una fecha (el cobro se fecha a mano para controlar el día).
let dniSeq = 50000000;
async function delivery({ over = {}, pago = { pago_efectivo: 23000 }, cobrado = '2025-02-10 11:30', estado = 'cobrado' } = {}) {
  const r = await adm('/delivery/pedidos', 'POST', {
    dni: String(dniSeq++), nombre: 'Ana Pérez', direccion: 'Calle 1', telefono: '11 5555-1234', potes_medio: 2, potes_kilo: 1, fecha_entrega: '2026-11-20', ...over,
  });
  assert.equal(r.status, 201, JSON.stringify(await r.clone().json()));
  const p = await r.json();
  if (estado === 'cobrado') {
    const c = await adm('/delivery/pedidos/' + p.id, 'PATCH', { estado: 'cobrado', ...pago });
    assert.equal(c.status, 200, JSON.stringify(await c.clone().json()));
    db.prepare('UPDATE pedidos_delivery SET fecha_cobro = ? WHERE id = ?').run(cobrado, p.id);
  } else if (estado !== 'recibido') {
    await adm('/delivery/pedidos/' + p.id, 'PATCH', { estado });
  }
  return p;
}
const ceros = { efectivo: 0, transferencia: 0, total: 0, pedidos: 0, descuentos: 0, cargos: 0 };

// ---- Regla pura ----
test('calcularResultado suma las ventas de delivery; sin ellas el resultado es el de siempre', () => {
  assert.deepEqual(calcularResultado({ ventasMayorista: 500000, ventasMinorista: 1200000, gastosPuntosVenta: 200000, gastosGenerales: 400000 }),
    { ventasTotales: 1700000, utilidadRelativa: 1500000, resultado: 1100000 });
  assert.deepEqual(calcularResultado({ ventasMayorista: 500000, ventasMinorista: 1200000, ventasDelivery: 2300000, gastosPuntosVenta: 200000, gastosGenerales: 400000 }),
    { ventasTotales: 4000000, utilidadRelativa: 3800000, resultado: 3400000 });
});

// ---- Sin delivery ----
test('un rango sin pedidos de delivery trae el bloque delivery en ceros', async () => {
  const p = await total('2025-01-01', '2025-01-31');
  assert.deepEqual(p.delivery, ceros);
  assert.equal(p.ventas_totales, 0);
  assert.equal(p.resultado, 0);
});

// ---- Ventas de delivery ----
test('un pedido de $23.000 cobrado en efectivo suma efectivo 23.000, total 23.000 y 1 pedido', async () => {
  await delivery({ cobrado: '2025-02-10 11:30' });
  const p = await total('2025-02-10', '2025-02-10');
  assert.deepEqual(p.delivery, { ...ceros, efectivo: 23000, total: 23000, pedidos: 1 });
  assert.equal(p.ventas_totales, 23000);
  assert.deepEqual([p.mayorista.total, p.minorista.ventas_total], [0, 0]);
});

test('combinación de cobro: 15.000 en efectivo y 8.000 por transferencia', async () => {
  await delivery({ pago: { pago_efectivo: 15000, pago_transferencia: 8000 }, cobrado: '2025-03-10 09:00' });
  const p = await total('2025-03-10', '2025-03-10');
  assert.deepEqual(p.delivery, { ...ceros, efectivo: 15000, transferencia: 8000, total: 23000, pedidos: 1 });
});

test('un descuento de $3.000 cobrado por transferencia suma transferencia 20.000 y descuentos 3.000', async () => {
  await delivery({ over: { ajuste_tipo: 'descuento', ajuste_monto: 3000, ajuste_motivo: 'familiar' }, pago: { pago_transferencia: 20000 }, cobrado: '2025-04-10 10:00' });
  const p = await total('2025-04-10', '2025-04-10');
  assert.deepEqual(p.delivery, { ...ceros, transferencia: 20000, total: 20000, pedidos: 1, descuentos: 3000 });
  assert.equal(p.ventas_totales, 20000);
});

test('un cargo de $2.000 cobrado en efectivo suma el total con el cargo y cargos 2.000', async () => {
  await delivery({ over: { ajuste_tipo: 'cargo', ajuste_monto: 2000, ajuste_motivo: 'distancia' }, pago: { pago_efectivo: 25000 }, cobrado: '2025-05-10 10:00' });
  const p = await total('2025-05-10', '2025-05-10');
  assert.deepEqual(p.delivery, { ...ceros, efectivo: 25000, total: 25000, pedidos: 1, cargos: 2000 });
});

test('un pedido regalado (total 0) cuenta como una venta de $0: suma 1 pedido y su subtotal en descuentos', async () => {
  await delivery({ over: { ajuste_tipo: 'descuento', ajuste_monto: 23000, ajuste_motivo: 'regalo' }, pago: {}, cobrado: '2025-06-10 10:00' });
  const p = await total('2025-06-10', '2025-06-10');
  assert.deepEqual(p.delivery, { ...ceros, pedidos: 1, descuentos: 23000 });
  assert.equal(p.ventas_totales, 0);
});

test('los montos con centavos se suman sin errores de redondeo', async () => {
  await delivery({ over: { ajuste_tipo: 'descuento', ajuste_monto: 20000, ajuste_motivo: 'x' }, pago: { pago_efectivo: 1200.1, pago_transferencia: 1799.9 }, cobrado: '2025-07-10 10:00' });
  await delivery({ over: { ajuste_tipo: 'descuento', ajuste_monto: 20000, ajuste_motivo: 'x' }, pago: { pago_efectivo: 300.2, pago_transferencia: 2699.8 }, cobrado: '2025-07-10 12:00' });
  const p = await total('2025-07-10', '2025-07-10');
  assert.deepEqual([p.delivery.efectivo, p.delivery.transferencia, p.delivery.total, p.delivery.pedidos], [1500.3, 4499.7, 6000, 2]);
});

// ---- Fecha del cobro ----
test('la venta cuenta el día del cobro, no el de la entrega; el rango incluye todo el día', async () => {
  // cobrado el viernes 12, entregado el lunes 15
  await delivery({ over: { fecha_entrega: '2025-09-15' }, cobrado: '2025-09-12 18:00' });
  assert.equal((await total('2025-09-15', '2025-09-15')).delivery.pedidos, 0, 'el día de la entrega no aparece');
  assert.equal((await total('2025-09-12', '2025-09-12')).delivery.total, 23000);
  await delivery({ cobrado: '2025-09-20 23:59' });
  await delivery({ cobrado: '2025-09-21 00:00' });
  assert.equal((await total('2025-09-20', '2025-09-20')).delivery.pedidos, 1);
  assert.equal((await total('2025-09-20', '2025-09-21')).delivery.pedidos, 2);
});

test('si se corrige el cobro de efectivo a transferencia, el monto cambia de columna y el total no cambia', async () => {
  const p = await delivery({ cobrado: '2025-10-05 10:00' });
  assert.deepEqual([(await total('2025-10-05', '2025-10-05')).delivery.efectivo, (await total('2025-10-05', '2025-10-05')).delivery.transferencia], [23000, 0]);
  assert.equal((await adm(`/delivery/pedidos/${p.id}/cobro`, 'PATCH', { pago_transferencia: 23000 })).status, 200);
  const d = (await total('2025-10-05', '2025-10-05')).delivery;
  assert.deepEqual([d.efectivo, d.transferencia, d.total], [0, 23000, 23000]);
});

test('no suman los pedidos recibidos, entregados sin cobrar ni los eliminados (aunque estuvieran cobrados)', async () => {
  await delivery({ estado: 'recibido' });
  await delivery({ estado: 'entregado' });
  const eliminado = await delivery({ cobrado: '2025-11-05 10:00' });
  assert.equal((await total('2025-11-05', '2025-11-05')).delivery.total, 23000);
  await adm('/delivery/pedidos/' + eliminado.id, 'DELETE', { motivo: 'error' });
  assert.deepEqual((await total('2025-11-05', '2025-11-05')).delivery, ceros);
  // los no cobrados no tienen fecha de cobro: no entran en ningún rango
  assert.equal((await total('2000-01-01', '2000-12-31')).delivery.pedidos, 0);
});

// ---- Resultado con las tres unidades ----
test('ejemplo del spec: mayorista 5.000 + minorista 12.000 + delivery 23.000 − gastos 2.000 − generales 4.000 = 34.000', async () => {
  // mayorista: un pedido de 5 baldes ($5.000) cobrado el 10/12/2025
  const id = (await (await post('/api/pedidos', { nombre: 'Luis Gómez', dni: '28999111', direccion: 'Calle 1', telefono: '11 4444-0000', cantidad: 5 })).json()).pedido_id;
  await adm('/pedidos/' + id, 'PATCH', { estado: 'cobrado', pago_efectivo: 3000, pago_transferencia: 2000 });
  db.prepare('UPDATE pedidos SET fecha_cobro = ? WHERE id = ?').run('2025-12-10 10:00', id);
  // minorista: 3 bowls en efectivo ($12.000) y $2.000 de gastos
  assert.equal((await adm('/caja/cierres', 'POST', { punto_venta_id: 1, fecha: '2025-12-10', tipo: 'trabajado', fondo_inicial: 0, bowls_efectivo: 3, bowls_transferencia: 0, gastos: 2000, efectivo_contado: 10000 })).status, 201);
  // delivery: $23.000 en efectivo
  await delivery({ cobrado: '2025-12-10 12:00' });
  // gastos generales: $4.000
  assert.equal((await adm('/caja/gastos', 'POST', { fecha: '2025-12-15', monto: 4000, categoria_id: 4 })).status, 201);

  const p = await total('2025-12-01', '2025-12-31');
  assert.equal(p.mayorista.total, 5000);
  assert.equal(p.minorista.ventas_total, 12000);
  assert.equal(p.delivery.total, 23000);
  assert.equal(p.ventas_totales, 40000);
  assert.equal(p.gastos_puntos_venta, 2000);
  assert.equal(p.utilidad_relativa, 38000);
  assert.equal(p.gastos_generales.total, 4000);
  assert.equal(p.resultado, 34000);
  // utilidades por unidad: 5.000 + 10.000 + 23.000 = 38.000 (la tabla "por unidad" de la pantalla)
  assert.equal(p.mayorista.total + p.minorista.utilidad_relativa + p.delivery.total, p.utilidad_relativa);
});

test('agrupado por día, semana y mes: la suma de las ventas de delivery y de las ventas totales es igual al total del rango', async () => {
  const t = await total('2025-12-01', '2025-12-31');
  const centavos = n => Math.round(n * 100);
  for (const agrupar of ['dia', 'semana', 'mes']) {
    const { periodos } = await resumen('2025-12-01', '2025-12-31', agrupar);
    assert.equal(periodos.reduce((s, p) => s + centavos(p.delivery.total), 0), centavos(t.delivery.total), `${agrupar}: delivery`);
    assert.equal(periodos.reduce((s, p) => s + centavos(p.ventas_totales), 0), centavos(t.ventas_totales), `${agrupar}: ventas totales`);
    assert.equal(periodos.reduce((s, p) => s + centavos(p.resultado), 0), centavos(t.resultado), `${agrupar}: resultado`);
    assert.equal(periodos.reduce((s, p) => s + p.delivery.pedidos, 0), t.delivery.pedidos, `${agrupar}: pedidos`);
  }
  const dias = (await resumen('2025-12-01', '2025-12-31', 'dia')).periodos;
  assert.equal(dias.find(p => p.periodo === '2025-12-10').delivery.total, 23000);
});

test('el resumen con delivery sigue requiriendo autenticación', async () => {
  assert.equal((await fetch(base + '/api/admin/caja/resumen?desde=2025-01-01&hasta=2025-01-31')).status, 401);
});
