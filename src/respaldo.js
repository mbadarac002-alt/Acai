// Copia de seguridad descargable (spec-respaldo): una foto completa y consistente de la base en un archivo temporal,
// que se borra apenas se entrega. Guarda cuándo fue la última descarga para avisar si hace falta otra.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ahoraLocal } = require('./reglas');

const DIAS_PARA_AVISAR = 7;
const DIA_MS = 24 * 60 * 60 * 1000;

function crearRespaldo(db, { ahora = () => new Date() } = {}) {
  db.exec('CREATE TABLE IF NOT EXISTS respaldo (id INTEGER PRIMARY KEY CHECK (id = 1), momento INTEGER NOT NULL)');

  /** Genera la copia. Devuelve { archivo, nombre, borrar }; quien la usa tiene que llamar a borrar(). */
  function generar() {
    const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'acai-copia-'));
    const borrar = () => fs.rmSync(carpeta, { recursive: true, force: true });
    try {
      const a = ahoraLocal(ahora());
      const nombre = `acai-copia-${a.fecha}-${a.hora.replace(':', '')}.db`;
      const archivo = path.join(carpeta, nombre);
      db.prepare('VACUUM INTO ?').run(archivo); // foto consistente, sin frenar ni modificar la base
      return { archivo, nombre, borrar };
    } catch (e) {
      borrar();
      throw e;
    }
  }

  const registrarDescarga = () => db.prepare(
    'INSERT INTO respaldo (id, momento) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET momento = excluded.momento').run(ahora().getTime());

  function estado() {
    const fila = db.prepare('SELECT momento FROM respaldo WHERE id = 1').get();
    if (!fila) return { ultima: null, dias: null, avisar: true };
    const pasado = ahora().getTime() - fila.momento;
    const a = ahoraLocal(new Date(fila.momento));
    return { ultima: `${a.fecha} ${a.hora}`, dias: Math.floor(pasado / DIA_MS), avisar: pasado > DIAS_PARA_AVISAR * DIA_MS };
  }

  return { generar, registrarDescarga, estado };
}

module.exports = { crearRespaldo };
