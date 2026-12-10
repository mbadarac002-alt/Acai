// O6 · El tope mensual de tokens aplica solo a Claude; el límite por hora, a los dos (spec-ia-compose, regla 8).
// El tope existe para cuidar el gasto: un modelo local no cuesta plata, así que ni cuenta para el tope ni lo bloquea.
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const { crearControlUso } = require('../src/ia/uso');
const { crearAuditoria } = require('../src/ia/auditoria');
const { crearPropuestas } = require('../src/ia/propuestas');
const { crearAgentePropietaria } = require('../src/ia/agente-propietaria');
const { crearModeloSimulado } = require('../src/ia/cliente');

const TOPE = 1000;
const armarUso = (extra = {}) => crearControlUso(new DatabaseSync(':memory:'), { topeTokensMes: TOPE, maxMensajesHora: 5, ...extra });
const gasto = (u, proveedor, tokens, canal = 'panel') => u.registrar({ canal, uso: { entrada: tokens, salida: 0 }, proveedor, modelo: 'x' });

test('con Claude el tope mensual bloquea como siempre', () => {
  const u = armarUso();
  gasto(u, 'anthropic', TOPE);
  assert.deepEqual(u.verificar({ proveedor: 'anthropic' }), { ok: false, motivo: 'tope_mensual', porcentaje: 100 });
});

test('los tokens de Ollama no cuentan para el tope: ni suman al porcentaje ni lo bloquean', () => {
  const u = armarUso({ maxMensajesHora: 50 });
  gasto(u, 'ollama', TOPE * 10);
  const r = u.resumen();
  assert.equal(r.tokens, 0, 'lo que cuenta para el tope no incluye al modelo local');
  assert.equal(r.porcentaje, 0);
  assert.equal(r.tokensLocales, TOPE * 10, 'pero el uso local se informa aparte');
  assert.equal(r.mensajes, 1, 'y el mensaje sí se cuenta');
  assert.equal(u.verificar({ proveedor: 'anthropic' }).ok, true);
});

test('con Ollama no bloquea el tope aunque Claude ya lo haya agotado, y no muestra aviso de gasto', () => {
  const u = armarUso();
  gasto(u, 'anthropic', TOPE);
  assert.equal(u.verificar({ proveedor: 'anthropic' }).motivo, 'tope_mensual');
  assert.deepEqual(u.verificar({ proveedor: 'ollama' }), { ok: true, aviso: false, porcentaje: 100 });
});

test('el límite de mensajes por hora aplica a los dos proveedores, contando todos los mensajes', () => {
  const u = armarUso({ maxMensajesHora: 4 });
  gasto(u, 'ollama', 10); gasto(u, 'ollama', 10); gasto(u, 'anthropic', 10); gasto(u, 'ollama', 10);
  assert.equal(u.verificar({ proveedor: 'ollama' }).motivo, 'limite_horario');
  assert.equal(u.verificar({ proveedor: 'anthropic' }).motivo, 'limite_horario');
});

test('sin indicar proveedor (y las filas viejas, sin proveedor) todo funciona como antes: cuentan para el tope', () => {
  const u = armarUso();
  u.registrar({ canal: 'panel', uso: { entrada: TOPE, salida: 0 } });   // fila sin proveedor
  assert.equal(u.resumen().tokens, TOPE);
  assert.equal(u.verificar().motivo, 'tope_mensual');
  assert.equal(u.verificar({ proveedor: 'anthropic' }).motivo, 'tope_mensual');
});

test('los modelos simulados de las pruebas cuentan para el tope, igual que antes', () => {
  const u = armarUso();
  gasto(u, 'simulado', TOPE);
  assert.equal(u.verificar({ proveedor: 'simulado' }).motivo, 'tope_mensual');
});

test('el aviso del 80 % mira solo el gasto de Claude', () => {
  const u = armarUso({ maxMensajesHora: 50 });
  gasto(u, 'anthropic', TOPE * 0.85);
  assert.equal(u.verificar({ proveedor: 'anthropic' }).aviso, true);
  const v = armarUso({ maxMensajesHora: 50 });
  gasto(v, 'ollama', TOPE * 5);
  assert.equal(v.verificar({ proveedor: 'anthropic' }).aviso, false);
});

// ---- El agente respeta la regla ----
function armarAgente(proveedor, usoPrevio) {
  const db = new DatabaseSync(':memory:');
  const uso = crearControlUso(db, { topeTokensMes: TOPE, maxMensajesHora: 50 });
  usoPrevio(uso);
  const ia = Object.assign(crearModeloSimulado([{ texto: 'Todo bien.' }]), { proveedor, modelo: 'm' });
  const agente = crearAgentePropietaria({
    ia, uso, propuestas: crearPropuestas(db), auditoria: crearAuditoria(db),
    herramientas: { definiciones: [{ name: 'resumen_caja', description: 'x', input_schema: { type: 'object' } }], ejecutar: () => ({}) },
  });
  return { ia, conversar: () => agente.conversar({ mensajes: [{ role: 'user', content: 'hola' }], canal: 'panel' }) };
}

test('el agente con Claude se bloquea al llegar al tope y no llama al modelo', async () => {
  const a = armarAgente('anthropic', (u) => gasto(u, 'anthropic', TOPE));
  const r = await a.conversar();
  assert.equal(r.bloqueado, 'tope_mensual');
  assert.equal(a.ia.llamadas.length, 0);
});

test('el agente con Ollama sigue respondiendo aunque el tope de Claude esté agotado', async () => {
  const a = armarAgente('ollama', (u) => gasto(u, 'anthropic', TOPE));
  const r = await a.conversar();
  assert.equal(r.bloqueado, undefined);
  assert.equal(r.texto, 'Todo bien.');
  assert.equal(a.ia.llamadas.length, 1);
});
