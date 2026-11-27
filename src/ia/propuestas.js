// Propuestas del asistente de la propietaria y registro de actividad (plan de agentes, C2; spec RA-2 y RA-6).
// El asistente nunca guarda un dato por su cuenta: arma una propuesta (con lo que devolvió el modo "simular") y la
// propietaria la confirma con un botón de la aplicación. Una propuesta se resuelve una sola vez y vence a los 15 minutos.
const { randomUUID } = require('node:crypto');
const { ahoraLocal } = require('../reglas');

const TIPOS = ['cierre', 'gasto', 'delivery'];
const CANALES = ['panel', 'telegram'];
const RESOLUCIONES = ['confirmada', 'cancelada'];
const RESULTADOS = ['ok', 'error', 'cancelado'];
const VENCE_EN_MINUTOS = 15;

const texto = (ms) => { const a = ahoraLocal(new Date(ms)); return `${a.fecha} ${a.hora}`; };

function crearPropuestas(db, { ahora = () => new Date(), venceEnMinutos = VENCE_EN_MINUTOS } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ia_propuestas (
      id           TEXT PRIMARY KEY,
      tipo         TEXT NOT NULL CHECK (tipo IN ('cierre','gasto','delivery')),
      canal        TEXT NOT NULL CHECK (canal IN ('panel','telegram')),
      datos        TEXT NOT NULL,   -- el pedido tal cual se enviará al guardar (JSON)
      resumen      TEXT NOT NULL,   -- lo que devolvió el modo simular, para mostrar (JSON)
      estado       TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','confirmada','cancelada','fallida')),
      creada_en    INTEGER NOT NULL,
      vence_en     INTEGER NOT NULL,
      resuelta_en  INTEGER,
      referencia   INTEGER          -- id del dato creado al confirmar
    );
    CREATE TABLE IF NOT EXISTS ia_actividad (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      momento          INTEGER NOT NULL,
      canal            TEXT NOT NULL CHECK (canal IN ('panel','telegram')),
      accion           TEXT NOT NULL,
      resultado        TEXT NOT NULL CHECK (resultado IN ('ok','error','cancelado')),
      detalle          TEXT NOT NULL DEFAULT '',
      referencia_tipo  TEXT,
      referencia_id    TEXT
    );
  `);

  const aPropuesta = (f) => {
    const ms = ahora().getTime();
    const vencida = f.estado === 'pendiente' && ms >= f.vence_en;
    return {
      id: f.id, tipo: f.tipo, canal: f.canal, datos: JSON.parse(f.datos), resumen: JSON.parse(f.resumen),
      estado: vencida ? 'vencida' : f.estado,
      creada_en: new Date(f.creada_en).toISOString(), vence_en: new Date(f.vence_en).toISOString(),
      resuelta_en: f.resuelta_en ? new Date(f.resuelta_en).toISOString() : null, referencia: f.referencia,
    };
  };

  function crear({ tipo, datos, resumen, canal }) {
    if (!TIPOS.includes(tipo)) throw new Error(`Tipo de propuesta no permitido: ${tipo}.`);
    if (!CANALES.includes(canal)) throw new Error(`Canal no válido: ${canal}.`);
    const id = randomUUID();
    const ms = ahora().getTime();
    db.prepare('INSERT INTO ia_propuestas (id, tipo, canal, datos, resumen, creada_en, vence_en) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, tipo, canal, JSON.stringify(datos), JSON.stringify(resumen ?? {}), ms, ms + venceEnMinutos * 60000);
    return obtener(id);
  }

  function obtener(id) {
    const f = db.prepare('SELECT * FROM ia_propuestas WHERE id = ?').get(String(id));
    return f ? aPropuesta({ ...f }) : null;
  }

  /** La propuesta pendiente y vigente con exactamente esos datos en ese canal, o null. */
  function buscarPendiente({ tipo, datos, canal }) {
    const ordenado = (o) => JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]]));
    const buscado = ordenado(datos);
    const filas = db.prepare("SELECT * FROM ia_propuestas WHERE tipo = ? AND canal = ? AND estado = 'pendiente' AND vence_en > ?").all(tipo, canal, ahora().getTime());
    const f = filas.find(x => ordenado(JSON.parse(x.datos)) === buscado);
    return f ? aPropuesta({ ...f }) : null;
  }

  /**
   * Cierra la propuesta como 'confirmada' o 'cancelada'. Es atómico: solo una llamada puede resolverla, y solo
   * mientras esté pendiente y no haya vencido. Devuelve { ok: true } o { ok: false, motivo }.
   */
  function resolver(id, estado, { referencia = null } = {}) {
    if (!RESOLUCIONES.includes(estado)) throw new Error(`Estado de resolución no válido: ${estado}.`);
    const ms = ahora().getTime();
    const r = db.prepare("UPDATE ia_propuestas SET estado = ?, resuelta_en = ?, referencia = ? WHERE id = ? AND estado = 'pendiente' AND vence_en > ?")
      .run(estado, ms, referencia, String(id), ms);
    if (Number(r.changes) === 1) return { ok: true };
    const actual = obtener(id);
    if (!actual) return { ok: false, motivo: 'no_existe' };
    return { ok: false, motivo: actual.estado === 'vencida' ? 'vencida' : 'ya_resuelta' };
  }

  /** Tras guardar el dato: anota cuál se creó (solo en una propuesta recién confirmada y todavía sin referencia). */
  function marcarReferencia(id, referencia) {
    db.prepare("UPDATE ia_propuestas SET referencia = ? WHERE id = ? AND estado = 'confirmada' AND referencia IS NULL").run(referencia, String(id));
  }

  /** Si al confirmar el servidor rechazó el dato: la propuesta pasa de 'confirmada' (sin dato creado) a 'fallida'. */
  function marcarFallida(id) {
    db.prepare("UPDATE ia_propuestas SET estado = 'fallida' WHERE id = ? AND estado = 'confirmada' AND referencia IS NULL").run(String(id));
  }

  function registrarActividad({ canal, accion, resultado, detalle = '', referencia = null }) {
    if (!CANALES.includes(canal)) throw new Error(`Canal no válido: ${canal}.`);
    if (!RESULTADOS.includes(resultado)) throw new Error(`Resultado no válido: ${resultado}.`);
    db.prepare('INSERT INTO ia_actividad (momento, canal, accion, resultado, detalle, referencia_tipo, referencia_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(ahora().getTime(), canal, accion, resultado, String(detalle).slice(0, 500), referencia ? referencia.tipo : null, referencia ? String(referencia.id) : null);
  }

  function listarActividad({ limite = 50 } = {}) {
    const n = Math.min(Math.max(Math.floor(Number(limite)) || 50, 1), 500);
    return db.prepare('SELECT * FROM ia_actividad ORDER BY momento DESC, id DESC LIMIT ?').all(n).map((f) => ({
      id: f.id, momento: texto(f.momento), canal: f.canal, accion: f.accion, resultado: f.resultado, detalle: f.detalle,
      referencia: f.referencia_tipo ? { tipo: f.referencia_tipo, id: /^\d+$/.test(f.referencia_id) ? Number(f.referencia_id) : f.referencia_id } : null,
    }));
  }

  return { crear, obtener, buscarPendiente, resolver, marcarReferencia, marcarFallida, registrarActividad, listarActividad };
}

module.exports = { crearPropuestas, TIPOS, CANALES };
