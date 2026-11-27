// P2 · Menú del panel: secciones, sección activa según la dirección (#...) y sintaxis de los archivos de pantalla.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const M = require('../public/static/menu.js');

test('el menú tiene las 8 secciones en el orden pedido', () => {
  assert.deepEqual(M.SECCIONES.map(s => s.id), ['inicio', 'pedidos', 'delivery', 'carros', 'gastos', 'resumen', 'asistente', 'config']);
  assert.deepEqual(M.SECCIONES.map(s => s.nombre), ['Inicio', 'Gestión pedidos', 'Gestión delivery', 'Gestión carros', 'Gastos generales', 'Resumen general', 'Asistente', 'Configuración']);
});

test('seccionDeHash: sección válida, con o sin #; cualquier otra cosa lleva a Inicio', () => {
  assert.equal(M.seccionDeHash('#delivery'), 'delivery');
  assert.equal(M.seccionDeHash('resumen'), 'resumen');
  for (const h of ['', '#', '#nada', undefined, null, '#DELIVERY ', '#__proto__']) assert.equal(M.seccionDeHash(h), 'inicio', String(h));
});

test('las secciones de la caja usan la vista que les corresponde', () => {
  const vista = id => M.SECCIONES.find(s => s.id === id).vistaCaja;
  assert.deepEqual([vista('carros'), vista('gastos'), vista('resumen')], ['cierre', 'gastos', 'resumen']);
  assert.equal(M.SECCIONES.find(s => s.id === 'pedidos').vistaCaja, undefined);
});

test('cada sección apunta a bloques que existen en admin.html y cada botón del menú existe', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
  for (const s of M.SECCIONES) {
    assert.match(html, new RegExp(`data-seccion="${s.id}"`), 'botón ' + s.id);
    for (const b of s.bloques) assert.match(html, new RegExp(`id="${b}"`), `bloque ${b} de ${s.id}`);
  }
});

test('los archivos JavaScript de la pantalla no tienen errores de sintaxis', () => {
  const dir = path.join(__dirname, '..', 'public', 'static');
  for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
    assert.doesNotThrow(() => new vm.Script(fs.readFileSync(path.join(dir, f), 'utf8'), { filename: f }), f);
  }
});
