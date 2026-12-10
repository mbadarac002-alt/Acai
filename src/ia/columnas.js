// Migración mínima de las tablas del asistente: agrega las columnas que le falten a una tabla que ya existe (una base
// anterior). No toca las filas que ya hay y se puede repetir sin problema.

/** columnas: { nombre: 'definición SQL' }. Cada una necesita un DEFAULT, porque SQLite no agrega columnas NOT NULL sin él. */
function agregarColumnasFaltantes(db, tabla, columnas) {
  const existentes = new Set(db.prepare(`PRAGMA table_info(${tabla})`).all().map(c => c.name));
  for (const [nombre, definicion] of Object.entries(columnas)) {
    if (!existentes.has(nombre)) db.exec(`ALTER TABLE ${tabla} ADD COLUMN ${nombre} ${definicion}`);
  }
}

module.exports = { agregarColumnasFaltantes };
