// O7 · El panel muestra con qué motor responde el asistente (spec-ia-compose, reglas 10 y 11).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-ia-estado-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
delete process.env.ANTHROPIC_API_KEY;
const app = require('../src/server');
const asistente = require('../src/asistente');
const { crearModeloSimulado } = require('../src/ia/cliente');
const { crearClienteOllama } = require('../src/ia/cliente-ollama');
const A = require('../public/static/asistente-calculo.js');

let base, server;
const auth = 'Basic ' + Buffer.from('admin:admin').toString('base64');
const estado = async () => (await fetch(base + '/api/admin/asistente/estado', { headers: { Authorization: auth } })).json();
test.before(async () => { await new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }); });
test.after(() => { server.close(); asistente.usarModelo(null); });

test('el estado informa proveedor y modelo de Ollama', async () => {
  asistente.usarModelo(crearClienteOllama({ url: 'http://x/v1', modelo: 'qwen2.5:3b', fetchFn: async () => { throw new Error('no se llama'); } }));
  const e = await estado();
  assert.equal(e.configurado, true);
  assert.equal(e.proveedor, 'ollama');
  assert.equal(e.modelo, 'qwen2.5:3b');
});

test('sin IA configurada el estado no inventa proveedor', async () => {
  asistente.usarModelo(null);
  const e = await estado();
  assert.equal(e.configurado, false);
  assert.equal(e.proveedor, null);
  assert.equal(e.modelo, null);
});

test('el proveedor del modelo simulado también se informa', async () => {
  asistente.usarModelo(crearModeloSimulado([]));
  assert.equal((await estado()).proveedor, 'simulado');
});

test('/health público no cambia: no muestra proveedor ni modelo', async () => {
  const h = await (await fetch(base + '/health')).json();
  assert.deepEqual(Object.keys(h).sort(), ['service', 'status', 'version']);
});

test('etiquetaMotor: texto claro para la propietaria', () => {
  assert.equal(A.etiquetaMotor({ proveedor: 'anthropic', modelo: 'claude-haiku-5-5' }), 'Claude (claude-haiku-5-5)');
  assert.equal(A.etiquetaMotor({ proveedor: 'ollama', modelo: 'qwen2.5:3b' }), 'Local, sin internet (qwen2.5:3b)');
  assert.equal(A.etiquetaMotor({ proveedor: 'simulado', modelo: 'x' }), 'Simulado (x)');
  assert.equal(A.etiquetaMotor({ proveedor: 'ollama', modelo: '' }), 'Local, sin internet');
  assert.equal(A.etiquetaMotor({ proveedor: null }), '');
  assert.equal(A.etiquetaMotor(null), '');
});

test('la fila de auditoría agrega el motor al final (vacío en filas viejas)', () => {
  const base = { origen: 'panel', pasos: 1, latencia_ms: 1000, estado: 'ok', motivo: '' };
  assert.equal(A.filaAuditoria({ ...base, motor: 'ollama/qwen2.5:3b' })[4], 'ollama/qwen2.5:3b');
  assert.equal(A.filaAuditoria(base)[4], '—');
});
