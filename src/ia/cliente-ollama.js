// Cliente de Ollama (modelo local) para los asistentes de IA. Spec INV-11, reglas 3, 6 y 7.
// - Habla con el endpoint compatible con OpenAI de Ollama (<OLLAMA_URL>/chat/completions) y SOLO con ese: no usa la
//   clave de Anthropic ni sale a internet.
// - Tiene su propio tiempo máximo (por defecto 3 minutos): un modelo local sin placa de video tarda mucho más que la nube.
// - Ofrece la misma interfaz que el cliente de Claude (responder), así que el agente no se entera de cuál lo atiende.
// - Los tests lo usan con un fetch falso: ninguna prueba necesita Ollama.

const { ErrorIA } = require('./cliente');
const { herramientasAOpenAI, mensajesAOpenAI, respuestaDesdeOpenAI } = require('./formato-openai');

const TIMEOUT_POR_DEFECTO = 180000;

/** fetchFn se puede reemplazar en los tests. */
function crearClienteOllama({ url, modelo, timeoutMs = TIMEOUT_POR_DEFECTO, fetchFn = fetch }) {
  const base = String(url).replace(/\/+$/, '');

  async function responder({ system, mensajes, herramientas, maxTokens = 1024 }) {
    const cuerpo = { model: modelo, messages: mensajesAOpenAI(system, mensajes), max_tokens: maxTokens, stream: false };
    const tools = herramientasAOpenAI(herramientas);
    if (tools) cuerpo.tools = tools;

    let r;
    try {
      r = await fetchFn(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      // No se reenvía el mensaje original: podría contener datos de la petición.
      throw new ErrorIA('ia_no_disponible', 'No se pudo comunicar con el modelo local (Ollama).');
    }
    if (!r.ok) {
      const pista = r.status === 404 ? ` ¿El modelo está descargado? Se descarga con: ollama pull ${modelo}` : '';
      throw new ErrorIA('ia_error', `El modelo local respondió con error ${r.status}.${pista}`, r.status);
    }
    let datos;
    try { datos = await r.json(); } catch (e) { throw new ErrorIA('ia_error', 'El modelo local devolvió una respuesta que no se pudo leer.'); }
    const respuesta = respuestaDesdeOpenAI(datos);
    if (respuesta.motivoParada === 'sin_respuesta') throw new ErrorIA('ia_error', 'El modelo local no devolvió ninguna respuesta.');
    return respuesta;
  }

  return { responder, modelo, proveedor: 'ollama', timeoutMs };
}

module.exports = { crearClienteOllama, TIMEOUT_POR_DEFECTO };
