// D1 · Esquema del módulo de delivery (spec 10.4): tablas, claves de configuración y restricciones.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-delivery-db-'));
const DB_FILE = path.join(tmp, 'test.db');
process.env.DB_PATH = DB_FILE;
const { db } = require('../src/db');

const CLIENTE = Number(db.prepare(
  "INSERT INTO clientes_delivery (dni, nombre, direccion, telefono, creado_en, actualizado_en) VALUES ('30111222', 'Ana', 'Calle 1 123', '11 5555-0000', '2026-11-18 10:00', '2026-11-18 10:00')"
).run().lastInsertRowid);

// Pedido válido de ejemplo del spec: 2 potes de ½ kilo ($6.000) + 1 de 1 kilo ($11.000) = $23.000, en centavos.
const COLS = ['cliente_id', 'nombre', 'direccion', 'telefono', 'potes_medio', 'potes_kilo', 'precio_medio', 'precio_kilo', 'subtotal',
  'ajuste_tipo', 'ajuste_monto', 'ajuste_motivo', 'total', 'fecha_entrega', 'estado', 'pago_efectivo', 'pago_transferencia', 'fecha_cobro',
  'creado_en', 'actualizado_en'];
const base = (over = {}) => ({
  cliente_id: CLIENTE, nombre: 'Ana', direccion: 'Calle 1 123', telefono: '11 5555-0000', potes_medio: 2, potes_kilo: 1,
  precio_medio: 600000, precio_kilo: 1100000, subtotal: 2300000, ajuste_tipo: null, ajuste_monto: 0, ajuste_motivo: '', total: 2300000,
  fecha_entrega: '2026-11-20', estado: 'recibido', pago_efectivo: 0, pago_transferencia: 0, fecha_cobro: null,
  creado_en: '2026-11-18 10:00', actualizado_en: '2026-11-18 10:00', ...over,
});
const insertar = (over) => {
  const r = base(over);
  return db.prepare(`INSERT INTO pedidos_delivery (${COLS.join(', ')}) VALUES (${COLS.map(() => '?').join(', ')})`).run(...COLS.map(c => r[c]));
};
const rechaza = (over, patron = /CHECK/) => assert.throws(() => insertar(over), patron, JSON.stringify(over));

test('existen las tablas del módulo de delivery', () => {
  const tablas = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(t => t.name);
  for (const t of ['clientes_delivery', 'pedidos_delivery']) assert.ok(tablas.includes(t), `falta la tabla ${t}`);
});

test('las claves de precio de los potes existen en la configuración con valor 0 (sin configurar)', () => {
  for (const k of ['precio_pote_medio', 'precio_pote_kilo']) {
    assert.equal(db.prepare('SELECT valor FROM config WHERE clave = ?').get(k)?.valor, '0', k);
  }
});

test('clientes de delivery: el DNI es único', () => {
  assert.throws(() => db.prepare(
    "INSERT INTO clientes_delivery (dni, nombre, direccion, telefono, creado_en, actualizado_en) VALUES ('30111222', 'Otra', 'x', '1', 'a', 'a')"
  ).run(), /UNIQUE/);
});

test('un pedido válido se guarda con los valores por defecto del spec', () => {
  const id = Number(db.prepare(`INSERT INTO pedidos_delivery
    (cliente_id, nombre, direccion, telefono, potes_medio, potes_kilo, precio_medio, precio_kilo, subtotal, total, fecha_entrega, creado_en, actualizado_en)
    VALUES (?, 'Ana', 'Calle 1', '11 5555', 2, 1, 600000, 1100000, 2300000, 2300000, '2026-11-20', 'a', 'a')`).run(CLIENTE).lastInsertRowid);
  const p = { ...db.prepare('SELECT * FROM pedidos_delivery WHERE id = ?').get(id) };
  assert.equal(p.estado, 'recibido');
  assert.equal(p.ajuste_tipo, null);
  assert.equal(p.ajuste_monto, 0);
  assert.equal(p.ajuste_motivo, '');
  assert.equal(p.pago_efectivo, 0);
  assert.equal(p.pago_transferencia, 0);
  assert.equal(p.fecha_cobro, null);
  assert.equal(p.cobro_corregido_en, null);
  assert.equal(p.observaciones, '');
  assert.equal(p.eliminado_en, null);
  assert.equal(p.motivo_eliminacion, null);
});

test('hace falta un cliente existente', () => {
  rechaza({ cliente_id: 9999 }, /FOREIGN KEY/);
});

test('cantidades: al menos un pote y ninguna negativa', () => {
  rechaza({ potes_medio: 0, potes_kilo: 0, subtotal: 0, total: 0 });
  rechaza({ potes_medio: -1, potes_kilo: 3, subtotal: 3300000 - 600000, total: 3300000 - 600000 });
  // solo de un tipo está permitido
  insertar({ potes_medio: 0, potes_kilo: 2, subtotal: 2200000, total: 2200000, fecha_entrega: '2026-11-21' });
  insertar({ potes_medio: 3, potes_kilo: 0, subtotal: 1800000, total: 1800000, fecha_entrega: '2026-11-22' });
});

test('un tipo de pote que se pide tiene que tener precio mayor a 0', () => {
  rechaza({ potes_medio: 2, precio_medio: 0, subtotal: 1100000, total: 1100000 });
  rechaza({ potes_medio: 0, potes_kilo: 1, precio_kilo: 0, subtotal: 0, total: 0 });
  // el precio de un tipo que no se pide puede ser 0 (no estaba configurado)
  insertar({ potes_medio: 0, precio_medio: 0, potes_kilo: 2, subtotal: 2200000, total: 2200000, fecha_entrega: '2026-11-23' });
});

test('el subtotal tiene que coincidir con cantidades × precios', () => {
  rechaza({ subtotal: 2300001, total: 2300001 });
  rechaza({ subtotal: 100, total: 100 });
});

test('ajuste: el tipo y el monto van juntos, el tipo es válido y hay motivo', () => {
  // sin ajuste: tipo NULL y monto 0 (ya probado arriba); con monto pero sin tipo no
  rechaza({ ajuste_tipo: null, ajuste_monto: 500, total: 2300500 });
  // con tipo hace falta un monto mayor a 0 y un motivo
  rechaza({ ajuste_tipo: 'descuento', ajuste_monto: 0, ajuste_motivo: 'familiar' });
  rechaza({ ajuste_tipo: 'descuento', ajuste_monto: 300000, ajuste_motivo: '', total: 2000000 });
  rechaza({ ajuste_tipo: 'descuento', ajuste_monto: 300000, ajuste_motivo: '   ', total: 2000000 });
  // tipo inválido
  rechaza({ ajuste_tipo: 'regalo', ajuste_monto: 300000, ajuste_motivo: 'x', total: 2000000 });
});

test('total: subtotal menos el descuento o más el cargo; puede ser 0 pero no negativo', () => {
  // descuento de $3.000 por familiar: 23.000 − 3.000 = 20.000
  insertar({ ajuste_tipo: 'descuento', ajuste_monto: 300000, ajuste_motivo: 'familiar', total: 2000000, fecha_entrega: '2026-11-24' });
  // cargo de $2.000 por distancia: 23.000 + 2.000 = 25.000
  insertar({ ajuste_tipo: 'cargo', ajuste_monto: 200000, ajuste_motivo: 'distancia', total: 2500000, fecha_entrega: '2026-11-25' });
  // regalo: el descuento iguala el subtotal y el total es 0
  insertar({ ajuste_tipo: 'descuento', ajuste_monto: 2300000, ajuste_motivo: 'regalo', total: 0, fecha_entrega: '2026-11-26' });
  // el total tiene que ser el que corresponde
  rechaza({ ajuste_tipo: 'descuento', ajuste_monto: 300000, ajuste_motivo: 'familiar', total: 2300000 });
  rechaza({ ajuste_tipo: 'cargo', ajuste_monto: 200000, ajuste_motivo: 'distancia', total: 2300000 });
  rechaza({ total: 2000000 });
  // un descuento mayor al subtotal dejaría el total negativo
  rechaza({ ajuste_tipo: 'descuento', ajuste_monto: 2400000, ajuste_motivo: 'x', total: -100000 });
});

test('estado: solo recibido, entregado o cobrado', () => {
  insertar({ estado: 'entregado', fecha_entrega: '2026-11-27' });
  rechaza({ estado: 'en_proceso' });
  rechaza({ estado: 'cancelado' });
});

test('cobro: en un pedido cobrado los pagos suman el total; en los demás valen 0', () => {
  // contado, transferencia y combinación (15.000 + 8.000 = 23.000)
  insertar({ estado: 'cobrado', pago_efectivo: 2300000, pago_transferencia: 0, fecha_cobro: '2026-11-20 11:00', fecha_entrega: '2026-11-28' });
  insertar({ estado: 'cobrado', pago_efectivo: 0, pago_transferencia: 2300000, fecha_cobro: '2026-11-20 11:00', fecha_entrega: '2026-11-29' });
  insertar({ estado: 'cobrado', pago_efectivo: 1500000, pago_transferencia: 800000, fecha_cobro: '2026-11-20 11:00', fecha_entrega: '2026-11-30' });
  // no suman el total, o hay pagos negativos
  rechaza({ estado: 'cobrado', pago_efectivo: 1000000, pago_transferencia: 500000, fecha_cobro: 'x' });
  rechaza({ estado: 'cobrado', pago_efectivo: 0, pago_transferencia: 0, fecha_cobro: 'x' });
  rechaza({ estado: 'cobrado', pago_efectivo: 2400000, pago_transferencia: -100000, fecha_cobro: 'x' });
  // sin cobrar no puede haber pagos
  rechaza({ estado: 'recibido', pago_efectivo: 100 });
  rechaza({ estado: 'entregado', pago_transferencia: 100 });
  // un pedido regalado (total 0) se cobra con pagos en 0
  insertar({ ajuste_tipo: 'descuento', ajuste_monto: 2300000, ajuste_motivo: 'regalo', total: 0, estado: 'cobrado', fecha_cobro: '2026-11-20 11:00', fecha_entrega: '2026-12-01' });
});

// ---- Arranque sobre una base anterior ----
const correr = (codigo) => execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '-e', codigo], { env: { ...process.env, DB_PATH: DB_FILE }, encoding: 'utf8' });
const RUTA_DB = JSON.stringify(path.resolve(__dirname, '../src/db'));

test('reabrir la base no duplica las claves de configuración ni pierde pedidos, clientes, caja ni configuración', () => {
  db.prepare("INSERT INTO clientes (dni, nombre, direccion, telefono, creado_en) VALUES ('1', 'Luis', 'x', '1', '2026-11-01 10:00')").run();
  db.prepare("UPDATE config SET valor = '12345' WHERE clave = 'precio_balde'").run();
  const antes = db.prepare('SELECT COUNT(*) n FROM pedidos_delivery').get().n;
  db.close();
  const salida = JSON.parse(correr(`
    const { db, getConfig } = require(${RUTA_DB});
    const n = t => db.prepare('SELECT COUNT(*) n FROM ' + t).get().n;
    console.log(JSON.stringify({ pd: n('pedidos_delivery'), cd: n('clientes_delivery'), cli: n('clientes'), pv: n('puntos_venta'),
      claves: db.prepare("SELECT COUNT(*) n FROM config WHERE clave IN ('precio_pote_medio', 'precio_pote_kilo')").get().n, balde: getConfig().precio_balde }));
  `));
  assert.deepEqual(salida, { pd: antes, cd: 1, cli: 1, pv: 3, claves: 2, balde: 12345 });
});

test('una base anterior al delivery (con caja y mayoristas) arranca: crea las tablas nuevas y no cambia nada de lo existente', () => {
  // se simula una base de la versión anterior: se quitan las tablas y claves nuevas y se dejan datos de caja y mayoristas
  correr(`
    const { db } = require(${RUTA_DB});
    db.exec('DROP TABLE pedidos_delivery; DROP TABLE clientes_delivery;');
    db.prepare("DELETE FROM config WHERE clave IN ('precio_pote_medio', 'precio_pote_kilo')").run();
    db.prepare("INSERT INTO precios_bowl (vigente_desde, precio_efectivo, precio_transferencia, creado_en) VALUES ('2026-11-01', 400000, 450000, 'a')").run();
    db.prepare("INSERT INTO cierres_caja (punto_venta_id, fecha, tipo, creado_en, actualizado_en) VALUES (1, '2026-11-10', 'no_trabajado', 'a', 'a')").run();
    db.close();
  `);
  const r = JSON.parse(correr(`
    const { db, getConfig } = require(${RUTA_DB});
    const n = t => db.prepare('SELECT COUNT(*) n FROM ' + t).get().n;
    const tablas = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(t => t.name);
    console.log(JSON.stringify({ tablas, cli: n('clientes'), precios: n('precios_bowl'), cierres: n('cierres_caja'), pd: n('pedidos_delivery'),
      claves: db.prepare("SELECT valor FROM config WHERE clave IN ('precio_pote_medio', 'precio_pote_kilo')").all().map(x => x.valor), balde: getConfig().precio_balde }));
  `));
  assert.ok(r.tablas.includes('clientes_delivery') && r.tablas.includes('pedidos_delivery'));
  assert.deepEqual([r.cli, r.precios, r.cierres, r.pd, r.balde], [1, 1, 1, 0, 12345]);
  assert.deepEqual(r.claves, ['0', '0']);
});
