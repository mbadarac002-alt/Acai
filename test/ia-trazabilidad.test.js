// O5 · Trazabilidad: cada ejecución deja anotado qué proveedor y qué modelo la atendió (spec-ia-compose, regla 9, extensión de INV-09).
// Base en memoria y modelos simulados: ninguna prueba llama a una IA real.
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const { crearAuditoria } = require('../src/ia/auditoria');
const { crearControlUso } = require('../src/ia/uso');
const { crearPropuestas } = require('../src/ia/propuestas');
const { crearAgentePropietaria } = require('../src/ia/agente-propietaria');
const { crearModeloSimulado, ErrorIA } = require('../src/ia/cliente');

const columnas = (db, tabla) => db.prepare(`PRAGMA table_info(${tabla})`).all().map(c => c.name);

// ---- Auditoría ----
test('la auditoría guarda el proveedor y el modelo, y el listado los devuelve junto con el motor "proveedor/modelo"', () => {
  const db = new DatabaseSync(':memory:');
  const a = crearAuditoria(db);
  a.registrar({ origen: 'panel', mensaje: 'hola', estado: 'ok', proveedor: 'ollama', modelo: 'qwen2.5:3b' });
  a.registrar({ origen: 'telegram', mensaje: 'chau', estado: 'ok', proveedor: 'anthropic', modelo: 'claude-haiku-5-5' });
  const [segunda, primera] = a.listar();
  assert.deepEqual([primera.proveedor, primera.modelo, primera.motor], ['ollama', 'qwen2.5:3b', 'ollama/qwen2.5:3b']);
  assert.deepEqual([segunda.proveedor, segunda.modelo, segunda.motor], ['anthropic', 'claude-haiku-5-5', 'anthropic/claude-haiku-5-5']);
});

test('sin proveedor ni modelo (por ejemplo, las filas viejas) quedan vacíos y no se inventa un motor', () => {
  const db = new DatabaseSync(':memory:');
  const a = crearAuditoria(db);
  a.registrar({ origen: 'panel', mensaje: 'hola', estado: 'ok' });
  const [f] = a.listar();
  assert.deepEqual([f.proveedor, f.modelo, f.motor], ['', '', '']);
});

test('el proveedor y el modelo se recortan a un largo razonable', () => {
  const db = new DatabaseSync(':memory:');
  const a = crearAuditoria(db);
  a.registrar({ origen: 'panel', estado: 'ok', proveedor: 'x'.repeat(500), modelo: 'y'.repeat(500) });
  const [f] = a.listar();
  assert.ok(f.proveedor.length <= 50 && f.modelo.length <= 100);
});

test('una base anterior (sin esas columnas) se actualiza al arrancar y conserva todas sus filas', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, momento INTEGER NOT NULL, origen TEXT NOT NULL CHECK (origen IN ('panel','telegram')),
      mensaje TEXT NOT NULL DEFAULT '', herramientas TEXT NOT NULL DEFAULT '[]', pasos INTEGER NOT NULL DEFAULT 0,
      latencia_ms INTEGER NOT NULL DEFAULT 0, estado TEXT NOT NULL CHECK (estado IN ('ok','error','circuit_breaker')), motivo TEXT NOT NULL DEFAULT ''
    );
    INSERT INTO audit_logs (momento, origen, mensaje, herramientas, pasos, latencia_ms, estado) VALUES (${Date.now()}, 'panel', 'consulta vieja', '["resumen_caja"]', 2, 900, 'ok');
  `);
  assert.ok(!columnas(db, 'audit_logs').includes('proveedor'));
  const a = crearAuditoria(db);
  assert.ok(columnas(db, 'audit_logs').includes('proveedor') && columnas(db, 'audit_logs').includes('modelo'));
  const [vieja] = a.listar();
  assert.deepEqual([vieja.mensaje, vieja.herramientas, vieja.pasos, vieja.motor], ['consulta vieja', ['resumen_caja'], 2, '']);
  a.registrar({ origen: 'panel', estado: 'ok', proveedor: 'ollama', modelo: 'qwen2.5:3b' });
  assert.equal(a.listar().length, 2);
});

test('arrancar dos veces sobre la misma base no falla ni duplica nada', () => {
  const db = new DatabaseSync(':memory:');
  crearAuditoria(db); crearAuditoria(db);
  crearControlUso(db, { topeTokensMes: 1000, maxMensajesHora: 10 }); crearControlUso(db, { topeTokensMes: 1000, maxMensajesHora: 10 });
  assert.equal(columnas(db, 'audit_logs').filter(c => c === 'proveedor').length, 1);
  assert.equal(columnas(db, 'ia_uso').filter(c => c === 'modelo').length, 1);
});

// ---- Uso ----
test('el control de uso guarda el proveedor y el modelo de cada mensaje', () => {
  const db = new DatabaseSync(':memory:');
  const u = crearControlUso(db, { topeTokensMes: 100000, maxMensajesHora: 50 });
  u.registrar({ canal: 'panel', uso: { entrada: 10, salida: 5 }, proveedor: 'ollama', modelo: 'qwen2.5:3b' });
  u.registrar({ canal: 'panel', uso: { entrada: 1, salida: 1 } });
  const filas = db.prepare('SELECT proveedor, modelo, tokens_entrada FROM ia_uso ORDER BY id').all().map(f => ({ ...f }));
  assert.deepEqual(filas, [{ proveedor: 'ollama', modelo: 'qwen2.5:3b', tokens_entrada: 10 }, { proveedor: '', modelo: '', tokens_entrada: 1 }]);
});

test('una base de uso anterior se actualiza y conserva sus filas y sus totales', () => {
  const db = new DatabaseSync(':memory:');
  const mes = new Date().toISOString().slice(0, 7);
  db.exec(`
    CREATE TABLE ia_uso (id INTEGER PRIMARY KEY AUTOINCREMENT, momento INTEGER NOT NULL, mes TEXT NOT NULL, canal TEXT NOT NULL,
      tokens_entrada INTEGER NOT NULL DEFAULT 0, tokens_salida INTEGER NOT NULL DEFAULT 0);
    INSERT INTO ia_uso (momento, mes, canal, tokens_entrada, tokens_salida) VALUES (${Date.now()}, '${mes}', 'panel', 300, 40);
  `);
  const u = crearControlUso(db, { topeTokensMes: 100000, maxMensajesHora: 50 });
  assert.ok(columnas(db, 'ia_uso').includes('proveedor'));
  assert.equal(u.resumen().tokens, 340);
});

// ---- El agente anota el motor ----
function armar(ia) {
  const db = new DatabaseSync(':memory:');
  const uso = crearControlUso(db, { topeTokensMes: 100000, maxMensajesHora: 50 });
  const propuestas = crearPropuestas(db);
  const auditoria = crearAuditoria(db);
  const herramientas = { definiciones: [{ name: 'resumen_caja', description: 'x', input_schema: { type: 'object' } }], ejecutar: () => ({ ok: true }) };
  const agente = crearAgentePropietaria({ ia, herramientas, uso, propuestas, auditoria });
  return { db, auditoria, conversar: () => agente.conversar({ mensajes: [{ role: 'user', content: '¿cómo vamos?' }], canal: 'panel' }) };
}
const conMotor = (modelo, proveedor, nombre) => Object.assign(modelo, { proveedor, modelo: nombre });

test('el agente anota en la auditoría y en el uso qué proveedor y modelo atendieron la consulta', async () => {
  const a = armar(conMotor(crearModeloSimulado([{ texto: 'Todo bien.', uso: { entrada: 30, salida: 8 } }]), 'ollama', 'qwen2.5:3b'));
  await a.conversar();
  const [f] = a.auditoria.listar();
  assert.deepEqual([f.estado, f.motor], ['ok', 'ollama/qwen2.5:3b']);
  const u = a.db.prepare('SELECT proveedor, modelo FROM ia_uso').get();
  assert.deepEqual({ ...u }, { proveedor: 'ollama', modelo: 'qwen2.5:3b' });
});

test('lo mismo con Claude', async () => {
  const a = armar(conMotor(crearModeloSimulado([{ texto: 'Todo bien.' }]), 'anthropic', 'claude-haiku-5-5'));
  await a.conversar();
  assert.equal(a.auditoria.listar()[0].motor, 'anthropic/claude-haiku-5-5');
});

test('si la IA falla, la ejecución igual queda anotada con el motor que se intentó usar', async () => {
  const a = armar(conMotor(crearModeloSimulado([{ error: new ErrorIA('ia_no_disponible', 'no responde') }]), 'ollama', 'qwen2.5:3b'));
  await a.conversar();
  const [f] = a.auditoria.listar();
  assert.deepEqual([f.estado, f.motivo, f.motor], ['error', 'ia_no_disponible', 'ollama/qwen2.5:3b']);
});

test('un modelo de prueba sin datos de proveedor no rompe nada: queda vacío', async () => {
  const sinDatos = { responder: async () => ({ texto: 'ok', llamadasHerramientas: [], uso: { entrada: 1, salida: 1 }, motivoParada: 'end_turn' }) };
  const a = armar(sinDatos);
  await a.conversar();
  assert.equal(a.auditoria.listar()[0].motor, '');
});
