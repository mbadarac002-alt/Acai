// Empaquetado con Docker (spec-docker, INV-10). Sin Docker ni red: la prueba real de la imagen se hace aparte.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const raiz = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-deploy-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
const app = require('../src/server');
const { db } = require('../src/db');

const leer = (nombre) => fs.readFileSync(path.join(raiz, nombre), 'utf-8');
let base, server;
test.before(() => new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
test.after(() => { server.close(); });

// ---------- Un solo origen y control de salud ----------
test('GET / entrega la página de pedidos sin contraseña', async () => {
  const r = await fetch(base + '/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.match(await r.text(), /<!doctype html>[\s\S]*pedido/i);
});

test('GET /health responde ok y la versión, sin contraseña ni datos', async () => {
  const r = await fetch(base + '/health');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { status: 'ok', service: 'acai', version: require('../package.json').version });
});

test('GET /health responde 503 si la base no responde, sin detalles', async () => {
  const original = db.prepare;
  db.prepare = () => { throw new Error('disco roto en /ruta/secreta'); };
  try {
    const r = await fetch(base + '/health');
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { status: 'error', service: 'acai' });
  } finally {
    db.prepare = original;
  }
});

// ---------- Contraseña en el contenedor ----------
const arrancar = (entorno) => {
  const env = { ...process.env, ACAI_CONTENEDOR: '1', PORT: '0', DB_PATH: path.join(tmp, 'arranque.db'), ...entorno };
  if (entorno.ADMIN_PASSWORD === undefined) delete env.ADMIN_PASSWORD;
  // Si arranca de verdad queda escuchando: se corta a los 5 s y se mira lo que escribió.
  return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: raiz, env, encoding: 'utf-8', timeout: 5000 });
};

test('en el contenedor no arranca sin contraseña ni con "admin", y explica por qué', () => {
  for (const ADMIN_PASSWORD of [undefined, '', 'admin']) {
    const r = arrancar({ ADMIN_PASSWORD });
    assert.equal(r.status, 1, `con ${ADMIN_PASSWORD}`);
    assert.match(r.stderr, /ADMIN_PASSWORD/);
    assert.doesNotMatch(r.stdout, /escuchando/);
  }
});

test('en el contenedor arranca con una contraseña propia, y fuera de él sigue como hoy', () => {
  assert.match(arrancar({ ADMIN_PASSWORD: 'una-clave-propia' }).stdout, /escuchando/);
  assert.match(arrancar({ ACAI_CONTENEDOR: '', ADMIN_PASSWORD: undefined }).stdout, /escuchando/);
});

// ---------- Archivos del empaquetado ----------
test('.dockerignore deja afuera claves, bases, git, dependencias de la PC y pruebas', () => {
  const lineas = leer('.dockerignore').split(/\r?\n/).map(l => l.trim());
  for (const patron of ['.env', '.env.*', '**/.env', 'data/', '**/*.db*', '.git', '.gitignore', 'node_modules/', 'test/', 'tests-api/', 'evaluacion/']) {
    assert.ok(lineas.includes(patron), `falta ${patron}`);
  }
});

test('el Dockerfile usa node:22-slim, instala lo exacto sin desarrollo y copia solo lo necesario', () => {
  const d = leer('Dockerfile');
  assert.match(d, /^FROM node:22-slim$/m);
  assert.match(d, /npm ci --omit=dev/);
  assert.match(d, /^ENV .*ACAI_CONTENEDOR=1/m);
  assert.match(d, /^CMD \["node",.*"src\/server\.js"\]$/m, 'forma exec: la aplicación recibe la orden de detenerse');
  const copias = [...d.matchAll(/^COPY (.+)$/gm)].map(m => m[1].trim());
  assert.deepEqual(copias, ['package.json package-lock.json ./', 'src ./src', 'public ./public']);
});

test('el Dockerfile no contiene claves, contraseñas, puertos fijos del código ni direcciones privadas', () => {
  const d = leer('Dockerfile');
  assert.doesNotMatch(d, /sk-ant-|\bre_[A-Za-z0-9_]{10,}|\d{8,10}:[A-Za-z0-9_-]{35}/);
  assert.doesNotMatch(d, /PASSWORD|API_KEY|TOKEN|SECRET|https?:\/\//);
  assert.doesNotMatch(d, /\bPORT=/);
});
