// Para probar el asistente por Telegram en la PC: Telegram no puede llamar a localhost, así que este script
// le pide los mensajes y se los entrega al webhook del servidor local. Usar SIEMPRE un bot de prueba.
// Uso (con el servidor andando y las mismas variables TELEGRAM_BOT_TOKEN y TELEGRAM_WEBHOOK_SECRET):
//   node scripts/telegram-local.js
const { llamarTelegram } = require('../src/telegram');

const destino = `http://localhost:${process.env.PORT || 3000}/api/telegram/webhook`;

async function main() {
  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_WEBHOOK_SECRET: secreto } = process.env;
  if (!token || !secreto) throw new Error('Faltan las variables TELEGRAM_BOT_TOKEN y TELEGRAM_WEBHOOK_SECRET.');
  // Si el bot ya tiene un webhook, es el de producción: no se toca.
  const info = await llamarTelegram('getWebhookInfo', {});
  if (info.url) throw new Error(`Este bot ya está conectado a ${info.url}. Usá un bot de prueba distinto.`);

  console.log(`Esperando mensajes de Telegram y entregándolos a ${destino}. Ctrl+C para salir.`);
  let offset = 0;
  for (;;) {
    try {
      const updates = await llamarTelegram('getUpdates', { offset, timeout: 10, allowed_updates: ['message', 'callback_query'] });
      for (const u of updates) {
        const r = await fetch(destino, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secreto }, body: JSON.stringify(u),
        });
        if (!r.ok) throw new Error(`El servidor local respondió ${r.status} (¿la misma clave secreta en los dos?).`);
        offset = u.update_id + 1;
        console.log(`Mensaje ${u.update_id} entregado.`);
      }
    } catch (e) {
      console.error(e.message);
      await new Promise(r => setTimeout(r, 5000));
    }
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
