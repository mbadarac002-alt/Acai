// Control de uso de la IA (plan de agentes, A2): tope mensual de tokens y límite de mensajes por hora.
// El tope protege el gasto: al llegar, el asistente se desactiva sin afectar el resto de la aplicación.
// Cada mensaje al modelo queda registrado en la tabla ia_uso (canal, tokens y momento).
const { ahoraLocal } = require('../reglas');
const { agregarColumnasFaltantes } = require('./columnas');

const TOPE_TOKENS_MES = 500000;    // entrada + salida; se ajusta con IA_TOPE_TOKENS_MES al ver el costo real
const MAX_MENSAJES_HORA = 60;      // se ajusta con IA_MAX_MENSAJES_HORA
const AVISO_PCT = 80;
const HORA_MS = 60 * 60 * 1000;

function enteroPositivo(valor, pordefecto) {
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : pordefecto;
}

function configuracionUso(env = process.env) {
  return {
    topeTokensMes: enteroPositivo(env.IA_TOPE_TOKENS_MES, TOPE_TOKENS_MES),
    maxMensajesHora: enteroPositivo(env.IA_MAX_MENSAJES_HORA, MAX_MENSAJES_HORA),
    avisoPct: AVISO_PCT,
  };
}

const tokensValidos = (n) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

function crearControlUso(db, { topeTokensMes, maxMensajesHora, avisoPct = AVISO_PCT, ahora = () => new Date() }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ia_uso (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      momento         INTEGER NOT NULL,  -- milisegundos (UTC), para el límite por hora
      mes             TEXT NOT NULL,     -- YYYY-MM con la hora del negocio, para el tope mensual
      canal           TEXT NOT NULL,     -- 'panel' | 'telegram'
      tokens_entrada  INTEGER NOT NULL DEFAULT 0,
      tokens_salida   INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_ia_uso_mes ON ia_uso(mes);
    CREATE INDEX IF NOT EXISTS idx_ia_uso_momento ON ia_uso(momento);
  `);
  // Bases anteriores a INV-11: se agregan las columnas del motor; las filas viejas quedan sin ese dato.
  agregarColumnasFaltantes(db, 'ia_uso', { proveedor: "TEXT NOT NULL DEFAULT ''", modelo: "TEXT NOT NULL DEFAULT ''" });
  const mesActual = () => ahoraLocal(ahora()).fecha.slice(0, 7);

  function resumen() {
    const mes = mesActual();
    // El tope cuida el gasto: los tokens del modelo local (ollama) no cuestan y se informan aparte.
    const m = db.prepare("SELECT COUNT(*) AS mensajes, COALESCE(SUM(tokens_entrada),0) AS e, COALESCE(SUM(tokens_salida),0) AS s FROM ia_uso WHERE mes = ? AND proveedor <> 'ollama'").get(mes);
    const l = db.prepare("SELECT COALESCE(SUM(tokens_entrada + tokens_salida),0) AS t, COUNT(*) AS n FROM ia_uso WHERE mes = ? AND proveedor = 'ollama'").get(mes);
    const ultimaHora = db.prepare('SELECT COUNT(*) AS n FROM ia_uso WHERE momento > ?').get(ahora().getTime() - HORA_MS).n;
    const tokens = Number(m.e) + Number(m.s);
    const porcentaje = Math.floor((tokens / topeTokensMes) * 100);
    return {
      mes, tokensEntrada: Number(m.e), tokensSalida: Number(m.s), tokens, mensajes: Number(m.mensajes) + Number(l.n), tokensLocales: Number(l.t),
      tope: topeTokensMes, porcentaje, aviso: porcentaje >= avisoPct,
      mensajesUltimaHora: Number(ultimaHora), maxMensajesHora,
    };
  }

  /** Antes de llamar al modelo: { ok: true, aviso, porcentaje } o { ok: false, motivo }. El tope mensual no aplica a ollama; el límite por hora, a todos. */
  function verificar({ proveedor = '' } = {}) {
    const r = resumen();
    const local = proveedor === 'ollama';
    if (!local && r.tokens >= topeTokensMes) return { ok: false, motivo: 'tope_mensual', porcentaje: r.porcentaje };
    if (r.mensajesUltimaHora >= maxMensajesHora) return { ok: false, motivo: 'limite_horario', porcentaje: r.porcentaje };
    return { ok: true, aviso: local ? false : r.aviso, porcentaje: r.porcentaje };
  }

  /** Después de llamar al modelo: guarda los tokens usados (aunque falten datos, el mensaje se cuenta). */
  function registrar({ canal, uso, proveedor = '', modelo = '' }) {
    db.prepare('INSERT INTO ia_uso (momento, mes, canal, tokens_entrada, tokens_salida, proveedor, modelo) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(ahora().getTime(), mesActual(), canal || 'panel', tokensValidos(uso?.entrada), tokensValidos(uso?.salida), String(proveedor ?? '').slice(0, 50), String(modelo ?? '').slice(0, 100));
  }

  return { verificar, registrar, resumen };
}

module.exports = { configuracionUso, crearControlUso };
