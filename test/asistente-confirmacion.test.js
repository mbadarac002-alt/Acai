// C3 · Confirmar y cancelar propuestas del asistente (P1 y RA-2): solo el botón de la aplicación guarda, una sola vez,
// con exactamente lo que se mostró y con las mismas validaciones del panel.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-asistente-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
const app = require('../src/server');
const { db } = require('../src/db');
const { crearPropuestas } = require('../src/ia/propuestas');
const { propuestas } = require('../src/ia');

let base, server;
const auth = 'Basic ' + Buffer.from('admin:admin').toString('base64');
const adm = (url, method = 'GET', body) => fetch(base + '/api/admin' + url, { method, headers: { 'Content-Type': 'application/json', Authorization: auth }, body: body && JSON.stringify(body) });
const cfgBase = { precio_balde: 1000, umbral_baldes: 10, descuento_pct: 15, hora_corte: '12:00', email_propietario: 'dueno@example.com' };
test.before(async () => {
  await new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); });
  await adm('/config', 'PUT', { ...cfgBase, precio_bowl_efectivo: 2000, precio_bowl_transferencia: 2000, precio_bowl_desde: '2026-01-01', precio_pote_medio: 6000, precio_pote_kilo: 11000 });
});
test.after(() => { server.close(); });

const contar = (t) => db.prepare('SELECT COUNT(*) n FROM ' + t).get().n;
const datosGasto = { fecha: '2026-11-10', monto: 5000, categoria_id: 1, nota: 'bolsas' };
const datosCierre = { punto_venta_id: 1, fecha: '2026-11-10', tipo: 'trabajado', fondo_inicial: 0, bowls_efectivo: 1, bowls_transferencia: 1, gastos: 0, efectivo_contado: 2000 };
const datosDelivery = { dni: '30123456', nombre: 'Ana Pérez', direccion: 'Calle 1 123', telefono: '11 5555-1234', potes_medio: 2, potes_kilo: 1, fecha_entrega: '2026-11-20' };
const proponer = (tipo, datos, canal = 'panel') => propuestas.crear({ tipo, datos, resumen: { simulado: true }, canal });
const confirmar = (id, body) => adm(`/asistente/propuestas/${id}/confirmar`, 'POST', body);
const cancelar = (id) => adm(`/asistente/propuestas/${id}/cancelar`, 'POST');

test('confirmar un gasto: lo guarda con las mismas reglas, marca la propuesta y deja registro de actividad', async () => {
  const p = proponer('gasto', datosGasto, 'telegram');
  const r = await confirmar(p.id);
  assert.equal(r.status, 201);
  const cuerpo = await r.json();
  assert.equal(cuerpo.propuesta.estado, 'confirmada');
  assert.equal(cuerpo.creado.monto, 5000);
  assert.equal(db.prepare('SELECT monto FROM gastos_generales WHERE id = ?').get(cuerpo.creado.id).monto, 500000);
  assert.equal(propuestas.obtener(p.id).referencia, cuerpo.creado.id);
  const act = propuestas.listarActividad()[0];
  assert.deepEqual([act.canal, act.accion, act.resultado], ['telegram', 'gasto_confirmado', 'ok']);
  assert.deepEqual(act.referencia, { tipo: 'gasto', id: cuerpo.creado.id });
});

test('confirmar dos veces: la segunda da 409 y no duplica el dato', async () => {
  const p = proponer('gasto', datosGasto);
  assert.equal((await confirmar(p.id)).status, 201);
  const antes = contar('gastos_generales');
  const r = await confirmar(p.id);
  assert.equal(r.status, 409);
  assert.equal(contar('gastos_generales'), antes);
});

test('confirma lo propuesto, no lo que venga en el pedido de confirmación', async () => {
  const p = proponer('gasto', datosGasto);
  const r = await confirmar(p.id, { monto: 999999, categoria_id: 3 });
  const { creado } = await r.json();
  assert.equal(creado.monto, 5000);
  assert.equal(creado.categoria_id, 1);
});

test('cancelar: no guarda nada, y después ya no se puede confirmar (409)', async () => {
  const p = proponer('gasto', datosGasto);
  const antes = contar('gastos_generales');
  const r = await cancelar(p.id);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).propuesta.estado, 'cancelada');
  assert.equal((await confirmar(p.id)).status, 409);
  assert.equal(contar('gastos_generales'), antes);
  assert.equal(propuestas.listarActividad()[0].resultado, 'cancelado');
});

test('una propuesta vencida da 410 y no guarda nada', async () => {
  const vieja = crearPropuestas(db, { ahora: () => new Date(Date.now() - 60 * 60000) });
  const p = vieja.crear({ tipo: 'gasto', datos: datosGasto, resumen: {}, canal: 'panel' });
  const antes = contar('gastos_generales');
  const r = await confirmar(p.id);
  assert.equal(r.status, 410);
  assert.equal(contar('gastos_generales'), antes);
  assert.equal((await cancelar(p.id)).status, 410);
});

test('una propuesta que no existe da 404', async () => {
  assert.equal((await confirmar('no-existe')).status, 404);
  assert.equal((await cancelar('no-existe')).status, 404);
  assert.equal((await adm('/asistente/propuestas/no-existe')).status, 404);
});

test('confirmar un cierre guarda lo mismo que se mostró al simular', async () => {
  const simulado = await (await adm('/caja/cierres?simular=1', 'POST', datosCierre)).json();
  const p = proponer('cierre', datosCierre);
  const r = await confirmar(p.id);
  assert.equal(r.status, 201);
  const { creado } = await r.json();
  for (const k of ['punto_venta', 'fecha', 'ingresos_efectivo', 'efectivo_esperado', 'diferencia', 'ventas']) assert.equal(creado[k], simulado[k], k);
  assert.equal(propuestas.listarActividad()[0].accion, 'cierre_confirmado');
});

test('confirmar un pedido de delivery lo guarda con su cliente', async () => {
  const p = proponer('delivery', datosDelivery);
  const r = await confirmar(p.id);
  assert.equal(r.status, 201);
  const { creado } = await r.json();
  assert.equal(creado.total, 23000);
  assert.equal(propuestas.listarActividad()[0].accion, 'delivery_confirmado');
});

test('si al confirmar el servidor rechaza el dato (ya existe ese cierre), no se guarda, se informa el motivo y queda como fallida', async () => {
  const p = proponer('cierre', datosCierre);       // el cierre del 10/11 ya fue cargado en el test anterior
  const antes = contar('cierres_caja');
  const r = await confirmar(p.id);
  assert.equal(r.status, 409);
  const cuerpo = await r.json();
  assert.ok(cuerpo.errores.length > 0);
  assert.equal(contar('cierres_caja'), antes);
  assert.equal(propuestas.obtener(p.id).estado, 'fallida');
  const act = propuestas.listarActividad()[0];
  assert.deepEqual([act.accion, act.resultado], ['cierre_confirmado', 'error']);
  assert.equal((await confirmar(p.id)).status, 409, 'una propuesta fallida no se reintenta');
});

test('consultar una propuesta y el registro de actividad', async () => {
  const p = proponer('gasto', datosGasto);
  const g = await (await adm(`/asistente/propuestas/${p.id}`)).json();
  assert.equal(g.estado, 'pendiente');
  assert.equal(g.tipo, 'gasto');
  const lista = await (await adm('/asistente/actividad?limite=3')).json();
  assert.ok(Array.isArray(lista) && lista.length <= 3 && lista.length > 0);
});

test('todo exige autenticación', async () => {
  const p = proponer('gasto', datosGasto);
  const sin = (url, method = 'GET') => fetch(base + '/api/admin' + url, { method });
  assert.equal((await sin(`/asistente/propuestas/${p.id}/confirmar`, 'POST')).status, 401);
  assert.equal((await sin(`/asistente/propuestas/${p.id}/cancelar`, 'POST')).status, 401);
  assert.equal((await sin(`/asistente/propuestas/${p.id}`)).status, 401);
  assert.equal((await sin('/asistente/actividad')).status, 401);
  assert.equal(propuestas.obtener(p.id).estado, 'pendiente');
});
