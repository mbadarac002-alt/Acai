// S2 · Tarjeta "Copia de seguridad": texto de la última descarga y nombre del archivo.
const test = require('node:test');
const assert = require('node:assert');
const { textoEstado, nombreDe } = require('../public/static/respaldo');

const ddmm = iso => iso.slice(0, 10).split('-').reverse().join('/') + iso.slice(10);

test('avisa si nunca se descargó', () => {
  assert.equal(textoEstado({ ultima: null, dias: null, avisar: true }, ddmm), 'Todavía no descargaste ninguna copia. Descargá una ahora.');
});

test('muestra la última descarga y avisa si pasaron más de 7 días', () => {
  assert.equal(textoEstado({ ultima: '2026-11-30 10:15', dias: 0, avisar: false }, ddmm), 'Última copia: 30/11/2026 10:15.');
  assert.equal(textoEstado({ ultima: '2026-11-20 10:15', dias: 10, avisar: true }, ddmm),
    'Última copia: 20/11/2026 10:15. Pasaron más de 7 días: descargá una nueva.');
});

test('toma el nombre del archivo que manda el servidor, con uno de reserva', () => {
  assert.equal(nombreDe('attachment; filename="acai-copia-2026-11-30-1015.db"'), 'acai-copia-2026-11-30-1015.db');
  assert.equal(nombreDe(null), 'acai-copia.db');
});
