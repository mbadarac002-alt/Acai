// D2 · Devolución de mercadería: base, validación, API y resumen (spec-devolucion §2 a §5).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-devolucion-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
const app = require('../src/server');

let base, server;
const auth = 'Basic ' + Buffer.from('admin:admin').toString('base64');
const adm = (url, method = 'GET', body) => fetch(base + '/api/admin' + url, { method, headers: { 'Content-Type': 'application/json', Authorization: auth }, body: body && JSON.stringify(body) });
const MIRAMAR = 1, CHAPA = 3;

test.before(async () => {
  await new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); });
  const r = await adm('/config', 'PUT', { precio_balde: 1000, umbral_baldes: 10, descuento_pct: 15, hora_corte: '12:00', email_propietario: 'dueno@example.com',
    precio_bowl_efectivo: 10000, precio_bowl_transferencia: 10000, precio_bowl_desde: '2020-01-01' });
  assert.equal(r.status, 200);
});
test.after(() => { server.close(); });

// Ejemplo del spec: ventas 80.000 efectivo + 20.000 transferencia, gastos 10.000, devolución 20.000 en efectivo.
const cierre = (fecha, over = {}) => ({
  punto_venta_id: CHAPA, fecha, tipo: 'trabajado', fondo_inicial: 0, bowls_efectivo: 8, bowls_transferencia: 2, gastos: 10000,
  efectivo_contado: 90000, devolucion: 20000, devolucion_medio: 'efectivo', devolucion_motivo: '50 % de mercadería', ...over,
});
const crear = (body, simular) => adm('/caja/cierres' + (simular ? '?simular=1' : ''), 'POST', body);
const errores = async r => (await r.json()).errores.join(' ');
const resumen = async (desde, hasta = desde) => (await (await adm(`/caja/resumen?desde=${desde}&hasta=${hasta}`)).json()).periodos[0];
const cifras = c => [c.efectivo_esperado, c.diferencia, c.ventas, c.utilidad_antes_devoluciones, c.devolucion, c.utilidad_relativa];

test('ejemplo del spec: cifras, medio y motivo; simular no guarda y calcula lo mismo', async () => {
  const sim = await (await crear(cierre('2025-01-01'), true)).json();
  assert.deepEqual(cifras(sim), [90000, 0, 100000, 90000, 20000, 110000]);
  const r = await crear(cierre('2025-01-01'));
  assert.equal(r.status, 201);
  const c = await r.json();
  assert.deepEqual(cifras(c), [90000, 0, 100000, 90000, 20000, 110000]);
  assert.deepEqual([c.devolucion_medio, c.devolucion_motivo], ['efectivo', '50 % de mercadería']);
});

test('por transferencia: esperado 70.000 y utilidad relativa 110.000', async () => {
  const r = await crear(cierre('2025-01-02', { devolucion_medio: 'transferencia', efectivo_contado: 70000 }));
  assert.equal(r.status, 201);
  assert.deepEqual(cifras(await r.json()), [70000, 0, 100000, 90000, 20000, 110000]);
});

test('con monto faltan medio o motivo: no se guarda y se explica', async () => {
  let r = await crear(cierre('2025-01-03', { devolucion_medio: '' }));
  assert.equal(r.status, 400);
  assert.match(await errores(r), /medio de pago/i);
  r = await crear(cierre('2025-01-03', { devolucion_motivo: '  ' }));
  assert.equal(r.status, 400);
  assert.match(await errores(r), /motivo de la devolución/i);
  r = await crear(cierre('2025-01-03', { devolucion: -1 }));
  assert.equal(r.status, 400);
  assert.match(await errores(r), /devolución/i);
});

test('sin monto, el medio y el motivo se ignoran', async () => {
  const c = await (await crear(cierre('2025-01-04', { devolucion: '', efectivo_contado: 70000 }))).json();
  assert.deepEqual([c.devolucion, c.devolucion_medio, c.devolucion_motivo, c.utilidad_relativa], [0, '', '', 90000]);
});

test('solo Chapadmalal y solo día trabajado', async () => {
  let r = await crear(cierre('2025-01-05', { punto_venta_id: MIRAMAR }));
  assert.equal(r.status, 400);
  assert.match(await errores(r), /Chapadmalal/);
  r = await crear({ punto_venta_id: CHAPA, fecha: '2025-01-05', tipo: 'no_trabajado', motivo: 'lluvia', devolucion: 5000, devolucion_medio: 'efectivo', devolucion_motivo: 'x' });
  assert.equal(r.status, 400);
  assert.match(await errores(r), /día trabajado/i);
});

test('corregir: se puede cambiar; si el punto no la admite hay que borrarla; eliminado no cuenta', async () => {
  const c = await (await crear(cierre('2025-02-01'))).json();
  let r = await adm('/caja/cierres/' + c.id, 'PUT', cierre('2025-02-01', { devolucion: 5000, efectivo_contado: 75000 }));
  assert.equal(r.status, 200);
  assert.deepEqual(cifras(await r.json()), [75000, 0, 100000, 90000, 5000, 95000]);

  r = await adm('/caja/cierres/' + c.id, 'PUT', cierre('2025-02-01', { punto_venta_id: MIRAMAR }));
  assert.equal(r.status, 400);
  r = await adm('/caja/cierres/' + c.id, 'PUT', cierre('2025-02-01', { punto_venta_id: MIRAMAR, devolucion: '', efectivo_contado: 70000 }));
  assert.equal(r.status, 200);
  assert.equal((await r.json()).devolucion, 0);

  const otro = await (await crear(cierre('2025-02-02'))).json();
  await adm('/caja/cierres/' + otro.id, 'DELETE', { motivo: 'error' });
  assert.equal((await resumen('2025-02-02')).devoluciones, 0);
});

test('resumen: devoluciones aparte de las ventas, por punto y en el resultado', async () => {
  await crear(cierre('2025-03-01'));
  await crear(cierre('2025-03-01', { punto_venta_id: MIRAMAR, devolucion: '', efectivo_contado: 70000 }));
  await adm('/caja/gastos', 'POST', { fecha: '2025-03-01', monto: 30000, categoria_id: 1 });
  const p = await resumen('2025-03-01');
  assert.deepEqual([p.ventas_totales, p.gastos_puntos_venta, p.utilidad_antes_devoluciones, p.devoluciones, p.utilidad_relativa, p.resultado],
    [200000, 20000, 180000, 20000, 200000, 170000]);
  assert.deepEqual([p.minorista.ventas_total, p.minorista.devoluciones, p.minorista.utilidad_antes_devoluciones, p.minorista.utilidad_relativa], [200000, 20000, 180000, 200000]);
  const chapa = p.minorista.puntos.find(x => x.nombre === 'Chapadmalal'), mira = p.minorista.puntos.find(x => x.nombre === 'Miramar 1');
  assert.deepEqual([chapa.utilidad_antes_devoluciones, chapa.devoluciones, chapa.utilidad_relativa], [90000, 20000, 110000]);
  assert.deepEqual([mira.utilidad_antes_devoluciones, mira.devoluciones, mira.utilidad_relativa], [90000, 0, 90000]);
});

test('los puntos de venta informan cuál admite devolución', async () => {
  const pv = await (await adm('/puntos-venta')).json();
  assert.deepEqual(pv.map(p => p.admite_devolucion), [false, false, true]);
});

test('una base anterior a este cambio se actualiza sin variar sus cierres', () => {
  const ruta = path.join(tmp, 'vieja.db');
  const { DatabaseSync } = require('node:sqlite');
  const correr = codigo => execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '-e', codigo],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, DB_PATH: ruta } }).toString();
  correr("require('./src/db')");
  const vieja = new DatabaseSync(ruta);
  for (const col of ['devolucion', 'devolucion_medio', 'devolucion_motivo']) vieja.exec(`ALTER TABLE cierres_caja DROP COLUMN ${col}`);
  vieja.exec("INSERT INTO cierres_caja (punto_venta_id, fecha, tipo, ingresos_efectivo, gastos, efectivo_esperado, creado_en, actualizado_en) VALUES (3, '2025-01-01', 'trabajado', 500000, 100000, 400000, 'a', 'a')");
  vieja.close();
  const salida = correr("const { db } = require('./src/db'); require('./src/db'); console.log(JSON.stringify(db.prepare('SELECT ingresos_efectivo, gastos, efectivo_esperado, devolucion, devolucion_medio, devolucion_motivo FROM cierres_caja').all()))");
  assert.deepEqual(JSON.parse(salida.trim().split('\n').pop()), [{ ingresos_efectivo: 500000, gastos: 100000, efectivo_esperado: 400000, devolucion: 0, devolucion_medio: '', devolucion_motivo: '' }]);
});
