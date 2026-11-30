// R3 · Tarjeta "Últimos avisos": textos de cada fila.
const test = require('node:test');
const assert = require('node:assert');
const { filaAviso } = require('../public/static/avisos');

const ddmm = iso => iso.slice(0, 10).split('-').reverse().join('/') + iso.slice(10);
const base = { momento: '2026-11-29 14:05', pedido_id: 12, canal: 'mail', estado: 'enviado', intentos: 1, motivo: '' };

test('muestra fecha, pedido, canal, estado e intentos', () => {
  assert.deepEqual(filaAviso(base, ddmm), ['29/11/2026 14:05', 'Pedido #12', 'Mail', 'Enviado', '1 intento']);
});

test('traduce cada estado y el motivo de la falla', () => {
  const estado = (cambios) => filaAviso({ ...base, ...cambios }, ddmm)[3];
  assert.equal(estado({ estado: 'pendiente' }), 'Enviando');
  assert.equal(estado({ estado: 'no_configurado' }), 'Sin configurar');
  assert.equal(estado({ estado: 'interrumpido' }), 'Interrumpido');
  assert.equal(estado({ estado: 'fallido', motivo: 'tiempo_agotado' }), 'Falló (sin respuesta)');
  assert.equal(estado({ estado: 'fallido', motivo: 'red' }), 'Falló (sin conexión)');
  assert.equal(estado({ estado: 'fallido', motivo: 'http_503' }), 'Falló (el servicio no funciona)');
  assert.equal(estado({ estado: 'fallido', motivo: 'http_403' }), 'Falló (rechazado: revisar la configuración)');
  assert.equal(estado({ estado: 'fallido', motivo: 'smtp_550' }), 'Falló (smtp_550)');
});

test('el plural de intentos y el canal Telegram', () => {
  const f = filaAviso({ ...base, canal: 'telegram', intentos: 4 }, ddmm);
  assert.deepEqual([f[2], f[4]], ['Telegram', '4 intentos']);
});
