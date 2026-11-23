// Cliente de la API de Claude para los asistentes de IA (plan de agentes, A1).
// - La clave va solo en la variable de entorno ANTHROPIC_API_KEY y nunca aparece en un mensaje de error.
// - El modelo se elige con IA_MODELO (por defecto Haiku 5.5; Sonnet 5.5 si hace falta más calidad).
// - Los tests usan crearModeloSimulado: ninguna prueba automática llama a la IA real.

const URL_API = 'https://api.anthropic.com/v1/messages';
const VERSION_API = '2023-06-01';
const MODELO_POR_DEFECTO = 'claude-haiku-5-5';
const TIMEOUT_POR_DEFECTO = 30000;

/** Error de la IA con un código estable para que quien lo recibe decida qué responder. */
class ErrorIA extends Error {
  constructor(codigo, mensaje, status) {
    super(mensaje);
    this.name = 'ErrorIA';
    this.codigo = codigo; // 'ia_no_configurada' | 'ia_no_disponible' | 'ia_error'
    if (status) this.status = status;
  }
}

function configuracion(env = process.env) {
  const t = Number(env.IA_TIMEOUT_MS);
  return {
    apiKey: env.ANTHROPIC_API_KEY || null,
    modelo: env.IA_MODELO || MODELO_POR_DEFECTO,
    timeoutMs: Number.isFinite(t) && t > 0 ? t : TIMEOUT_POR_DEFECTO,
  };
}

/** Cliente real. fetchFn se puede reemplazar en los tests. */
function crearClienteIA({ apiKey, modelo = MODELO_POR_DEFECTO, timeoutMs = TIMEOUT_POR_DEFECTO, fetchFn = fetch }) {
  async function responder({ system, mensajes, herramientas, maxTokens = 1024 }) {
    if (!apiKey) throw new ErrorIA('ia_no_configurada', 'El asistente de IA no está configurado.');
    const cuerpo = { model: modelo, max_tokens: maxTokens, messages: mensajes };
    if (system) cuerpo.system = system;
    if (herramientas && herramientas.length) cuerpo.tools = herramientas;

    let r;
    try {
      r = await fetchFn(URL_API, {
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'anthropic-version': VERSION_API, 'content-type': 'application/json' },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      // No se reenvía el mensaje original: podría contener datos de la petición.
      throw new ErrorIA('ia_no_disponible', 'No se pudo comunicar con el servicio de IA.');
    }
    const datos = await r.json().catch(() => ({}));
    if (!r.ok) throw new ErrorIA('ia_error', `El servicio de IA respondió con error ${r.status}.`, r.status);

    const bloques = Array.isArray(datos.content) ? datos.content : [];
    return {
      texto: bloques.filter((b) => b.type === 'text').map((b) => b.text).join(''),
      llamadasHerramientas: bloques.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, nombre: b.name, entrada: b.input || {} })),
      uso: { entrada: datos.usage?.input_tokens || 0, salida: datos.usage?.output_tokens || 0 },
      motivoParada: datos.stop_reason || null,
    };
  }
  return { responder, modelo };
}

/**
 * Modelo simulado para los tests. `respuestas` es una lista (se usa en orden) o una función que recibe el pedido.
 * Cada respuesta puede llevar { texto, llamadasHerramientas, uso, motivoParada } o { error } para simular una falla.
 * Guarda en `llamadas` todo lo que se le pidió.
 */
function crearModeloSimulado(respuestas) {
  const llamadas = [];
  let siguiente = 0;
  async function responder(pedido) {
    llamadas.push(pedido);
    let r;
    if (typeof respuestas === 'function') r = respuestas(pedido);
    else {
      if (siguiente >= respuestas.length) throw new Error('Modelo simulado sin respuestas previstas para este pedido.');
      r = respuestas[siguiente++];
    }
    if (r.error) throw r.error;
    return {
      texto: r.texto || '',
      llamadasHerramientas: r.llamadasHerramientas || [],
      uso: r.uso || { entrada: 0, salida: 0 },
      motivoParada: r.motivoParada || (r.llamadasHerramientas && r.llamadasHerramientas.length ? 'tool_use' : 'end_turn'),
    };
  }
  return { responder, llamadas, modelo: 'simulado' };
}

/** Cliente según el entorno: el real si hay clave, o null si la IA no está configurada. */
function clienteDesdeEntorno(env = process.env) {
  const c = configuracion(env);
  return c.apiKey ? crearClienteIA(c) : null;
}

module.exports = { configuracion, crearClienteIA, crearModeloSimulado, clienteDesdeEntorno, ErrorIA };
