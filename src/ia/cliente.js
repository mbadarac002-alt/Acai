// Cliente de la API de Claude para los asistentes de IA (plan de agentes, A1).
// - La clave va solo en la variable de entorno ANTHROPIC_API_KEY y nunca aparece en un mensaje de error.
// - El modelo se elige con IA_MODELO (por defecto Haiku 5.5; Sonnet 5.5 si hace falta más calidad).
// - El proveedor se elige con IA_PROVEEDOR: `anthropic` (por defecto) u `ollama` (modelo local; ver cliente-ollama.js).
// - Los tests usan crearModeloSimulado: ninguna prueba automática llama a la IA real.

const URL_API = 'https://api.anthropic.com/v1/messages';
const VERSION_API = '2023-06-01';
const MODELO_POR_DEFECTO = 'claude-haiku-5-5';
const TIMEOUT_POR_DEFECTO = 30000;
const OLLAMA_MODELO_POR_DEFECTO = 'qwen2.5:3b';   // liviano: corre en una PC sin placa de video
const OLLAMA_TIMEOUT_POR_DEFECTO = 180000;        // un modelo local tarda mucho más que la nube

const ErrorIA = require('./error-ia');

const tiempoValido = (valor, pordefecto) => { const t = Number(valor); return Number.isFinite(t) && t > 0 ? t : pordefecto; };

/**
 * Configuración de la IA según el entorno. `proveedor` es el pedido en IA_PROVEEDOR (por defecto `anthropic`); si no es uno
 * de los dos conocidos se conserva tal cual, para poder avisar. `ollama` trae los datos del modelo local: dentro del
 * contenedor se lo busca en el servicio `ollama` de Compose y fuera de él, en esta misma PC.
 */
function configuracion(env = process.env) {
  return {
    proveedor: String(env.IA_PROVEEDOR || 'anthropic').trim().toLowerCase() || 'anthropic',
    apiKey: env.ANTHROPIC_API_KEY || null,
    modelo: env.IA_MODELO || MODELO_POR_DEFECTO,
    timeoutMs: tiempoValido(env.IA_TIMEOUT_MS, TIMEOUT_POR_DEFECTO),
    ollama: {
      url: env.OLLAMA_URL || (env.ACAI_CONTENEDOR === '1' ? 'http://ollama:11434/v1' : 'http://localhost:11434/v1'),
      modelo: env.OLLAMA_MODELO || OLLAMA_MODELO_POR_DEFECTO,
      timeoutMs: tiempoValido(env.OLLAMA_TIMEOUT_MS, OLLAMA_TIMEOUT_POR_DEFECTO),
    },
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
  return { responder, modelo, proveedor: 'anthropic', timeoutMs };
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
  return { responder, llamadas, modelo: 'simulado', proveedor: 'simulado' };
}

/**
 * Cliente según el entorno. Con `anthropic` (el valor por defecto): el de Claude si hay clave, o null si no. Con `ollama`: el
 * del modelo local (no necesita clave). Con cualquier otro valor: null y un aviso, para que el resto de la aplicación siga andando.
 * `fetchFn` y `avisar` se pueden reemplazar en los tests.
 */
function clienteDesdeEntorno(env = process.env, { fetchFn = fetch, avisar = (m) => console.error(m) } = {}) {
  const c = configuracion(env);
  if (c.proveedor === 'anthropic') return c.apiKey ? crearClienteIA({ ...c, fetchFn }) : null;
  if (c.proveedor === 'ollama') {
    const { crearClienteOllama } = require('./cliente-ollama');
    return crearClienteOllama({ ...c.ollama, fetchFn });
  }
  avisar(`[ia] IA_PROVEEDOR="${c.proveedor}" no es válido: usá "anthropic" u "ollama". El asistente queda sin configurar.`);
  return null;
}

module.exports = { configuracion, crearClienteIA, crearModeloSimulado, clienteDesdeEntorno, ErrorIA };
