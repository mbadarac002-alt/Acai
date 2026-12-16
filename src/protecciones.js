// Protecciones de la aplicación publicada (spec-protecciones): límites por IP y cabeceras de seguridad.
// Los contadores viven en memoria: hay un solo proceso y se reinician con él.
const MINUTO_MS = 60 * 1000;
const MAX_IPS = 10000;   // al pasarlas se descartan las vencidas, para que la memoria no crezca sin fin

function maximoDe(valor, pordefecto) {
  const n = String(valor ?? '').trim() === '' ? NaN : Number(valor);
  return Number.isInteger(n) && n >= 0 ? n : pordefecto;
}

/** IP del visitante. Las cabeceras solo se creen si el servidor está detrás de un intermediario conocido. */
function ipDe(req, env = process.env) {
  const cabecera = env.CABECERA_IP || (env.RAILWAY_ENVIRONMENT || env.RAILWAY_PUBLIC_DOMAIN ? 'x-real-ip' : '');
  const informada = cabecera ? String(req.headers[cabecera.toLowerCase()] || '').trim() : '';
  return informada || req.socket.remoteAddress || '';
}

/** Ventana móvil: como mucho `max` anotaciones por clave en `ventanaMs`. max 0 = sin límite. */
function crearLimite({ max, ventanaMs, ahora = Date.now }) {
  const momentos = new Map();
  const vigentes = (clave) => (momentos.get(clave) || []).filter(t => ahora() - t < ventanaMs);

  /** Milisegundos que faltan para que la clave vuelva a tener cupo (0 = tiene cupo). */
  function espera(clave) {
    if (!max) return 0;
    const lista = vigentes(clave);
    return lista.length < max ? 0 : ventanaMs - (ahora() - lista[0]);
  }

  function anotar(clave) {
    if (!max) return;
    if (momentos.size >= MAX_IPS) for (const k of momentos.keys()) if (!vigentes(k).length) momentos.delete(k);
    momentos.set(clave, [...vigentes(clave), ahora()]);
  }

  return { espera, anotar };
}

function rechazar(res, esperaMs, mensaje) {
  res.set('Retry-After', String(Math.ceil(esperaMs / 1000))).status(429).json({ errores: [mensaje] });
}

/** Middleware: cuenta cada pedido de la IP y responde 429 al superar el máximo. */
function limitarPorIp({ max, ventanaMs, mensaje }) {
  const limite = crearLimite({ max, ventanaMs });
  return (req, res, next) => {
    const ip = ipDe(req);
    const falta = limite.espera(ip);
    if (falta) return rechazar(res, falta, mensaje);
    limite.anotar(ip);
    next();
  };
}

function cabeceras(req, res, next) {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' });
  next();
}

function crearProtecciones(env = process.env) {
  return {
    cabeceras,
    limitarPedidos: limitarPorIp({ max: maximoDe(env.LIMITE_PEDIDOS, 10), ventanaMs: 10 * MINUTO_MS,
      mensaje: 'Recibimos muchos pedidos desde tu conexión. Esperá unos minutos y volvé a intentar.' }),
    limitarConsultas: limitarPorIp({ max: maximoDe(env.LIMITE_CONSULTAS, 30), ventanaMs: 10 * MINUTO_MS,
      mensaje: 'Hiciste muchas consultas seguidas. Esperá unos minutos y volvé a intentar.' }),
    clavesFallidas: crearLimite({ max: maximoDe(env.LIMITE_CLAVE_FALLIDA, 10), ventanaMs: 15 * MINUTO_MS }),
  };
}

module.exports = { crearProtecciones, crearLimite, ipDe, maximoDe, rechazar };
