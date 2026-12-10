// O9 · Si el modelo no responde nada (pasó con el modelo local), la propietaria ve un aviso claro y no una burbuja en blanco.
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const { crearControlUso } = require('../src/ia/uso');
const { crearAuditoria } = require('../src/ia/auditoria');
const { crearPropuestas } = require('../src/ia/propuestas');
const { crearAgentePropietaria } = require('../src/ia/agente-propietaria');
const { crearModeloSimulado } = require('../src/ia/cliente');

function armar(respuestas) {
  const db = new DatabaseSync(':memory:');
  const ia = crearModeloSimulado(respuestas);
  const agente = crearAgentePropietaria({
    ia, uso: crearControlUso(db, { topeTokensMes: 1000000, maxMensajesHora: 50 }), propuestas: crearPropuestas(db), auditoria: crearAuditoria(db),
    herramientas: { definiciones: [{ name: 'resumen_caja', description: 'x', input_schema: { type: 'object' } }], ejecutar: () => ({ ok: true }) },
  });
  return () => agente.conversar({ mensajes: [{ role: 'user', content: 'cuánto vendimos?' }], canal: 'panel' });
}

for (const [nombre, texto] of [['vacío', ''], ['solo espacios', '  \n '], ['ausente', undefined]]) {
  test(`un texto ${nombre} sin pedir herramientas devuelve el aviso de "sin respuesta", no una burbuja en blanco`, async () => {
    const r = await armar([{ texto }])();
    assert.ok(r.texto && r.texto.trim().length > 10, `texto: ${JSON.stringify(r.texto)}`);
    assert.match(r.texto, /reformul|no pude|de nuevo/i);
    assert.deepEqual(r.propuestas, []);
  });
}

test('un texto normal no se toca', async () => {
  const r = await armar([{ texto: 'Vendimos $30.000.' }])();
  assert.equal(r.texto, 'Vendimos $30.000.');
});
