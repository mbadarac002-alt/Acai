// D4 · Alta y listado de pedidos de delivery, y autocompletado de clientes (spec 10.3 RD-1 a RD-3 y 10.5).
// Ejemplos: pote de ½ kilo $6.000 y pote de 1 kilo $11.000.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-delivery-pedidos-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
const app = require('../src/server');
const { db } = require('../src/db');

let base, server;
const auth = 'Basic ' + Buffer.from('admin:admin').toString('base64');
const adm = (url, method = 'GET', body) => fetch(base + '/api/admin' + url, { method, headers: { 'Content-Type': 'application/json', Authorization: auth }, body: body && JSON.stringify(body) });
test.before(() => new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
test.after(() => { server.close(); });

const cfgBase = { precio_balde: 1000, umbral_baldes: 10, descuento_pct: 15, hora_corte: '12:00', email_propietario: 'dueno@example.com' };
const precios = (medio, kilo) => adm('/config', 'PUT', { ...cfgBase, precio_pote_medio: medio, precio_pote_kilo: kilo });
const cuerpo = (over = {}) => ({
  dni: '30123456', nombre: 'Ana Pérez', direccion: 'Calle 1 123', telefono: '11 5555-1234',
  potes_medio: 2, potes_kilo: 1, fecha_entrega: '2026-11-20', ...over,
});
const alta = (over) => adm('/delivery/pedidos', 'POST', cuerpo(over));
const crear = async (over) => { const r = await alta(over); assert.equal(r.status, 201, JSON.stringify(await r.clone().json())); return r.json(); };
const lista = async (q = '') => (await adm('/delivery/pedidos' + q)).json();
const contar = (t) => db.prepare('SELECT COUNT(*) n FROM ' + t).get().n;

// ---- Sin precios configurados ----
test('sin precios de los potes, no se puede cargar un pedido (409) y no se guarda nada', async () => {
  const r = await alta();
  assert.equal(r.status, 409);
  const { errores } = await r.json();
  assert.ok(errores.some(e => /Configurá el precio del pote de ½ kilo/.test(e) && /1 kilo/.test(e)));
  assert.equal(contar('pedidos_delivery'), 0);
  assert.equal(contar('clientes_delivery'), 0, 'tampoco se crea el cliente');
});

test('con solo el precio del pote de 1 kilo: un pedido solo de ese tipo se acepta; con potes de ½ kilo, 409', async () => {
  await precios('', 11000);
  assert.equal((await alta({ potes_medio: 0, potes_kilo: 2, dni: '30000001' })).status, 201);
  const r = await alta({ potes_medio: 1, potes_kilo: 1, dni: '30000002' });
  assert.equal(r.status, 409);
  assert.ok((await r.json()).errores.some(e => /½ kilo/.test(e) && !/1 kilo/.test(e)));
  await precios(6000, 11000);
});

// ---- Alta ----
test('alta: 2 potes de ½ kilo y 1 de 1 kilo dan subtotal y total de $23.000, estado recibido y los precios usados', async () => {
  const p = await crear();
  assert.equal(p.subtotal, 23000);
  assert.equal(p.total, 23000);
  assert.equal(p.estado, 'recibido');
  assert.deepEqual([p.potes_medio, p.potes_kilo, p.precio_medio, p.precio_kilo], [2, 1, 6000, 11000]);
  assert.deepEqual([p.ajuste_tipo, p.ajuste_monto, p.ajuste_motivo], [null, 0, '']);
  assert.deepEqual([p.pago_efectivo, p.pago_transferencia, p.fecha_cobro, p.eliminado_en], [0, 0, null, null]);
  assert.equal(p.dni, '30123456');
  assert.equal(p.nombre, 'Ana Pérez');
  assert.equal(p.fecha_entrega, '2026-11-20');
  assert.match(p.creado_en, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  // en la base, en centavos enteros
  const f = db.prepare('SELECT subtotal, total, precio_medio, precio_kilo FROM pedidos_delivery WHERE id = ?').get(p.id);
  assert.deepEqual({ ...f }, { subtotal: 2300000, total: 2300000, precio_medio: 600000, precio_kilo: 1100000 });
});

test('alta: solo potes de un tipo, y el total enviado en el cuerpo se ignora', async () => {
  let p = await crear({ potes_medio: 0, potes_kilo: 2, dni: '30000003' });
  assert.deepEqual([p.subtotal, p.total], [22000, 22000]);
  p = await crear({ potes_medio: 3, potes_kilo: 0, dni: '30000004', total: 1 });
  assert.deepEqual([p.subtotal, p.total], [18000, 18000]);
});

test('alta: observaciones opcionales y fecha de entrega pasada o futura', async () => {
  let p = await crear({ dni: '30000005', observaciones: '  tocar timbre 2B ', fecha_entrega: '2020-01-01' });
  assert.equal(p.observaciones, 'tocar timbre 2B');
  assert.equal(p.fecha_entrega, '2020-01-01');
  p = await crear({ dni: '30000006', fecha_entrega: '2999-12-31' });
  assert.equal(p.fecha_entrega, '2999-12-31');
  assert.equal(p.observaciones, '');
});

// ---- Ajuste ----
test('ajuste: descuento de $3.000 (familiar) → $20.000; cargo de $2.000 (distancia) → $25.000', async () => {
  let p = await crear({ dni: '30000007', ajuste_tipo: 'descuento', ajuste_monto: 3000, ajuste_motivo: 'familiar' });
  assert.deepEqual([p.subtotal, p.total, p.ajuste_tipo, p.ajuste_monto, p.ajuste_motivo], [23000, 20000, 'descuento', 3000, 'familiar']);
  p = await crear({ dni: '30000008', ajuste_tipo: 'cargo', ajuste_monto: 2000, ajuste_motivo: 'distancia' });
  assert.deepEqual([p.subtotal, p.total, p.ajuste_tipo, p.ajuste_monto], [23000, 25000, 'cargo', 2000]);
  const f = db.prepare('SELECT ajuste_monto, total FROM pedidos_delivery WHERE id = ?').get(p.id);
  assert.deepEqual({ ...f }, { ajuste_monto: 200000, total: 2500000 });
});

test('ajuste: un descuento igual al subtotal regala el pedido (total 0); mayor al subtotal responde 400', async () => {
  const p = await crear({ dni: '30000009', ajuste_tipo: 'descuento', ajuste_monto: 23000, ajuste_motivo: 'regalo' });
  assert.deepEqual([p.subtotal, p.total, p.estado], [23000, 0, 'recibido']);
  const antes = contar('pedidos_delivery');
  const r = await alta({ dni: '30000010', ajuste_tipo: 'descuento', ajuste_monto: 23001, ajuste_motivo: 'x' });
  assert.equal(r.status, 400);
  assert.ok((await r.json()).errores.some(e => /descuento.*subtotal/i.test(e)));
  assert.equal(contar('pedidos_delivery'), antes);
});

test('ajuste inválido (sin motivo, tipo inexistente, monto sin tipo) responde 400', async () => {
  const antes = contar('pedidos_delivery');
  for (const extra of [
    { ajuste_tipo: 'descuento', ajuste_monto: 1000, ajuste_motivo: '' },
    { ajuste_tipo: 'regalo', ajuste_monto: 1000, ajuste_motivo: 'x' },
    { ajuste_tipo: 'cargo', ajuste_monto: 0, ajuste_motivo: 'x' },
    { ajuste_monto: 1000 },
  ]) {
    assert.equal((await alta({ dni: '30000011', ...extra })).status, 400, JSON.stringify(extra));
  }
  assert.equal(contar('pedidos_delivery'), antes);
});

// ---- Validaciones ----
test('validaciones: cantidades, DNI, contacto y fecha responden 400 con mensajes y no guardan nada', async () => {
  const antesP = contar('pedidos_delivery'), antesC = contar('clientes_delivery');
  const casos = [
    [{ potes_medio: 0, potes_kilo: 0 }, /al menos un pote/i],
    [{ potes_medio: -1 }, /½ kilo/],
    [{ potes_kilo: 1.5 }, /1 kilo/],
    [{ potes_medio: 51 }, /50/],
    [{ dni: '12345' }, /DNI/],
    [{ dni: '' }, /DNI/],
    [{ nombre: '   ' }, /nombre/i],
    [{ direccion: '' }, /dirección/i],
    [{ telefono: '12' }, /teléfono/i],
    [{ fecha_entrega: '' }, /obligatoria/i],
    [{ fecha_entrega: undefined }, /obligatoria/i],
    [{ fecha_entrega: '2026-02-30' }, /inválida/i],
    [{ fecha_entrega: '20/11/2026' }, /inválida/i],
    [{ observaciones: 'x'.repeat(301) }, /300/],
  ];
  for (const [over, patron] of casos) {
    const r = await alta({ dni: '30000020', ...over });
    assert.equal(r.status, 400, JSON.stringify(over));
    const { errores } = await r.json();
    assert.ok(errores.some(e => patron.test(e)), `${JSON.stringify(over)} -> ${errores}`);
  }
  assert.equal(contar('pedidos_delivery'), antesP);
  assert.equal(contar('clientes_delivery'), antesC, 'un pedido inválido no crea el cliente');
});

// ---- Clientes ----
test('cliente: un DNI nuevo se crea; con el mismo DNI se actualizan sus datos y cada pedido conserva su dirección', async () => {
  const antes = contar('clientes_delivery');
  const p1 = await crear({ dni: '31111111', nombre: 'Luis Gómez', direccion: 'Mitre 10', telefono: '11 4444-0000' });
  assert.equal(contar('clientes_delivery'), antes + 1);
  const p2 = await crear({ dni: '31.111.111', nombre: 'Luis A. Gómez', direccion: 'Belgrano 20', telefono: '11 4444-1111', fecha_entrega: '2026-11-22' });
  assert.equal(contar('clientes_delivery'), antes + 1, 'el mismo DNI no crea otro cliente');
  assert.equal(p1.cliente_id, p2.cliente_id);
  const c = db.prepare('SELECT nombre, direccion, telefono FROM clientes_delivery WHERE dni = ?').get('31111111');
  assert.deepEqual({ ...c }, { nombre: 'Luis A. Gómez', direccion: 'Belgrano 20', telefono: '11 4444-1111' });
  // el primer pedido conserva la dirección original
  const todos = await lista('?dni=31111111');
  assert.equal(todos.find(p => p.id === p1.id).direccion, 'Mitre 10');
  assert.equal(todos.find(p => p.id === p2.id).direccion, 'Belgrano 20');
});

test('autocompletar: GET /delivery/clientes/:dni devuelve los datos del último pedido; DNI desconocido 404; mal formado 400', async () => {
  let r = await adm('/delivery/clientes/31111111');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { dni: '31111111', nombre: 'Luis A. Gómez', direccion: 'Belgrano 20', telefono: '11 4444-1111' });
  assert.equal((await adm('/delivery/clientes/31.111.111')).status, 200, 'se descartan los puntos');
  r = await adm('/delivery/clientes/39999999');
  assert.equal(r.status, 404);
  assert.ok(Array.isArray((await r.json()).errores));
  assert.equal((await adm('/delivery/clientes/abc')).status, 400);
  assert.equal((await adm('/delivery/clientes/123')).status, 400);
});

test('los clientes de delivery no se mezclan con los mayoristas', async () => {
  // un cliente mayorista con el mismo DNI que uno de delivery
  const r = await fetch(base + '/api/pedidos', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nombre: 'Kiosco Norte', dni: '32222222', direccion: 'Ruta 2', telefono: '11 3333-0000', cantidad: 3 }) });
  assert.equal(r.status, 201);
  await crear({ dni: '32222222', nombre: 'Marta Díaz', direccion: 'Alsina 5', telefono: '11 2222-0000' });
  await crear({ dni: '33333333', nombre: 'Solo Delivery', direccion: 'Sarmiento 9', telefono: '11 1111-0000' });
  const mayoristas = await (await adm('/clientes')).json();
  assert.ok(!mayoristas.some(c => c.dni === '33333333'), 'un cliente solo de delivery no aparece entre los mayoristas');
  const k = mayoristas.find(c => c.dni === '32222222');
  assert.equal(k.nombre, 'Kiosco Norte', 'los datos del mayorista no se tocan');
  assert.equal(db.prepare("SELECT nombre FROM clientes_delivery WHERE dni = '32222222'").get().nombre, 'Marta Díaz');
});

// ---- Precios guardados ----
test('el pedido conserva los precios del momento: cambiarlos después no lo altera, y el nuevo usa los nuevos', async () => {
  const viejo = await crear({ dni: '34444444' });
  await precios(7000, 12000);
  const nuevo = await crear({ dni: '34444445' });
  assert.deepEqual([nuevo.precio_medio, nuevo.precio_kilo, nuevo.total], [7000, 12000, 26000]);
  const f = (await lista('?dni=34444444'))[0];
  assert.equal(f.id, viejo.id);
  assert.deepEqual([f.precio_medio, f.precio_kilo, f.subtotal, f.total], [6000, 11000, 23000, 23000]);
  await precios(6000, 11000);
});

// ---- Listado ----
test('listado: fecha de entrega descendente, con todos los campos', async () => {
  const l = await lista();
  const fechas = l.map(p => p.fecha_entrega);
  assert.deepEqual(fechas, [...fechas].sort().reverse());
  const p = l[0];
  for (const k of ['id', 'cliente_id', 'dni', 'nombre', 'direccion', 'telefono', 'potes_medio', 'potes_kilo', 'precio_medio', 'precio_kilo', 'subtotal',
    'ajuste_tipo', 'ajuste_monto', 'ajuste_motivo', 'total', 'fecha_entrega', 'estado', 'pago_efectivo', 'pago_transferencia', 'fecha_cobro',
    'cobro_corregido_en', 'observaciones', 'creado_en', 'actualizado_en', 'eliminado_en', 'motivo_eliminacion']) assert.ok(k in p, k);
});

test('listado: filtros por DNI y por nombre (sin distinguir mayúsculas ni acentos)', async () => {
  let l = await lista('?dni=3111');
  assert.ok(l.length === 2 && l.every(p => p.dni === '31111111'));
  l = await lista('?dni=31.111');
  assert.equal(l.length, 2);
  l = await lista('?nombre=gomez');
  assert.ok(l.length === 2 && l.every(p => /Gómez/.test(p.nombre)));
  l = await lista('?nombre=PEREZ');
  assert.ok(l.length > 0 && l.every(p => /Pérez/.test(p.nombre)));
  assert.deepEqual(await lista('?nombre=inexistente'), []);
});

test('listado: filtro por estado y por rango de fecha de entrega (inclusivo)', async () => {
  const id = (await lista('?dni=34444444'))[0].id;
  db.prepare("UPDATE pedidos_delivery SET estado = 'entregado' WHERE id = ?").run(id);
  const ent = await lista('?estado=entregado');
  assert.deepEqual(ent.map(p => p.id), [id]);
  assert.ok((await lista('?estado=recibido')).every(p => p.estado === 'recibido'));
  assert.deepEqual(await lista('?estado=cobrado'), []);

  const l = await lista('?desde=2026-11-22&hasta=2026-11-22');
  assert.ok(l.length === 1 && l[0].fecha_entrega === '2026-11-22');
  const rango = await lista('?desde=2026-11-20&hasta=2026-11-22');
  assert.ok(rango.every(p => p.fecha_entrega >= '2026-11-20' && p.fecha_entrega <= '2026-11-22'));
  assert.ok((await lista('?desde=2999-01-01')).every(p => p.fecha_entrega >= '2999-01-01'));
});

test('listado: los eliminados no se ven salvo con el filtro', async () => {
  const id = (await lista('?dni=30000005'))[0].id;
  db.prepare("UPDATE pedidos_delivery SET eliminado_en = '2026-11-18 10:00', motivo_eliminacion = 'duplicado' WHERE id = ?").run(id);
  const activos = await lista();
  assert.ok(!activos.some(p => p.id === id));
  const solo = await lista('?eliminados=solo');
  assert.ok(solo.length >= 1 && solo.every(p => p.eliminado_en));
  assert.equal(solo.find(p => p.id === id).motivo_eliminacion, 'duplicado');
  const todos = await lista('?eliminados=todos');
  assert.equal(todos.length, activos.length + solo.length);
});

test('listado: filtros inválidos responden 400', async () => {
  for (const q of ['estado=en_proceso', 'eliminados=x', 'desde=2026-13-01', 'hasta=mañana', 'desde=2026-11-10&hasta=2026-11-01']) {
    const r = await adm('/delivery/pedidos?' + q);
    assert.equal(r.status, 400, q);
    assert.ok(Array.isArray((await r.json()).errores), q);
  }
});

test('el delivery requiere autenticación', async () => {
  assert.equal((await fetch(base + '/api/admin/delivery/pedidos')).status, 401);
  assert.equal((await fetch(base + '/api/admin/delivery/clientes/30123456')).status, 401);
  const r = await fetch(base + '/api/admin/delivery/pedidos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 401);
});
