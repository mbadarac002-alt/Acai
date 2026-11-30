// D7b · Documentación interactiva de la API (OpenAPI + Swagger UI) en /api-docs, solo para el propietario.
// La documentación tiene que ser válida, coincidir con las rutas reales y tener ejemplos que funcionen.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-docs-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.OWNER_EMAIL = 'dueno@example.com';
const app = require('../src/server');
const delivery = require('../src/delivery');
const caja = require('../src/caja');
const asistente = require('../src/asistente');
const spec = require('../src/openapi');

let base, server;
const auth = 'Basic ' + Buffer.from('admin:admin').toString('base64');
test.before(() => new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
test.after(() => { server.close(); });

const METODOS = ['get', 'put', 'post', 'patch', 'delete'];
const operaciones = () => Object.entries(spec.paths).flatMap(([ruta, ops]) => METODOS.filter(m => ops[m]).map(m => ({ ruta, metodo: m, op: ops[m] })));
const clave = (metodo, ruta) => `${metodo.toUpperCase()} ${ruta}`;

// ---- Acceso ----
test('la documentación y su archivo requieren clave', async () => {
  assert.equal((await fetch(base + '/api-docs')).status, 401);
  assert.equal((await fetch(base + '/api-docs/openapi.json')).status, 401);
});

test('con clave, /api-docs muestra la pantalla interactiva y /api-docs/openapi.json el archivo', async () => {
  const html = await fetch(base + '/api-docs', { headers: { Authorization: auth } });
  assert.equal(html.status, 200);
  assert.match(html.headers.get('content-type'), /text\/html/);
  const texto = await html.text();
  assert.match(texto, /swagger-ui/);
  assert.match(texto, /\/api-docs\/openapi\.json/);
  assert.match(texto, /https:\/\/cdn\.jsdelivr\.net\/npm\/swagger-ui-dist@\d+\.\d+\.\d+\//, 'la versión del CDN está fija');

  const json = await fetch(base + '/api-docs/openapi.json', { headers: { Authorization: auth } });
  assert.equal(json.status, 200);
  assert.match(json.headers.get('content-type'), /application\/json/);
  const doc = await json.json();
  assert.equal(doc.openapi, '3.0.3');
  assert.deepEqual(doc.paths && Object.keys(doc.paths), Object.keys(spec.paths));
});

// ---- Validez ----
test('el documento tiene lo básico de OpenAPI: versión, información, servidor, seguridad y etiquetas', () => {
  assert.equal(spec.openapi, '3.0.3');
  assert.ok(spec.info.title && spec.info.version && spec.info.description);
  assert.deepEqual(spec.servers.map(s => s.url), ['/api/admin']);
  assert.ok(spec.components.securitySchemes.basicAuth);
  assert.deepEqual(spec.security, [{ basicAuth: [] }]);
  assert.ok(spec.tags.length >= 4);
});

test('cada operación tiene resumen, descripción, etiqueta conocida y respuestas con un éxito y el 401', () => {
  const etiquetas = new Set(spec.tags.map(t => t.name));
  assert.ok(operaciones().length >= 20, `solo hay ${operaciones().length} operaciones`);
  for (const { ruta, metodo, op } of operaciones()) {
    const id = clave(metodo, ruta);
    assert.ok(op.summary && op.summary.length > 3, `${id}: falta el resumen`);
    assert.ok(op.description && op.description.length > 10, `${id}: falta la descripción`);
    assert.ok(op.tags.length === 1 && etiquetas.has(op.tags[0]), `${id}: etiqueta desconocida`);
    assert.ok(Object.keys(op.responses).some(c => /^2\d\d$/.test(c)), `${id}: ninguna respuesta de éxito`);
    assert.ok(op.responses['401'], `${id}: falta documentar el 401`);
  }
});

test('cada parámetro de ruta {x} está declarado, y los cuerpos tienen un ejemplo', () => {
  for (const { ruta, metodo, op } of operaciones()) {
    const id = clave(metodo, ruta);
    for (const [, nombre] of ruta.matchAll(/\{(\w+)\}/g)) {
      assert.ok((op.parameters || []).some(p => p.name === nombre && p.in === 'path' && p.required === true), `${id}: falta el parámetro ${nombre}`);
    }
    if (op.requestBody) {
      const cuerpo = op.requestBody.content['application/json'];
      assert.ok(cuerpo.schema, `${id}: el cuerpo no tiene esquema`);
      assert.ok(cuerpo.example && typeof cuerpo.example === 'object', `${id}: el cuerpo no tiene ejemplo`);
    }
  }
});

test('todas las referencias ($ref) apuntan a algo que existe', () => {
  const recorrer = (nodo, ruta = '') => {
    if (Array.isArray(nodo)) return nodo.forEach((x, i) => recorrer(x, `${ruta}[${i}]`));
    if (nodo && typeof nodo === 'object') {
      if (typeof nodo.$ref === 'string') {
        const [, tipo, nombre] = nodo.$ref.match(/^#\/components\/(\w+)\/(.+)$/) || [];
        assert.ok(tipo && spec.components[tipo]?.[nombre], `referencia rota en ${ruta}: ${nodo.$ref}`);
      }
      Object.entries(nodo).forEach(([k, v]) => recorrer(v, `${ruta}/${k}`));
    }
  };
  recorrer(spec);
});

// ---- Coincidencia con las rutas reales ----
const rutasReales = (router, prefijo) => router.stack.filter(l => l.route).flatMap(l =>
  Object.keys(l.route.methods).filter(m => l.route.methods[m]).map(m => clave(m, prefijo + l.route.path.replace(/:(\w+)/g, '{$1}'))));

test('todas las rutas de delivery y de caja (más configuración y puntos de venta) están documentadas', () => {
  const documentadas = new Set(operaciones().map(({ ruta, metodo }) => clave(metodo, ruta)));
  const reales = [...rutasReales(delivery.router, '/delivery'), ...rutasReales(caja.router, '/caja'),
    'GET /config', 'PUT /config', 'GET /puntos-venta', 'GET /respaldo', 'GET /respaldo/estado', 'GET /avisos'];
  assert.ok(reales.length >= 20);
  const faltan = reales.filter(r => !documentadas.has(r));
  assert.deepEqual(faltan, [], 'rutas sin documentar: ' + faltan.join(', '));
});

test('no hay rutas documentadas de delivery o de caja que no existan', () => {
  const reales = new Set([...rutasReales(delivery.router, '/delivery'), ...rutasReales(caja.router, '/caja'), 'GET /config', 'PUT /config', 'GET /puntos-venta']);
  const sobran = operaciones().map(({ ruta, metodo }) => clave(metodo, ruta)).filter(r => /^\w+ \/(delivery|caja)\//.test(r) && !reales.has(r));
  assert.deepEqual(sobran, [], 'documentadas pero inexistentes: ' + sobran.join(', '));
});

test('todas las rutas del asistente están documentadas, y no sobra ninguna', () => {
  const reales = rutasReales(asistente.router, '/asistente').sort();
  const documentadas = operaciones().map(({ ruta, metodo }) => clave(metodo, ruta)).filter(r => / \/asistente\//.test(r)).sort();
  assert.equal(reales.length, 7);
  assert.deepEqual(documentadas, reales);
});

// ---- Los ejemplos funcionan ----
const adm = (ruta, metodo, body) => fetch(base + '/api/admin' + ruta, {
  method: metodo, headers: { 'Content-Type': 'application/json', Authorization: auth }, body: body === undefined ? undefined : JSON.stringify(body),
});
const ejemplo = (ruta, metodo) => spec.paths[ruta][metodo].requestBody.content['application/json'].example;
const ejecutar = async (ruta, metodo, rutaReal, esperado) => {
  const r = await adm(rutaReal ?? ruta, metodo.toUpperCase(), ejemplo(ruta, metodo));
  assert.equal(r.status, esperado, `${clave(metodo, ruta)} con su ejemplo: ${JSON.stringify(await r.clone().json())}`);
  return r.json();
};

test('los ejemplos de delivery funcionan en orden: configurar precios, cargar, editar, cobrar, corregir el cobro y eliminar', async () => {
  await ejecutar('/config', 'put', undefined, 200);
  const p = await ejecutar('/delivery/pedidos', 'post', undefined, 201);
  assert.equal(p.total, 23000, 'el ejemplo de alta es el pedido de 23.000 del spec');
  const id = p.id;
  await ejecutar('/delivery/pedidos/{id}', 'put', `/delivery/pedidos/${id}`, 200);
  const c = await ejecutar('/delivery/pedidos/{id}', 'patch', `/delivery/pedidos/${id}`, 200);
  assert.equal(c.estado, 'cobrado');
  await ejecutar('/delivery/pedidos/{id}/cobro', 'patch', `/delivery/pedidos/${id}/cobro`, 200);
  const e = await ejecutar('/delivery/pedidos/{id}', 'delete', `/delivery/pedidos/${id}`, 200);
  assert.ok(e.eliminado_en);
});

test('los ejemplos de caja funcionan: cargar, corregir y eliminar un cierre y un gasto', async () => {
  const cierre = await ejecutar('/caja/cierres', 'post', undefined, 201);
  await ejecutar('/caja/cierres/{id}', 'put', `/caja/cierres/${cierre.id}`, 200);
  await ejecutar('/caja/cierres/{id}', 'delete', `/caja/cierres/${cierre.id}`, 200);
  const gasto = await ejecutar('/caja/gastos', 'post', undefined, 201);
  await ejecutar('/caja/gastos/{id}', 'put', `/caja/gastos/${gasto.id}`, 200);
  await ejecutar('/caja/gastos/{id}', 'delete', `/caja/gastos/${gasto.id}`, 200);
});

test('las consultas documentadas responden: configuración, puntos de venta, categorías, precios, cierres, gastos, delivery y resumen', async () => {
  const consultas = ['/config', '/puntos-venta', '/caja/categorias', '/caja/precios', '/respaldo/estado', '/respaldo', '/avisos', '/caja/cierres', '/caja/gastos', '/delivery/pedidos',
    '/caja/resumen?desde=2025-01-01&hasta=2025-12-31', '/caja/resumen?desde=2025-11-01&hasta=2025-11-30&agrupar=semana'];
  for (const c of consultas) assert.equal((await adm(c, 'GET')).status, 200, c);
});

// ---- Uso real de la pantalla ----
test('los filtros opcionales no traen ejemplos precargados (si no, "Try it out" filtraría el listado sin querer)', () => {
  for (const { ruta, metodo, op } of operaciones()) {
    for (const p of (op.parameters || []).filter(p => p.in === 'query' && !p.required)) {
      assert.ok(p.example === undefined && p.schema?.example === undefined, `${clave(metodo, ruta)}: el filtro "${p.name}" trae un ejemplo precargado`);
    }
  }
});

test('los parámetros obligatorios de consulta sí traen ejemplo, para poder ejecutarlos directo', () => {
  for (const { ruta, metodo, op } of operaciones()) {
    for (const p of (op.parameters || []).filter(p => p.in === 'query' && p.required)) {
      assert.ok(p.example !== undefined || p.schema?.example !== undefined, `${clave(metodo, ruta)}: al parámetro obligatorio "${p.name}" le falta un ejemplo`);
    }
  }
});
