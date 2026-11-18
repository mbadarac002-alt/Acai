// D5 · Editar y eliminar pedidos de delivery (spec 10.3 RD-6 y 10.5).
// Ejemplos: pote de ½ kilo $6.000 y pote de 1 kilo $11.000.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-delivery-edicion-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
const app = require('../src/server');
const { db } = require('../src/db');

let base, server;
const auth = 'Basic ' + Buffer.from('admin:admin').toString('base64');
const adm = (url, method = 'GET', body) => fetch(base + '/api/admin' + url, { method, headers: { 'Content-Type': 'application/json', Authorization: auth }, body: body && JSON.stringify(body) });
test.before(async () => {
  await new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); });
  await precios('', 11000); // al principio solo está el precio del pote de 1 kilo
});
test.after(() => { server.close(); });

const cfgBase = { precio_balde: 1000, umbral_baldes: 10, descuento_pct: 15, hora_corte: '12:00', email_propietario: 'dueno@example.com' };
const precios = (medio, kilo) => adm('/config', 'PUT', { ...cfgBase, precio_pote_medio: medio, precio_pote_kilo: kilo });
const cuerpo = (over = {}) => ({
  dni: '30123456', nombre: 'Ana Pérez', direccion: 'Calle 1 123', telefono: '11 5555-1234',
  potes_medio: 2, potes_kilo: 1, fecha_entrega: '2026-11-20', ...over,
});
const crear = async (over) => {
  const r = await adm('/delivery/pedidos', 'POST', cuerpo(over));
  assert.equal(r.status, 201, JSON.stringify(await r.clone().json()));
  return r.json();
};
const editar = (id, body) => adm('/delivery/pedidos/' + id, 'PUT', body);
const eliminar = (id, body) => adm('/delivery/pedidos/' + id, 'DELETE', body);
const leer = id => ({ ...db.prepare('SELECT * FROM pedidos_delivery WHERE id = ?').get(id) });
const cliente = dni => ({ ...db.prepare('SELECT * FROM clientes_delivery WHERE dni = ?').get(dni) });

test('preparación: hay un pedido solo de potes de 1 kilo, con el pote de ½ kilo todavía sin precio', async () => {
  const p = await crear({ dni: '30000001', potes_medio: 0, potes_kilo: 2 });
  assert.deepEqual([p.precio_medio, p.precio_kilo, p.total], [0, 11000, 22000]);
  await precios(6000, 11000);
});

// ---- Editar ----
test('editar cantidades: se recalcula el subtotal y el total, y el estado se conserva', async () => {
  const p = await crear({ dni: '30000002' });
  db.prepare("UPDATE pedidos_delivery SET estado = 'entregado' WHERE id = ?").run(p.id);
  const r = await editar(p.id, cuerpo({ dni: '30000002', potes_medio: 1, potes_kilo: 3 }));
  assert.equal(r.status, 200);
  const n = await r.json();
  assert.equal(n.id, p.id);
  assert.deepEqual([n.potes_medio, n.potes_kilo, n.subtotal, n.total], [1, 3, 39000, 39000]);
  assert.equal(n.estado, 'entregado');
  assert.ok(n.actualizado_en >= p.actualizado_en);
  const f = leer(p.id);
  assert.deepEqual([f.subtotal, f.total], [3900000, 3900000], 'en centavos');
});

test('editar conserva los precios con los que se cargó el pedido, aunque hayan cambiado', async () => {
  const p = await crear({ dni: '30000003' });
  await precios(7000, 12000);
  const n = await (await editar(p.id, cuerpo({ dni: '30000003', potes_medio: 3, potes_kilo: 0 }))).json();
  assert.deepEqual([n.precio_medio, n.precio_kilo, n.subtotal, n.total], [6000, 11000, 18000, 18000]);
  await precios(6000, 11000);
});

test('editar un pedido que se cargó sin precio de un tipo: ese tipo toma el precio vigente; si tampoco hay, 409 y no cambia nada', async () => {
  const p = await crear({ dni: '30000004', potes_medio: 0, potes_kilo: 1 });
  db.prepare("UPDATE pedidos_delivery SET precio_medio = 0 WHERE id = ?").run(p.id); // simula "se cargó sin precio de ½ kilo"
  // sin precio vigente de ½ kilo
  db.prepare("UPDATE config SET valor = '0' WHERE clave = 'precio_pote_medio'").run();
  const antes = leer(p.id);
  let r = await editar(p.id, cuerpo({ dni: '30000004', potes_medio: 2, potes_kilo: 1 }));
  assert.equal(r.status, 409);
  assert.ok((await r.json()).errores.some(e => /Configurá el precio del pote de ½ kilo/.test(e)));
  assert.deepEqual(leer(p.id), antes);
  // con el precio vigente configurado de nuevo, lo toma
  await precios(6500, 11000);
  r = await editar(p.id, cuerpo({ dni: '30000004', potes_medio: 2, potes_kilo: 1 }));
  assert.equal(r.status, 200);
  const n = await r.json();
  assert.deepEqual([n.precio_medio, n.precio_kilo, n.total], [6500, 11000, 24000]);
  await precios(6000, 11000);
});

test('editar el ajuste: agregar un descuento, cambiarlo por un cargo y quitarlo', async () => {
  const p = await crear({ dni: '30000005' });
  let n = await (await editar(p.id, cuerpo({ dni: '30000005', ajuste_tipo: 'descuento', ajuste_monto: 3000, ajuste_motivo: 'familiar' }))).json();
  assert.deepEqual([n.total, n.ajuste_tipo, n.ajuste_monto, n.ajuste_motivo], [20000, 'descuento', 3000, 'familiar']);
  n = await (await editar(p.id, cuerpo({ dni: '30000005', ajuste_tipo: 'cargo', ajuste_monto: 2000, ajuste_motivo: 'distancia' }))).json();
  assert.deepEqual([n.total, n.ajuste_tipo], [25000, 'cargo']);
  n = await (await editar(p.id, cuerpo({ dni: '30000005', ajuste_tipo: '', ajuste_monto: '', ajuste_motivo: '' }))).json();
  assert.deepEqual([n.total, n.ajuste_tipo, n.ajuste_monto, n.ajuste_motivo], [23000, null, 0, '']);
  // un descuento mayor al subtotal no se acepta y el pedido no cambia
  const antes = leer(p.id);
  const r = await editar(p.id, cuerpo({ dni: '30000005', ajuste_tipo: 'descuento', ajuste_monto: 23001, ajuste_motivo: 'x' }));
  assert.equal(r.status, 400);
  assert.deepEqual(leer(p.id), antes);
});

test('editar ignora el total que se mande en el cuerpo', async () => {
  const p = await crear({ dni: '30000006' });
  const n = await (await editar(p.id, cuerpo({ dni: '30000006', total: 1 }))).json();
  assert.equal(n.total, 23000);
});

test('editar los datos de contacto y la fecha de entrega', async () => {
  const p = await crear({ dni: '30000007' });
  const n = await (await editar(p.id, cuerpo({ dni: '30000007', nombre: 'Ana P. Pérez', direccion: 'Mitre 55', telefono: '11 9999-0000', fecha_entrega: '2026-12-05', observaciones: 'portón verde' }))).json();
  assert.deepEqual([n.nombre, n.direccion, n.telefono, n.fecha_entrega, n.observaciones], ['Ana P. Pérez', 'Mitre 55', '11 9999-0000', '2026-12-05', 'portón verde']);
});

test('editar actualiza los datos del cliente solo si es su pedido más reciente (el autocompletado usa el último)', async () => {
  const viejo = await crear({ dni: '31111111', nombre: 'Luis Gómez', direccion: 'Mitre 10', telefono: '11 4444-0000' });
  const nuevo = await crear({ dni: '31111111', nombre: 'Luis Gómez', direccion: 'Belgrano 20', telefono: '11 4444-0000' });
  // corregir el pedido viejo no pisa los datos del cliente
  await editar(viejo.id, cuerpo({ dni: '31111111', nombre: 'Luis A. Gómez', direccion: 'Mitre 11', telefono: '11 4444-0000' }));
  assert.equal(cliente('31111111').direccion, 'Belgrano 20');
  assert.equal(leer(viejo.id).direccion, 'Mitre 11', 'pero el pedido sí cambia');
  // corregir el más reciente sí actualiza al cliente
  await editar(nuevo.id, cuerpo({ dni: '31111111', nombre: 'Luis Gómez', direccion: 'Belgrano 21', telefono: '11 4444-1111' }));
  const c = cliente('31111111');
  assert.deepEqual([c.direccion, c.telefono], ['Belgrano 21', '11 4444-1111']);
});

test('editar el DNI pasa el pedido a otro cliente (existente o nuevo) y el anterior conserva sus otros pedidos', async () => {
  const a = await crear({ dni: '32222221', nombre: 'Cliente A' });
  const b = await crear({ dni: '32222221', nombre: 'Cliente A', fecha_entrega: '2026-11-21' });
  const antes = db.prepare('SELECT COUNT(*) n FROM clientes_delivery').get().n;
  const n = await (await editar(b.id, cuerpo({ dni: '32222229', nombre: 'Cliente Nuevo', fecha_entrega: '2026-11-21' }))).json();
  assert.equal(n.dni, '32222229');
  assert.notEqual(n.cliente_id, a.cliente_id);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM clientes_delivery').get().n, antes + 1, 'se creó el cliente nuevo');
  const quedan = (await (await adm('/delivery/pedidos?dni=32222221')).json()).map(p => p.id);
  assert.deepEqual(quedan, [a.id]);
  // a un cliente que ya existe
  const m = await (await editar(a.id, cuerpo({ dni: '32222229', nombre: 'Cliente Nuevo' }))).json();
  assert.equal(m.cliente_id, n.cliente_id);
});

test('editar con datos inválidos responde 400 y el pedido no cambia', async () => {
  const p = await crear({ dni: '30000008' });
  const antes = leer(p.id);
  const casos = [
    { potes_medio: 0, potes_kilo: 0 }, { potes_medio: 51 }, { potes_kilo: 1.5 }, { dni: '12' }, { nombre: '' }, { direccion: ' ' },
    { telefono: '1' }, { fecha_entrega: '' }, { fecha_entrega: '2026-02-30' }, { observaciones: 'x'.repeat(301) },
    { ajuste_tipo: 'descuento', ajuste_monto: 100, ajuste_motivo: '' },
  ];
  for (const over of casos) {
    const r = await editar(p.id, cuerpo({ dni: '30000008', ...over }));
    assert.equal(r.status, 400, JSON.stringify(over));
  }
  assert.deepEqual(leer(p.id), antes);
});

test('un pedido cobrado no se edita (409) y no cambia', async () => {
  const p = await crear({ dni: '30000009' });
  db.prepare("UPDATE pedidos_delivery SET estado = 'cobrado', pago_efectivo = total, fecha_cobro = '2026-11-20 11:00' WHERE id = ?").run(p.id);
  const antes = leer(p.id);
  const r = await editar(p.id, cuerpo({ dni: '30000009', potes_medio: 5 }));
  assert.equal(r.status, 409);
  assert.ok((await r.json()).errores.some(e => /cobrado/.test(e) && /Corregir cobro/.test(e)));
  assert.deepEqual(leer(p.id), antes);
});

test('editar un pedido inexistente, eliminado o con id inválido responde 404', async () => {
  assert.equal((await editar(99999, cuerpo())).status, 404);
  assert.equal((await editar('abc', cuerpo())).status, 404);
  const p = await crear({ dni: '30000010' });
  await eliminar(p.id, { motivo: 'prueba' });
  assert.equal((await editar(p.id, cuerpo({ dni: '30000010' }))).status, 404);
});

// ---- Eliminar ----
test('eliminar exige motivo: sin motivo o en blanco responde 400 y el pedido sigue activo', async () => {
  const p = await crear({ dni: '30000011' });
  for (const body of [undefined, {}, { motivo: '' }, { motivo: '   ' }]) {
    const r = await eliminar(p.id, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.ok((await r.json()).errores.some(e => /motivo/i.test(e)));
  }
  assert.equal(leer(p.id).eliminado_en, null);
});

test('eliminar con motivo: borrado lógico, sale del listado, se ve con el filtro y ya no se puede modificar', async () => {
  const p = await crear({ dni: '30000012' });
  const r = await eliminar(p.id, { motivo: 'lo cargué dos veces' });
  assert.equal(r.status, 200);
  const n = await r.json();
  assert.equal(n.id, p.id);
  assert.match(n.eliminado_en, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(n.motivo_eliminacion, 'lo cargué dos veces');
  assert.ok(leer(p.id).eliminado_en, 'el registro sigue en la base');
  assert.equal((await (await adm('/delivery/pedidos?dni=30000012')).json()).length, 0);
  const solo = await (await adm('/delivery/pedidos?dni=30000012&eliminados=solo')).json();
  assert.equal(solo.length, 1);
  assert.equal(solo[0].motivo_eliminacion, 'lo cargué dos veces');
  assert.equal((await editar(p.id, cuerpo({ dni: '30000012' }))).status, 404);
  assert.equal(cliente('30000012').dni, '30000012', 'el cliente no se borra');
});

test('un pedido cobrado también se puede eliminar (con motivo)', async () => {
  const p = await crear({ dni: '30000013' });
  db.prepare("UPDATE pedidos_delivery SET estado = 'cobrado', pago_transferencia = total, fecha_cobro = '2026-11-20 11:00' WHERE id = ?").run(p.id);
  assert.equal((await eliminar(p.id, { motivo: 'se cargó mal' })).status, 200);
});

test('eliminar un pedido que no existe o ya está eliminado responde 404', async () => {
  const p = await crear({ dni: '30000014' });
  assert.equal((await eliminar(p.id, { motivo: 'x' })).status, 200);
  assert.equal((await eliminar(p.id, { motivo: 'x' })).status, 404);
  assert.equal((await eliminar(99999, { motivo: 'x' })).status, 404);
  assert.equal((await eliminar('abc', { motivo: 'x' })).status, 404);
});

test('editar y eliminar requieren autenticación', async () => {
  const p = await crear({ dni: '30000015' });
  const sin = method => fetch(base + '/api/admin/delivery/pedidos/' + p.id, { method, headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal((await sin('PUT')).status, 401);
  assert.equal((await sin('DELETE')).status, 401);
});
