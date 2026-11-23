// Instancias compartidas de los asistentes de IA sobre la base real: control de uso, propuestas y actividad.
const { db } = require('../db');
const { configuracionUso, crearControlUso } = require('./uso');
const { crearPropuestas } = require('./propuestas');

const uso = crearControlUso(db, configuracionUso());
const propuestas = crearPropuestas(db);

module.exports = { uso, propuestas };
