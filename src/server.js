const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { db, getConfig, setConfig } = require('./db');
const { ahoraLocal, calcularFechaEntrega, calcularPrecio, mesDe, nombreDia } = require('./reglas');
const caja = require('./caja');
const { validarPreciosPotes } = require('./delivery-reglas');
const delivery = require('./delivery');
const asistente = require('./asistente');
const telegramWebhook = require('./telegram-webhook');
const { listarPedidosMayoristas } = require('./pedidos-lectura');
const docs = require('./docs');
const { crearRespaldo } = require('./respaldo');
const { crearProtecciones, ipDe, rechazar } = require('./protecciones');
const { crearAvisos } = require('./avisos');
const { enviarMail } = require('./mailer');
const { enviarTelegram, normalizarChatId, hayToken } = require('./telegram');

const app = express();
const protecciones = crearProtecciones();
app.use(protecciones.cabeceras);
app.use(express.json());

const respaldo = crearRespaldo(db); // copia de seguridad descargable desde el panel
app.locals.respaldo = respaldo;
// Avisos de pedidos nuevos: en segundo plano y con reintentos (INV-07).
const avisos = crearAvisos(db);
app.locals.avisos = avisos;

const ESTADOS = ['recibido', 'en_proceso', 'entregado', 'cobrado'];
const MAX_BALDES = 50;
const MAX_COMENTARIOS = 300;
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin';

const normalizarTexto = s => String(s).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const fmtPesos = n => '$' + Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtFecha = iso => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };

// ---------- Autenticación simple (HTTP Basic) para el panel del propietario ----------
function requireAdmin(req, res, next) {
  const [type, token] = (req.headers.authorization || '').split(' ');
  if (type === 'Basic' && token) {
    const ip = ipDe(req);
    const falta = protecciones.clavesFallidas.espera(ip);
    if (falta) return rechazar(res, falta, 'Demasiados intentos con una contraseña incorrecta. Esperá unos minutos.');
    const [u, ...p] = Buffer.from(token, 'base64').toString().split(':');
    if (u === ADMIN_USER && p.join(':') === ADMIN_PASSWORD) return next();
    protecciones.clavesFallidas.anotar(ip);
  }
  res.set('WWW-Authenticate', 'Basic realm="Panel Acai"').status(401).send('Autenticación requerida');
}

// ---------- Página pública ----------
app.get('/', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));
app.get('/admin', requireAdmin, (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'admin.html')));
app.use('/api-docs', requireAdmin, docs.router); // documentación interactiva de la API, solo para el propietario
app.use('/static', express.static(path.join(__dirname, '..', 'public', 'static')));

// Control de salud para el contenedor o la plataforma: sin contraseña y sin datos.
const { version } = require('../package.json');
app.get('/health', (req, res) => {
  try {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok', service: 'acai', version });
  } catch (e) {
    console.error('[health] La base no responde:', e.message);
    res.status(503).json({ status: 'error', service: 'acai' });
  }
});

app.get('/api/precio', (req, res) => {
  const c = getConfig();
  res.json({ precio_balde: c.precio_balde });
});

app.post('/api/pedidos', protecciones.limitarPedidos, (req, res) => {
  const nombre = String(req.body.nombre || '').trim();
  const dni = String(req.body.dni || '').replace(/\D/g, '');
  const direccion = String(req.body.direccion || '').trim();
  const telefono = String(req.body.telefono || '').trim();
  const cantidad = Number(req.body.cantidad);
  const comentarios = String(req.body.comentarios || '').trim();

  const errores = [];
  if (comentarios.length > MAX_COMENTARIOS) errores.push(`Los comentarios no pueden superar los ${MAX_COMENTARIOS} caracteres.`);
  if (!nombre) errores.push('El nombre es obligatorio.');
  if (!/^\d{7,9}$/.test(dni)) errores.push('El DNI debe tener entre 7 y 9 dígitos.');
  if (!direccion) errores.push('La dirección es obligatoria.');
  if (!/^[\d\s+()-]{6,}$/.test(telefono)) errores.push('El teléfono no es válido.');
  if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > MAX_BALDES) errores.push(`La cantidad de baldes debe ser un número entero mayor a 0 y hasta ${MAX_BALDES}.`);
  if (errores.length) return res.status(400).json({ errores });

  const config = getConfig();
  const ahora = ahoraLocal();
  let resultado;

  db.exec('BEGIN IMMEDIATE');
  try {
    // 1. Cliente: si es su primer pedido se registra; si ya existe se actualizan sus datos de contacto.
    let cliente = db.prepare('SELECT * FROM clientes WHERE dni = ?').get(dni);
    const esNuevo = !cliente;
    if (esNuevo) {
      const r = db.prepare('INSERT INTO clientes (dni, nombre, direccion, telefono, creado_en) VALUES (?, ?, ?, ?, ?)')
        .run(dni, nombre, direccion, telefono, `${ahora.fecha} ${ahora.hora}`);
      cliente = { id: Number(r.lastInsertRowid), dni, nombre, direccion, telefono };
    } else {
      db.prepare('UPDATE clientes SET nombre = ?, direccion = ?, telefono = ? WHERE id = ?')
        .run(nombre, direccion, telefono, cliente.id);
    }

    // 2. Precio y descuento según baldes acumulados en el mes calendario actual.
    const baldesPrevios = db.prepare(
      'SELECT COALESCE(SUM(cantidad), 0) AS total FROM pedidos WHERE cliente_id = ? AND substr(fecha_pedido, 1, 7) = ? AND eliminado_en IS NULL'
    ).get(cliente.id, mesDe(ahora.fecha)).total;
    const precio = calcularPrecio({ cantidad, baldesPrevios, config });
    const fechaEntrega = calcularFechaEntrega(ahora, config.hora_corte);

    // 3. Registrar el pedido.
    const r = db.prepare(`
      INSERT INTO pedidos (cliente_id, cantidad, precio_unitario, subtotal, baldes_acumulados, descuento_pct,
                           descuento_monto, total, fecha_pedido, creado_en, fecha_entrega, estado, actualizado_en, comentarios)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'recibido', ?, ?)`
    ).run(cliente.id, cantidad, precio.precio_unitario, precio.subtotal, precio.baldes_acumulados, precio.descuento_pct,
          precio.descuento_monto, precio.total, ahora.fecha, `${ahora.fecha} ${ahora.hora}`, fechaEntrega,
          `${ahora.fecha} ${ahora.hora}`, comentarios);
    db.exec('COMMIT');

    resultado = { pedido_id: Number(r.lastInsertRowid), cliente_nuevo: esNuevo, cliente, cantidad, comentarios, fecha_entrega: fechaEntrega, ...precio };
  } catch (e) {
    db.exec('ROLLBACK');
    console.error(e);
    return res.status(500).json({ errores: ['No se pudo registrar el pedido. Intente nuevamente.'] });
  }

  res.status(201).json(resultado);

  // 4. Avisar por el/los canal(es) elegidos en el panel, en segundo plano: el cliente no espera.
  //    Cada canal es independiente, se reintenta si falla y el pedido queda registrado igual.
  const asunto = `Nuevo pedido #${resultado.pedido_id} - ${resultado.cantidad} baldes - ${nombre}`;
  const resumenTelegram = [
    `Nuevo pedido #${resultado.pedido_id}${resultado.cliente_nuevo ? ' (cliente nuevo)' : ''}`,
    `${nombre} - DNI ${dni}`,
    `${resultado.cantidad} baldes - Total ${fmtPesos(resultado.total)}`,
    `Entrega: ${nombreDia(resultado.fecha_entrega)} ${fmtFecha(resultado.fecha_entrega)}`,
    ...(comentarios ? [`Comentarios: ${comentarios}`] : []),
  ].join('\n');
  const canal = config.canal_notificacion;
  const envios = [];
  if (canal === 'mail' || canal === 'ambos') {
    envios.push(['mail', (intento) => enviarMail({
      ...intento,
      to: config.email_propietario,
      subject: asunto,
      text: [
        `Se recibió un nuevo pedido.`,
        ``,
        `Pedido #${resultado.pedido_id}`,
        `Cliente: ${nombre}${resultado.cliente_nuevo ? ' (CLIENTE NUEVO)' : ''}`,
        `DNI: ${dni}`,
        `Dirección: ${direccion}`,
        `Teléfono: ${telefono}`,
        ``,
        `Cantidad: ${resultado.cantidad} baldes x ${fmtPesos(resultado.precio_unitario)}`,
        `Subtotal: ${fmtPesos(resultado.subtotal)}`,
        resultado.descuento_pct > 0
          ? `Descuento ${resultado.descuento_pct}% (${resultado.baldes_acumulados} baldes acumulados): -${fmtPesos(resultado.descuento_monto)}`
          : `Sin descuento`,
        `Total: ${fmtPesos(resultado.total)}`,
        ``,
        `Entrega: ${nombreDia(resultado.fecha_entrega)} ${fmtFecha(resultado.fecha_entrega)}`,
        ...(comentarios ? [``, `Comentarios del cliente:`, comentarios] : []),
      ].join('\n'),
    })]);
  }
  if (canal === 'telegram' || canal === 'ambos') {
    envios.push(['telegram', ({ signal }) => enviarTelegram({ chatId: config.telegram_chat_id, text: resumenTelegram, signal })]);
  }
  for (const [nombreCanal, enviar] of envios) avisos.disparar({ pedidoId: resultado.pedido_id, canal: nombreCanal, enviar });
});

// Historial de pedidos del cliente, identificado por DNI, con filtro opcional por fecha del pedido.
app.get('/api/mis-pedidos', protecciones.limitarConsultas, (req, res) => {
  const dni = String(req.query.dni || '').replace(/\D/g, '');
  const desde = String(req.query.desde || '');
  const hasta = String(req.query.hasta || '');
  const errores = [];
  if (!/^\d{7,9}$/.test(dni)) errores.push('El DNI debe tener entre 7 y 9 dígitos.');
  const fechaOk = f => f === '' || (/^\d{4}-\d{2}-\d{2}$/.test(f) && !Number.isNaN(Date.parse(f + 'T00:00:00Z')));
  if (!fechaOk(desde) || !fechaOk(hasta)) errores.push('Las fechas deben tener formato AAAA-MM-DD.');
  else if (desde && hasta && desde > hasta) errores.push('La fecha "desde" debe ser anterior o igual a "hasta".');
  if (errores.length) return res.status(400).json({ errores });

  const where = ['c.dni = ?', 'p.eliminado_en IS NULL']; // los pedidos eliminados no se ven
  const params = [dni];
  if (desde) { where.push('p.fecha_pedido >= ?'); params.push(desde); }
  if (hasta) { where.push('p.fecha_pedido <= ?'); params.push(hasta); }
  const rows = db.prepare(`
    SELECT p.id, p.fecha_pedido, p.cantidad, p.precio_unitario, p.subtotal, p.descuento_pct,
           p.descuento_monto, p.total, p.fecha_entrega, p.estado, p.comentarios
    FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
    WHERE ${where.join(' AND ')}
    ORDER BY p.id DESC`).all(...params);
  res.json(rows);
});

// Mensajes que llegan al bot de Telegram (asistente de la propietaria). Se protege con su propia clave y chat.
app.use('/api/telegram', telegramWebhook.router);

// ---------- API del panel del propietario ----------
const admin = express.Router();
admin.use(requireAdmin);

// La configuración incluye los precios del bowl vigentes hoy (módulo de caja).
const configCompleta = () => ({ ...getConfig(), ...caja.preciosBowlParaConfig() });
admin.get('/config', (req, res) => res.json(configCompleta()));

admin.put('/config', (req, res) => {
  const b = req.body;
  const errores = [];
  if (!(Number(b.precio_balde) > 0)) errores.push('El precio del balde debe ser mayor a 0.');
  if (!(Number.isInteger(Number(b.umbral_baldes)) && Number(b.umbral_baldes) >= 0)) errores.push('El umbral debe ser un entero mayor o igual a 0.');
  if (!(Number(b.descuento_pct) >= 0 && Number(b.descuento_pct) <= 100)) errores.push('El descuento debe estar entre 0 y 100%.');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.hora_corte || '')) errores.push('La hora de corte debe tener formato HH:MM.');

  // Notificaciones: lo que no se envía en el body conserva su valor actual.
  const actual = getConfig();
  const email = String(b.email_propietario ?? actual.email_propietario).trim();
  const chatIdIngresado = String(b.telegram_chat_id ?? actual.telegram_chat_id).trim();
  const canal = String(b.canal_notificacion ?? actual.canal_notificacion);
  const chatId = chatIdIngresado ? normalizarChatId(chatIdIngresado) : '';

  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errores.push('Email del propietario inválido.');
  if (chatId === null) errores.push('El ID de chat de Telegram debe ser un número (puede empezar con -, si es un grupo).');
  if (!['mail', 'telegram', 'ambos'].includes(canal)) errores.push('Canal de notificación inválido.');
  if ((canal === 'mail' || canal === 'ambos') && !email) errores.push('Para recibir avisos por mail hay que cargar el email del propietario.');
  if ((canal === 'telegram' || canal === 'ambos') && !chatId) errores.push('Para recibir avisos por Telegram hay que cargar el ID de chat del propietario.');
  if ((canal === 'telegram' || canal === 'ambos') && !hayToken()) errores.push('Falta configurar el bot de Telegram en el servidor (variable TELEGRAM_BOT_TOKEN).');
  // Precios del bowl: opcionales; si vienen, se agregan al historial con su fecha de vigencia.
  const precios = caja.validarPreciosBowl(b);
  errores.push(...precios.errores);
  // Precios de los potes del delivery: opcionales e independientes; vacío = no se modifica.
  const potes = validarPreciosPotes(b);
  errores.push(...potes.errores);
  if (errores.length) return res.status(400).json({ errores });

  if (precios.cambio) caja.guardarPrecioBowl(precios.cambio);
  setConfig({
    precio_balde: Number(b.precio_balde),
    umbral_baldes: Number(b.umbral_baldes),
    descuento_pct: Number(b.descuento_pct),
    hora_corte: b.hora_corte,
    email_propietario: email,
    telegram_chat_id: chatId || '',
    canal_notificacion: canal,
    ...potes.cambios,
  });
  res.json(configCompleta());
});

// Copia de seguridad: la base completa en un archivo, y cuándo se descargó por última vez.
admin.get('/respaldo/estado', (req, res) => res.json(respaldo.estado()));
admin.get('/respaldo', (req, res) => {
  let nombre, datos;
  try {
    const copia = respaldo.generar();
    nombre = copia.nombre;
    try { datos = fs.readFileSync(copia.archivo); } // la base es chica: se lee entera y el temporal se borra enseguida
    finally { copia.borrar(); }
  } catch (e) {
    console.error('[respaldo] No se pudo generar la copia:', e.message);
    return res.status(500).json({ errores: ['No se pudo generar la copia. Intentá de nuevo.'] });
  }
  res.on('finish', () => respaldo.registrarDescarga()); // solo cuenta si se terminó de enviar
  res.attachment(nombre).type('application/octet-stream').set('Cache-Control', 'no-store').send(datos);
});
// Cómo salió cada aviso de pedido nuevo (INV-07).
admin.get('/avisos', (req, res) => res.json(avisos.listar()));

admin.get('/pedidos', (req, res) => {
  const r = listarPedidosMayoristas(req.query);
  res.status(r.status).json(r.cuerpo);
});

// Valida la forma de pago contra el total del pedido. Devuelve { efectivo, transferencia } (redondeados a
// centavos) o { error }. Un monto omitido vale 0; los dos deben sumar exactamente el total.
function validarPago(body, total) {
  const monto = v => (v === undefined || v === null || v === '') ? 0 : Number(v);
  const centavos = n => Math.round(n * 100);
  const efectivo = monto(body.pago_efectivo);
  const transferencia = monto(body.pago_transferencia);
  if (![efectivo, transferencia].every(n => Number.isFinite(n) && n >= 0)) {
    return { error: 'Los montos de la forma de pago deben ser números mayores o iguales a 0.' };
  }
  if (centavos(efectivo) + centavos(transferencia) !== centavos(total)) {
    return { error: `El efectivo y la transferencia deben sumar el total del pedido (${total}).` };
  }
  return { efectivo: centavos(efectivo) / 100, transferencia: centavos(transferencia) / 100 };
}

// Pasar un pedido a 'cobrado' exige la forma de pago: cuánto se cobró en efectivo (contado) y cuánto por
// transferencia. Los dos montos deben sumar exactamente el total del pedido. 'cobrado' es un estado final:
// una vez cobrado, el pedido no puede cambiar de estado (así el pago registrado no se pierde ni se pisa).
admin.patch('/pedidos/:id', (req, res) => {
  const { estado } = req.body;
  if (!ESTADOS.includes(estado)) return res.status(400).json({ errores: ['Estado inválido.'] });
  const id = Number(req.params.id);
  const pedido = db.prepare('SELECT total, estado FROM pedidos WHERE id = ? AND eliminado_en IS NULL').get(id);
  if (!pedido) return res.status(404).json({ errores: ['No se encontró el pedido. Puede que ya haya sido eliminado: actualizá el listado.'] });
  if (pedido.estado === 'cobrado') return res.status(409).json({ errores: ['Este pedido ya está cobrado, por eso no se puede cambiar su estado. Si cargaste mal el pago, usá "Corregir cobro".'] });

  const a = ahoraLocal();
  const ahora = `${a.fecha} ${a.hora}`;
  let efectivo = 0, transferencia = 0, fechaCobro = null;
  if (estado === 'cobrado') {
    const pago = validarPago(req.body, pedido.total);
    if (pago.error) return res.status(400).json({ errores: [pago.error] });
    ({ efectivo, transferencia } = pago);
    fechaCobro = ahora;
  }
  db.prepare(`UPDATE pedidos SET estado = ?, actualizado_en = ?, pago_efectivo = ?, pago_transferencia = ?, fecha_cobro = ?
              WHERE id = ?`).run(estado, ahora, efectivo, transferencia, fechaCobro, id);
  res.json({ ok: true });
});

// Corrección de un cobro ya registrado: cambia solo la forma de pago (el estado sigue siendo 'cobrado').
// Los nuevos montos también deben sumar el total. Se guarda cuándo se corrigió (cobro_corregido_en).
admin.patch('/pedidos/:id/cobro', (req, res) => {
  const id = Number(req.params.id);
  const pedido = db.prepare('SELECT total, estado FROM pedidos WHERE id = ? AND eliminado_en IS NULL').get(id);
  if (!pedido) return res.status(404).json({ errores: ['No se encontró el pedido. Puede que ya haya sido eliminado: actualizá el listado.'] });
  if (pedido.estado !== 'cobrado') return res.status(409).json({ errores: ['Este pedido todavía no está cobrado, así que no hay un cobro para corregir. Primero pasalo a "Cobrado".'] });
  const pago = validarPago(req.body, pedido.total);
  if (pago.error) return res.status(400).json({ errores: [pago.error] });
  const a = ahoraLocal();
  const ahora = `${a.fecha} ${a.hora}`;
  db.prepare('UPDATE pedidos SET pago_efectivo = ?, pago_transferencia = ?, cobro_corregido_en = ?, actualizado_en = ? WHERE id = ?')
    .run(pago.efectivo, pago.transferencia, ahora, ahora, id);
  res.json({ ok: true });
});

// Borrado lógico: el pedido queda en la base pero marcado como eliminado (no se ve para el cliente
// ni para el propietario salvo que este lo pida en el filtro, y no cuenta para el descuento mensual).
admin.delete('/pedidos/:id', (req, res) => {
  const a = ahoraLocal();
  const marca = `${a.fecha} ${a.hora}`;
  const r = db.prepare('UPDATE pedidos SET eliminado_en = ?, actualizado_en = ? WHERE id = ? AND eliminado_en IS NULL')
    .run(marca, marca, Number(req.params.id));
  if (!r.changes) return res.status(404).json({ errores: ['Pedido no encontrado o ya eliminado.'] });
  res.json({ ok: true });
});

admin.get('/clientes', (req, res) => {
  const mes = mesDe(ahoraLocal().fecha);
  const rows = db.prepare(`
    SELECT c.*,
           COUNT(p.id) AS pedidos,
           COALESCE(SUM(p.cantidad), 0) AS baldes_totales,
           COALESCE(SUM(CASE WHEN substr(p.fecha_pedido, 1, 7) = ? THEN p.cantidad END), 0) AS baldes_mes,
           COALESCE(SUM(p.total), 0) AS facturado
    FROM clientes c LEFT JOIN pedidos p ON p.cliente_id = c.id AND p.eliminado_en IS NULL
    GROUP BY c.id
    ORDER BY c.nombre`).all(mes);
  res.json(rows);
});

admin.get('/puntos-venta', caja.listarPuntosVenta);
admin.use('/caja', caja.router);
admin.use('/delivery', delivery.router);
admin.use('/asistente', asistente.router);
app.use('/api/admin', admin);

const PORT = Number(process.env.PORT || 3000);
/** Al detener el contenedor: no entran más pedidos, se espera a los avisos en curso (con tope) y se cierra la base. */
function cerrarOrdenado(servidor) {
  let cerrando = false;
  const cerrar = async (senal) => {
    if (cerrando) return;
    cerrando = true;
    console.log(`Recibido ${senal}: cerrando.`);
    servidor.close();
    servidor.closeIdleConnections();
    await Promise.race([avisos.esperar(), new Promise(r => setTimeout(r, 5000))]);
    db.close();
    process.exit(0);
  };
  for (const senal of ['SIGTERM', 'SIGINT']) process.on(senal, () => cerrar(senal));
}

if (require.main === module) {
  // En el contenedor (puede quedar expuesto en un servidor) no se admite la contraseña de fábrica.
  if (process.env.ACAI_CONTENEDOR && ADMIN_PASSWORD === 'admin') {
    console.error('No se puede arrancar: definí la variable ADMIN_PASSWORD con una contraseña propia (no "admin").');
    process.exit(1);
  }
  const servidor = app.listen(PORT, () => {
    avisos.marcarInterrumpidos();
    console.log(`Acai pedidos escuchando en http://localhost:${PORT}`);
    console.log(`Panel del propietario: http://localhost:${PORT}/admin (usuario: ${ADMIN_USER})`);
    telegramWebhook.registrarWebhook()
      .then(r => console.log(r.registrado ? `[telegram] Asistente conectado: ${r.url}` : `[telegram] Asistente por Telegram desactivado (${r.motivo}).`))
      .catch(e => console.error('[telegram] No se pudo conectar el asistente:', e.message));
  });
  cerrarOrdenado(servidor);
}

module.exports = app;
