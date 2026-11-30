// Envío de avisos por Telegram mediante un bot (API oficial, gratuita).
// El token del bot va en la variable de entorno TELEGRAM_BOT_TOKEN (se crea con @BotFather).
// El destinatario se identifica con su ID de chat, que se carga en el panel.

/** Devuelve el ID de chat como texto si es válido (número, negativo para grupos), o null. */
function normalizarChatId(valor) {
  const limpio = String(valor || '').trim();
  return /^-?\d{5,20}$/.test(limpio) ? limpio : null;
}

const hayToken = () => Boolean(process.env.TELEGRAM_BOT_TOKEN);

/** Llama a un método de la API de bots de Telegram. Lanza si Telegram lo rechaza. */
async function llamarTelegram(metodo, datos, token = process.env.TELEGRAM_BOT_TOKEN, { signal } = {}) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${metodo}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(datos),
    signal: signal || AbortSignal.timeout(15000),
  });
  const cuerpo = await r.json().catch(() => ({}));
  // Nunca se incluye el token en el mensaje de error.
  if (!r.ok || !cuerpo.ok) {
    throw Object.assign(new Error(`Telegram respondió ${r.status}: ${cuerpo.description || 'error desconocido'}`), { status: r.status });
  }
  return cuerpo.result;
}

async function enviarTelegram({ chatId, text, signal }) {
  if (!hayToken() || !chatId) {
    console.warn('[telegram] Falta TELEGRAM_BOT_TOKEN o el ID de chat del propietario; no se envía la notificación.');
    return { enviado: false, motivo: 'sin token o chat_id' };
  }
  await llamarTelegram('sendMessage', { chat_id: chatId, text }, undefined, { signal });
  return { enviado: true, via: 'telegram' };
}

module.exports = { enviarTelegram, llamarTelegram, normalizarChatId, hayToken };
