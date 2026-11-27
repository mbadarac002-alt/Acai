// Instancias compartidas de los asistentes de IA sobre la base real: control de uso, propuestas y actividad.
const { db } = require('../db');
const { configuracionUso, crearControlUso } = require('./uso');
const { crearPropuestas } = require('./propuestas');
const { crearAuditoria } = require('./auditoria');

const uso = crearControlUso(db, configuracionUso());
const propuestas = crearPropuestas(db);
const auditoria = crearAuditoria(db);

module.exports = { uso, propuestas, auditoria };
