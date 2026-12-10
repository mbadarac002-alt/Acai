// Traducción entre el formato de Claude (el que usa el agente) y el de OpenAI (el que habla Ollama). Spec INV-11, regla 4.
// Son funciones puras: el agente no se entera de qué proveedor lo atiende, porque todo lo propio del proveedor queda acá.
//
//   Claude                                          OpenAI
//   { name, description, input_schema }          →  { type:'function', function:{ name, description, parameters } }
//   assistant: [{type:'tool_use', id, name, input}] →  assistant: { tool_calls:[{ id, type:'function', function:{ name, arguments:'{…}' } }] }
//   user: [{type:'tool_result', tool_use_id, content}] → un mensaje { role:'tool', tool_call_id, content } por resultado

/** Definiciones de herramientas de Claude al formato de OpenAI. Sin herramientas devuelve undefined (no se manda nada). */
function herramientasAOpenAI(definiciones) {
  if (!Array.isArray(definiciones) || definiciones.length === 0) return undefined;
  return definiciones.map(d => ({
    type: 'function',
    function: {
      name: d.name,
      description: d.description || '',
      parameters: d.input_schema || { type: 'object', properties: {} },
    },
  }));
}

const aTexto = (v) => (typeof v === 'string' ? v : JSON.stringify(v ?? ''));

/** Historial de Claude (con el system aparte) a la lista de mensajes de OpenAI. No modifica la entrada. */
function mensajesAOpenAI(system, mensajes) {
  const salida = [];
  if (system) salida.push({ role: 'system', content: system });
  for (const m of mensajes || []) {
    if (typeof m.content === 'string') { salida.push({ role: m.role, content: m.content }); continue; }
    const bloques = Array.isArray(m.content) ? m.content : [];
    if (m.role === 'assistant') {
      const texto = bloques.filter(b => b.type === 'text').map(b => b.text).join('');
      const llamadas = bloques.filter(b => b.type === 'tool_use').map(b => ({
        id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
      }));
      // El contenido va siempre como texto (vacío si no hay): algunos servidores no aceptan que falte.
      salida.push({ role: 'assistant', content: texto, ...(llamadas.length ? { tool_calls: llamadas } : {}) });
    } else {
      // Mensajes de la persona con bloques: cada resultado de herramienta es un mensaje propio; el texto suelto, uno de la persona.
      for (const b of bloques) {
        if (b.type === 'tool_result') salida.push({ role: 'tool', tool_call_id: b.tool_use_id, content: aTexto(b.content) });
        else if (b.type === 'text') salida.push({ role: 'user', content: b.text });
      }
    }
  }
  return salida;
}

/** Argumentos de una llamada: texto JSON (lo normal) u objeto (según el servidor). Si no se pueden leer, objeto vacío. */
function argumentosDe(argumentos) {
  if (argumentos && typeof argumentos === 'object' && !Array.isArray(argumentos)) return argumentos;
  if (typeof argumentos !== 'string') return {};
  try {
    const v = JSON.parse(argumentos);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch (e) {
    return {};
  }
}

const tokens = (n) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
const MOTIVOS = { stop: 'end_turn', tool_calls: 'tool_use', length: 'max_tokens' };

/**
 * Respuesta de OpenAI (chat/completions) al formato que espera el agente: { texto, llamadasHerramientas, uso, motivoParada }.
 * Una respuesta sin mensaje devuelve motivoParada 'sin_respuesta' para que el cliente la trate como error.
 */
function respuestaDesdeOpenAI(datos) {
  const eleccion = datos && Array.isArray(datos.choices) ? datos.choices[0] : null;
  const mensaje = eleccion && eleccion.message;
  const uso = { entrada: tokens(datos?.usage?.prompt_tokens), salida: tokens(datos?.usage?.completion_tokens) };
  if (!mensaje) return { texto: '', llamadasHerramientas: [], uso, motivoParada: 'sin_respuesta' };

  // Hay servidores que no devuelven identificador de la llamada: se le asigna uno propio y único.
  const llamadas = (Array.isArray(mensaje.tool_calls) ? mensaje.tool_calls : []).map((l, i) => ({
    id: l.id || `llamada_${i + 1}`,
    nombre: l.function?.name || '',
    entrada: argumentosDe(l.function?.arguments),
  }));
  const motivo = llamadas.length ? 'tool_use' : (MOTIVOS[eleccion.finish_reason] || 'end_turn');
  return { texto: typeof mensaje.content === 'string' ? mensaje.content : '', llamadasHerramientas: llamadas, uso, motivoParada: motivo };
}

module.exports = { herramientasAOpenAI, mensajesAOpenAI, respuestaDesdeOpenAI };
