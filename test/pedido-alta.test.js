// P4 · Alta de pedidos mayoristas desde el panel: usa la misma operación del servidor que la página de los clientes,
// así que el precio, el descuento y la fecha de entrega dan lo mismo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-alta-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
const app = require('../src/server');
let base, server;
test.before(() => new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
test.after(() => { server.close(); });

const leer = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('el formulario del panel y el de los clientes envían a la misma operación y con los mismos campos', () => {
  const panel = leer('static/pedido-alta.js'), cliente = leer('index.html'), admin = leer('admin.html');
  assert.match(panel, /fetch\('\/api\/pedidos', \{ method: 'POST'/);
  assert.match(cliente, /fetch\('\/api\/pedidos', \{ method: 'POST'/);
  for (const campo of ['nombre', 'dni', 'direccion', 'telefono', 'cantidad', 'comentarios']) {
    assert.match(panel, new RegExp(`${campo}:`), 'panel envía ' + campo);
    assert.match(admin, new RegExp(`id="pa_${campo}"`), 'formulario tiene ' + campo);
  }
});

test('dos pedidos iguales de dos clientes distintos dan el mismo precio, descuento y fecha', async () => {
  const cuerpo = dni => ({ nombre: 'Kiosco Sur', dni, direccion: 'Calle 1', telefono: '223 444-1111', cantidad: 25, comentarios: '' });
  const enviar = async dni => (await fetch(base + '/api/pedidos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo(dni)) })).json();
  const a = await enviar('30111222'), b = await enviar('30111223');
  for (const k of ['precio_unitario', 'subtotal', 'descuento_pct', 'descuento_monto', 'total', 'fecha_entrega', 'baldes_acumulados']) assert.equal(a[k], b[k], k);
});
