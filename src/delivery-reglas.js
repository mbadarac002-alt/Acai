// Reglas puras del módulo de delivery (spec 10.3). Sin acceso a la base: se testean solas.
// Los montos son enteros en centavos; las entradas que llegan de la API vienen en pesos.

const { aCentavos, fechaValida } = require('./caja-reglas');

const MAX_POTES = 50;                 // por tipo de pote y por pedido
const MAX_OBSERVACIONES = 300;
const MAX_MOTIVO_AJUSTE = 100;
const MAX_MONTO_AJUSTE_PESOS = 1e9;
const MAX_PRECIO_POTE_PESOS = 1e9;

const vacio = v => v === undefined || v === null || String(v).trim() === '';
const texto = v => String(v ?? '').trim();
const pesosTexto = centavos => '$' + (centavos / 100).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---- Subtotal, ajuste y total (RD-2) ----

/** potes de ½ kilo × precio + potes de 1 kilo × precio */
function subtotalDe({ potesMedio, potesKilo, precioMedio, precioKilo }) {
  return potesMedio * precioMedio + potesKilo * precioKilo;
}

/** Subtotal menos el descuento, más el cargo, o el subtotal si no hay ajuste. */
function totalDe(subtotal, ajusteTipo, ajusteMonto) {
  if (ajusteTipo === 'descuento') return subtotal - ajusteMonto;
  if (ajusteTipo === 'cargo') return subtotal + ajusteMonto;
  return subtotal;
}

function calcularPedido({ potesMedio, potesKilo, precioMedio, precioKilo, ajusteTipo, ajusteMonto }) {
  const subtotal = subtotalDe({ potesMedio, potesKilo, precioMedio, precioKilo });
  return { subtotal, total: totalDe(subtotal, ajusteTipo, ajusteMonto) };
}

const sinAjuste = () => ({ tipo: null, monto: 0, motivo: '' });

/**
 * Valida y normaliza el ajuste del body (`ajuste_tipo`, `ajuste_monto` en pesos, `ajuste_motivo`).
 * Todo vacío = sin ajuste. Si hay algo, hacen falta el tipo (descuento o cargo), un monto > 0 y un motivo.
 */
function normalizarAjuste(entrada) {
  const e = entrada || {};
  const tipo = texto(e.ajuste_tipo);
  const hayMonto = !vacio(e.ajuste_monto);
  const motivo = texto(e.ajuste_motivo);
  if (!tipo && !hayMonto && !motivo) return { errores: [], ajuste: sinAjuste() };

  const errores = [];
  if (!tipo) errores.push('Elegí el tipo de ajuste: descuento o cargo.');
  else if (!['descuento', 'cargo'].includes(tipo)) errores.push('El tipo de ajuste debe ser "descuento" o "cargo".');

  let monto = 0;
  if (!hayMonto) errores.push('Indicá el monto del ajuste (en pesos, mayor a 0).');
  else {
    const pesos = Number(e.ajuste_monto);
    monto = Number.isFinite(pesos) ? aCentavos(pesos) : NaN;
    if (!(monto > 0 && pesos <= MAX_MONTO_AJUSTE_PESOS)) {
      errores.push(`El monto del ajuste debe ser mayor a 0 (y no superar ${MAX_MONTO_AJUSTE_PESOS.toLocaleString('es-AR')}).`);
    }
  }

  if (!motivo) errores.push('Indicá el motivo del ajuste.');
  else if (motivo.length > MAX_MOTIVO_AJUSTE) errores.push(`El motivo del ajuste no puede superar los ${MAX_MOTIVO_AJUSTE} caracteres.`);

  return errores.length ? { errores, ajuste: sinAjuste() } : { errores, ajuste: { tipo, monto, motivo } };
}

/** Un descuento puede igualar el subtotal (el pedido queda en 0) pero no superarlo. Devuelve el mensaje o null. */
function errorDescuento(ajuste, subtotal) {
  if (ajuste.tipo === 'descuento' && ajuste.monto > subtotal) {
    return `El descuento (${pesosTexto(ajuste.monto)}) no puede superar el subtotal (${pesosTexto(subtotal)}).`;
  }
  return null;
}

// ---- Precios de los potes en la configuración (RD-2) ----

/**
 * Valida los precios de los potes del body de la configuración (en pesos). Son opcionales e independientes:
 * vacío o ausente = no se modifica. Si vienen, deben ser mayores a 0. Devuelve { errores, cambios }.
 */
function validarPreciosPotes(entrada) {
  const e = entrada || {};
  const errores = [];
  const cambios = {};
  for (const [clave, etiqueta] of [['precio_pote_medio', '½ kilo'], ['precio_pote_kilo', '1 kilo']]) {
    if (vacio(e[clave])) continue;
    const pesos = Number(e[clave]);
    if (!(Number.isFinite(pesos) && aCentavos(pesos) > 0 && pesos <= MAX_PRECIO_POTE_PESOS)) {
      errores.push(`El precio del pote de ${etiqueta} debe ser mayor a 0 (y no superar ${MAX_PRECIO_POTE_PESOS.toLocaleString('es-AR')}).`);
    } else cambios[clave] = aCentavos(pesos) / 100;
  }
  return { errores, cambios };
}

// ---- Cantidades (RD-2) ----

/** Enteros de 0 a 50 por tipo (vacío = 0), con al menos un pote en total. */
function validarCantidades(entrada) {
  const e = entrada || {};
  const errores = [];
  const cantidad = (valor, etiqueta) => {
    if (vacio(valor)) return 0;
    const n = Number(valor);
    if (!Number.isInteger(n) || n < 0 || n > MAX_POTES) {
      errores.push(`La cantidad de potes de ${etiqueta} debe ser un número entero de 0 a ${MAX_POTES}.`);
      return 0;
    }
    return n;
  };
  const potesMedio = cantidad(e.potes_medio, '½ kilo');
  const potesKilo = cantidad(e.potes_kilo, '1 kilo');
  if (!errores.length && potesMedio + potesKilo === 0) errores.push('Pedí al menos un pote (de ½ kilo o de 1 kilo).');
  return { errores, potesMedio, potesKilo };
}

/** Para cargar un pedido tiene que estar configurado el precio de cada tipo de pote que se pide. Devuelve el mensaje o null. */
function errorPreciosFaltantes({ potesMedio, potesKilo, precioMedio, precioKilo }) {
  const faltan = [];
  if (potesMedio > 0 && !(precioMedio > 0)) faltan.push('½ kilo');
  if (potesKilo > 0 && !(precioKilo > 0)) faltan.push('1 kilo');
  if (!faltan.length) return null;
  return `Configurá el precio del pote de ${faltan.join(' y del pote de ')} en Configuración antes de cargar el pedido.`;
}

// ---- Datos de contacto, fecha y observaciones (RD-1, RD-3) ----

/** Mismas reglas que el pedido mayorista: DNI de 7 a 9 dígitos, nombre y dirección obligatorios, teléfono válido. */
function validarContacto(entrada) {
  const e = entrada || {};
  const dni = String(e.dni ?? '').replace(/\D/g, '');
  const nombre = texto(e.nombre);
  const direccion = texto(e.direccion);
  const telefono = texto(e.telefono);
  const errores = [];
  if (!nombre) errores.push('El nombre es obligatorio.');
  if (!/^\d{7,9}$/.test(dni)) errores.push('El DNI debe tener entre 7 y 9 dígitos.');
  if (!direccion) errores.push('La dirección es obligatoria.');
  if (!/^[\d\s+()-]{6,}$/.test(telefono)) errores.push('El teléfono no es válido.');
  return { errores, datos: { dni, nombre, direccion, telefono } };
}

/** Obligatoria y real; puede ser pasada o futura. Devuelve el mensaje o null. */
function validarFechaEntrega(fecha) {
  if (vacio(fecha)) return 'La fecha de entrega es obligatoria.';
  if (!fechaValida(texto(fecha))) return 'La fecha de entrega es inválida: usá el formato AAAA-MM-DD.';
  return null;
}

function validarObservaciones(entrada) {
  const t = texto(entrada);
  const errores = t.length > MAX_OBSERVACIONES ? [`Las observaciones no pueden superar los ${MAX_OBSERVACIONES} caracteres.`] : [];
  return { errores, texto: t };
}

/** Valida y normaliza todo lo que viene del body de un pedido (alta y edición). El total enviado, si lo hay, se ignora. */
function validarDatosPedido(body) {
  const b = body || {};
  const contacto = validarContacto(b);
  const cantidades = validarCantidades(b);
  const errorFecha = validarFechaEntrega(b.fecha_entrega);
  const observaciones = validarObservaciones(b.observaciones);
  const ajuste = normalizarAjuste(b);
  const errores = [...contacto.errores, ...cantidades.errores, ...(errorFecha ? [errorFecha] : []), ...observaciones.errores, ...ajuste.errores];
  return {
    errores,
    datos: {
      contacto: contacto.datos, potesMedio: cantidades.potesMedio, potesKilo: cantidades.potesKilo,
      fechaEntrega: texto(b.fecha_entrega), observaciones: observaciones.texto, ajuste: ajuste.ajuste,
    },
  };
}

// ---- Cobro (RD-5) ----

/**
 * Reparto del cobro entre efectivo y transferencia (montos del body en pesos; uno puede omitirse = 0).
 * Deben sumar exactamente el total del pedido (en centavos). Con total 0 no hacen falta montos.
 * Devuelve { efectivo, transferencia } en centavos o { error }.
 */
function repartirCobro(entrada, total) {
  const e = entrada || {};
  const monto = v => (vacio(v) ? 0 : Number(v));
  const efectivo = monto(e.pago_efectivo);
  const transferencia = monto(e.pago_transferencia);
  if (![efectivo, transferencia].every(n => Number.isFinite(n) && n >= 0)) {
    return { error: 'Los montos de la forma de pago deben ser números mayores o iguales a 0.' };
  }
  const cEfectivo = aCentavos(efectivo);
  const cTransferencia = aCentavos(transferencia);
  if (cEfectivo + cTransferencia !== total) {
    return { error: `El efectivo y la transferencia deben sumar el total del pedido (${pesosTexto(total)}).` };
  }
  return { efectivo: cEfectivo, transferencia: cTransferencia };
}

module.exports = {
  MAX_POTES, MAX_OBSERVACIONES, MAX_MOTIVO_AJUSTE,
  validarPreciosPotes, subtotalDe, totalDe, calcularPedido, normalizarAjuste, errorDescuento, validarCantidades, errorPreciosFaltantes,
  validarContacto, validarFechaEntrega, validarObservaciones, validarDatosPedido, repartirCobro,
};
