// Listado de pedidos mayoristas con filtros. Devuelve { status, cuerpo }; lo usan la ruta del panel y el asistente.
const { db } = require('./db');

const ESTADOS = ['recibido', 'en_proceso', 'entregado', 'cobrado'];
const normalizarTexto = s => String(s).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

function listarPedidosMayoristas(query) {
  const q = k => String(query[k] || '').trim();
  const estado = q('estado');
  const dni = q('dni').replace(/\D/g, '');
  const nombre = q('nombre');
  const comentario = q('comentario');
  const descuento = q('descuento');
  const eliminados = q('eliminados'); // '' = solo activos | 'solo' = solo eliminados | 'todos' = ambos
  const fechas = { desde: q('desde'), hasta: q('hasta'), entrega_desde: q('entrega_desde'), entrega_hasta: q('entrega_hasta') };

  const errores = [];
  if (estado && !ESTADOS.includes(estado)) errores.push('Estado inválido.');
  if (descuento && !['con', 'sin'].includes(descuento)) errores.push('Filtro de descuento inválido.');
  if (eliminados && !['solo', 'todos'].includes(eliminados)) errores.push('Filtro de eliminados inválido.');
  for (const [k, v] of Object.entries(fechas)) {
    if (v && !(/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')))) errores.push(`Fecha inválida (${k}).`);
  }
  if (fechas.desde && fechas.hasta && fechas.desde > fechas.hasta) errores.push('"Pedido desde" debe ser anterior o igual a "pedido hasta".');
  if (fechas.entrega_desde && fechas.entrega_hasta && fechas.entrega_desde > fechas.entrega_hasta) errores.push('"Entrega desde" debe ser anterior o igual a "entrega hasta".');
  if (errores.length) return { status: 400, cuerpo: { errores } };

  const esc = s => s.replace(/[\\%_]/g, '\\$&');
  const where = [];
  const params = [];
  if (eliminados === '') where.push('p.eliminado_en IS NULL');
  if (eliminados === 'solo') where.push('p.eliminado_en IS NOT NULL');
  if (estado) { where.push('p.estado = ?'); params.push(estado); }
  if (dni) { where.push("c.dni LIKE ? ESCAPE '\\'"); params.push(`%${esc(dni)}%`); }
  if (fechas.desde) { where.push('p.fecha_pedido >= ?'); params.push(fechas.desde); }
  if (fechas.hasta) { where.push('p.fecha_pedido <= ?'); params.push(fechas.hasta); }
  if (fechas.entrega_desde) { where.push('p.fecha_entrega >= ?'); params.push(fechas.entrega_desde); }
  if (fechas.entrega_hasta) { where.push('p.fecha_entrega <= ?'); params.push(fechas.entrega_hasta); }
  if (descuento === 'con') where.push('p.descuento_pct > 0');
  if (descuento === 'sin') where.push('p.descuento_pct = 0');

  let rows = db.prepare(`
    SELECT p.*, c.nombre, c.dni, c.telefono, c.direccion
    FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY p.id DESC`).all(...params);
  // Nombre y comentarios se comparan sin mayúsculas ni acentos (SQLite no los normaliza), por eso se filtran acá.
  if (nombre) {
    const buscado = normalizarTexto(nombre);
    rows = rows.filter(r => normalizarTexto(r.nombre).includes(buscado));
  }
  if (comentario) {
    const buscado = normalizarTexto(comentario);
    rows = rows.filter(r => normalizarTexto(r.comentarios).includes(buscado));
  }
  return { status: 200, cuerpo: rows };
}

module.exports = { listarPedidosMayoristas };
