// Auditoría de las ejecuciones del asistente de la propietaria (spec 10, INV-09): una fila por mensaje, con las
// herramientas usadas, los pasos, la duración y cómo terminó. No guarda parámetros ni resultados, protege los datos de
// contacto del texto y borra lo que tiene más de 90 días. Desde INV-11 anota también el proveedor y el modelo de IA que
// atendió cada ejecución (por ejemplo ollama/qwen2.5:3b), para auditar qué motor tomó cada decisión.
const { ahoraLocal } = require('../reglas');
const { agregarColumnasFaltantes } = require('./columnas');

const DIAS_CONSERVACION = 90;
const MAX_TEXTO = 200;
const SIN_TEXTO = '[texto no guardado: datos de contacto]';
const HERRAMIENTAS_DELIVERY = ['listar_pedidos_delivery', 'proponer_delivery'];
const PALABRAS_CONTACTO = /delivery|direccion|domicilio|calle|telefono/;
const FECHA_ISO = /(\d{4}-\d{2}-\d{2})/;
const NUMERO_LARGO = /\d(?:[ .\-()]{0,2}\d){7,}/g;   // 8 o más dígitos: teléfonos y DNI

const sinAcentos = (t) => t.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Lo que se puede guardar del mensaje. Reduce el riesgo, pero no reconoce cualquier dato personal escrito libremente. */
function protegerTexto(texto, herramientas = []) {
  const limpio = String(texto ?? '').replace(/^\[Mensaje reenviado[^\]]*\]\n/, '[reenviado] ');
  if (herramientas.some(h => HERRAMIENTAS_DELIVERY.includes(h)) || PALABRAS_CONTACTO.test(sinAcentos(limpio))) return SIN_TEXTO;
  // Las fechas AAAA-MM-DD se apartan para no confundirlas con un número largo (quedan en las posiciones impares).
  return limpio.split(FECHA_ISO).map((parte, i) => (i % 2 ? parte : parte.replace(NUMERO_LARGO, '[número]'))).join('').slice(0, MAX_TEXTO);
}

function crearAuditoria(db, { ahora = () => new Date() } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      momento       INTEGER NOT NULL,
      origen        TEXT NOT NULL CHECK (origen IN ('panel','telegram')),
      mensaje       TEXT NOT NULL DEFAULT '',
      herramientas  TEXT NOT NULL DEFAULT '[]',  -- solo los nombres, en orden (JSON)
      pasos         INTEGER NOT NULL DEFAULT 0,
      latencia_ms   INTEGER NOT NULL DEFAULT 0,
      estado        TEXT NOT NULL CHECK (estado IN ('ok','error','circuit_breaker')),
      motivo        TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_momento ON audit_logs(momento);
  `);
  // Bases anteriores a INV-11: se agregan las columnas del motor; las filas viejas quedan sin ese dato.
  agregarColumnasFaltantes(db, 'audit_logs', { proveedor: "TEXT NOT NULL DEFAULT ''", modelo: "TEXT NOT NULL DEFAULT ''" });
  const borrarViejos = () => db.prepare('DELETE FROM audit_logs WHERE momento < ?').run(ahora().getTime() - DIAS_CONSERVACION * 24 * 60 * 60 * 1000);

  /** mensaje: ya protegido con protegerTexto (se vuelve a aplicar por las dudas). */
  function registrar({ origen, mensaje = '', herramientas = [], pasos = 0, latenciaMs = 0, estado, motivo = '', proveedor = '', modelo = '' }) {
    borrarViejos();
    const nombres = herramientas.map(h => String(h).slice(0, 50));
    const texto = mensaje === SIN_TEXTO ? SIN_TEXTO : protegerTexto(mensaje, nombres);
    db.prepare('INSERT INTO audit_logs (momento, origen, mensaje, herramientas, pasos, latencia_ms, estado, motivo, proveedor, modelo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(ahora().getTime(), origen, texto, JSON.stringify(nombres), pasos, Math.max(0, Math.round(latenciaMs)), estado, motivo, String(proveedor ?? '').slice(0, 50), String(modelo ?? '').slice(0, 100));
  }

  function listar({ limite = 20 } = {}) {
    borrarViejos();
    return db.prepare('SELECT * FROM audit_logs ORDER BY momento DESC, id DESC LIMIT ?').all(limite).map((f) => {
      const a = ahoraLocal(new Date(f.momento));
      return { ...f, momento: `${a.fecha} ${a.hora}`, herramientas: JSON.parse(f.herramientas), motor: f.proveedor && f.modelo ? `${f.proveedor}/${f.modelo}` : '' };
    });
  }

  return { registrar, listar };
}

module.exports = { crearAuditoria, protegerTexto };
