// Avisos de pedidos resilientes (spec-avisos, INV-07): se envían en segundo plano, con un máximo por intento y reintentos
// con espera creciente. El resultado queda en la tabla `avisos`, sin destinatario, texto ni datos del cliente.
// Un fallo del servicio externo o del registro nunca afecta al pedido.
const crypto = require('node:crypto');
const { ahoraLocal } = require('./reglas');

const MAXIMO_POR_INTENTO_MS = 3000;
const ESPERAS_MS = [1000, 2000, 4000]; // un reintento después de cada espera
const DIAS_CONSERVACION = 90;

const dormirReal = (ms) => new Promise(r => setTimeout(r, ms));

/** Código corto de la falla y si vale la pena reintentar: un rechazo da el mismo resultado la segunda vez. */
function clasificar(error) {
  if (error.tiempoAgotado) return { motivo: 'tiempo_agotado', reintentar: true };
  if (error.status) return { motivo: `http_${error.status}`, reintentar: error.status >= 500 };
  if (error.responseCode) return { motivo: `smtp_${error.responseCode}`, reintentar: error.responseCode < 500 };
  return { motivo: 'red', reintentar: true };
}

/** Un intento con tiempo máximo: al agotarse avisa al envío por la señal y deja de esperarlo. */
function intentar(enviar, claveUnica, maximoMs) {
  const corte = new AbortController();
  let reloj;
  const vencimiento = new Promise((_, rechazar) => {
    reloj = setTimeout(() => {
      rechazar(Object.assign(new Error(`Sin respuesta en ${maximoMs} ms`), { tiempoAgotado: true }));
      corte.abort();
    }, maximoMs);
  });
  const envio = Promise.resolve().then(() => enviar({ signal: corte.signal, claveUnica }));
  return Promise.race([envio, vencimiento]).finally(() => clearTimeout(reloj));
}

function crearAvisos(db, { ahora = () => new Date(), dormir = dormirReal, maximoPorIntentoMs = MAXIMO_POR_INTENTO_MS, log = console.log } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS avisos (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      momento    INTEGER NOT NULL,
      pedido_id  INTEGER NOT NULL,
      canal      TEXT NOT NULL CHECK (canal IN ('mail','telegram')),
      estado     TEXT NOT NULL CHECK (estado IN ('pendiente','enviado','fallido','no_configurado','interrumpido')),
      intentos   INTEGER NOT NULL DEFAULT 0,
      motivo     TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_avisos_momento ON avisos(momento);
  `);
  const enCurso = new Set();

  /** El registro es informativo: si falla, se anota y el envío sigue. */
  function guardar(accion) {
    try { return accion(); }
    catch (e) { log(`[avisos] No se pudo guardar el registro: ${e.message}`); return null; }
  }
  const borrarViejos = () => db.prepare('DELETE FROM avisos WHERE momento < ?').run(ahora().getTime() - DIAS_CONSERVACION * 24 * 60 * 60 * 1000);
  const actualizar = (id, estado, intentos, motivo) => id !== null && guardar(() =>
    db.prepare('UPDATE avisos SET estado = ?, intentos = ?, motivo = ? WHERE id = ?').run(estado, intentos, motivo, id));

  async function procesar(id, pedidoId, canal, enviar) {
    const claveUnica = `aviso-${crypto.randomUUID()}`;
    const quien = `[${canal}] Aviso del pedido #${pedidoId}:`;
    for (let intento = 1; ; intento++) {
      try {
        const r = await intentar(enviar, claveUnica, maximoPorIntentoMs);
        if (r && r.enviado === false) {
          log(`${quien} sin configurar (${r.motivo}).`);
          return actualizar(id, 'no_configurado', intento - 1, '');
        }
        log(`${quien} intento ${intento}, enviado.`);
        return actualizar(id, 'enviado', intento, '');
      } catch (e) {
        const { motivo, reintentar } = clasificar(e);
        log(`${quien} intento ${intento} falló (${motivo}): ${String(e.message).slice(0, 200)}`);
        const espera = ESPERAS_MS[intento - 1];
        if (!reintentar || espera === undefined) return actualizar(id, 'fallido', intento, motivo);
        actualizar(id, 'pendiente', intento, motivo);
        await dormir(espera);
      }
    }
  }

  /** Arranca el envío y vuelve de inmediato. `enviar({ signal, claveUnica })` devuelve { enviado } o lanza. */
  function disparar({ pedidoId, canal, enviar }) {
    const id = guardar(() => {
      borrarViejos();
      return Number(db.prepare("INSERT INTO avisos (momento, pedido_id, canal, estado) VALUES (?, ?, ?, 'pendiente')")
        .run(ahora().getTime(), pedidoId, canal).lastInsertRowid);
    });
    const tarea = procesar(id, pedidoId, canal, enviar)
      .catch(e => log(`[avisos] Error inesperado: ${e.message}`))
      .finally(() => enCurso.delete(tarea));
    enCurso.add(tarea);
  }

  /** Espera a que terminen los envíos en curso (para las pruebas). */
  const esperar = async () => { while (enCurso.size) await Promise.all(enCurso); };

  /** Al arrancar: lo que quedó a medias antes del reinicio no se va a enviar. */
  const marcarInterrumpidos = () => guardar(() => db.prepare("UPDATE avisos SET estado = 'interrumpido' WHERE estado = 'pendiente'").run());

  function listar({ limite = 20 } = {}) {
    borrarViejos();
    return db.prepare('SELECT * FROM avisos ORDER BY momento DESC, id DESC LIMIT ?').all(limite).map((f) => {
      const a = ahoraLocal(new Date(f.momento));
      return { ...f, momento: `${a.fecha} ${a.hora}` };
    });
  }

  return { disparar, esperar, marcarInterrumpidos, listar };
}

module.exports = { crearAvisos, MAXIMO_POR_INTENTO_MS };
