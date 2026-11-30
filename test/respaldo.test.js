// S1 · Copia de seguridad descargable (spec-respaldo). Base temporal.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-respaldo-prueba-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'duena@example.com';
const app = require('../src/server');
const { db, setConfig } = require('../src/db');
const { crearRespaldo } = require('../src/respaldo');

const DIA = 24 * 60 * 60 * 1000;
let base, server;
const auth = { Authorization: 'Basic ' + Buffer.from('admin:admin').toString('base64') };
const bajar = (ruta = '') => fetch(base + '/api/admin/respaldo' + ruta, { headers: auth });
const temporales = () => fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('acai-copia-'));
const cuentas = (b) => ['clientes', 'pedidos', 'config'].map(t => b.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all());

test.before(async () => {
  await new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); });
  setConfig({ precio_balde: 12345 });
  for (const dni of ['30111222', '30333444']) {
    await fetch(base + '/api/pedidos', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre: 'Ana', dni, direccion: 'Calle 1', telefono: '223 555-1234', cantidad: 2 }) });
  }
  await app.locals.avisos?.esperar();
});
test.after(() => { server.close(); });

test('sin contraseña responde 401 y no entrega nada', async () => {
  for (const ruta of ['', '/estado']) {
    const r = await fetch(base + '/api/admin/respaldo' + ruta);
    assert.equal(r.status, 401);
    assert.doesNotMatch(await r.text(), /SQLite format/);
  }
});

test('antes de la primera descarga el estado lo avisa', async () => {
  assert.deepEqual(await (await bajar('/estado')).json(), { ultima: null, dias: null, avisar: true });
});

test('descarga un archivo con fecha y hora, sin caché, íntegro y con los mismos datos; no deja temporales', async () => {
  const antes = temporales().length;
  const datos = cuentas(db);
  const r = await bajar();
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /^attachment; filename="acai-copia-\d{4}-\d{2}-\d{2}-\d{4}\.db"$/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const archivo = path.join(tmp, 'copia.db');
  fs.writeFileSync(archivo, Buffer.from(await r.arrayBuffer()));
  const copia = new DatabaseSync(archivo, { readOnly: true });
  assert.equal(copia.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(cuentas(copia), datos);
  assert.equal(datos[1].length, 2);
  copia.close();
  assert.deepEqual(cuentas(db), datos, 'los datos cargados no cambian');
  assert.equal(temporales().length, antes);
  // La descarga se anota al terminar de enviarla: puede ser un instante después de recibirla.
  for (let i = 0; i < 100 && !app.locals.respaldo.estado().ultima; i++) await new Promise(res => setTimeout(res, 20));
});

test('el sistema arranca con la copia y muestra sus datos', () => {
  const salida = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '-e',
    "const app = require('./src/server'); const s = app.listen(0, async () => { const r = await fetch(`http://127.0.0.1:${s.address().port}/api/precio`); console.log(await r.text()); s.close(); });"],
  { cwd: path.join(__dirname, '..'), env: { ...process.env, DB_PATH: path.join(tmp, 'copia.db') }, encoding: 'utf-8' });
  assert.deepEqual(JSON.parse(salida.trim()), { precio_balde: 12345 });
});

test('después de descargar, el estado muestra la fecha y no avisa', async () => {
  const e = await (await bajar('/estado')).json();
  assert.match(e.ultima, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.deepEqual([e.dias, e.avisar], [0, false]);
});

test('avisa recién cuando pasaron más de 7 días', () => {
  let ahora = Date.parse('2026-12-01T15:00:00Z');
  const respaldo = crearRespaldo(new DatabaseSync(':memory:'), { ahora: () => new Date(ahora) });
  respaldo.registrarDescarga();
  ahora += 7 * DIA;
  assert.deepEqual([respaldo.estado().dias, respaldo.estado().avisar], [7, false]);
  ahora += 60 * 1000;
  assert.equal(respaldo.estado().avisar, true);
});

test('si no se puede generar, informa el error, no registra la descarga, no deja temporales y el sistema sigue', async () => {
  const antes = temporales().length;
  const rota = { exec: () => {}, prepare: () => ({ run: () => { throw new Error('disco lleno'); } }) };
  assert.throws(() => crearRespaldo(rota).generar(), /disco lleno/);
  assert.equal(temporales().length, antes);
  const original = app.locals.respaldo.generar;
  app.locals.respaldo.generar = () => { throw new Error('disco lleno'); };
  const ultima = app.locals.respaldo.estado().ultima;
  const r = await bajar();
  app.locals.respaldo.generar = original;
  assert.equal(r.status, 500);
  assert.match((await r.json()).errores[0], /No se pudo generar la copia/);
  assert.equal(app.locals.respaldo.estado().ultima, ultima);
  assert.equal((await fetch(base + '/api/precio')).status, 200);
});
