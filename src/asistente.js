// Rutas del asistente de la propietaria (se montan bajo /api/admin/asistente, ya protegidas por el acceso del panel).
// Por ahora: ver, confirmar y cancelar propuestas, y el registro de actividad. El chat se agrega en la etapa D.
const express = require('express');
const { propuestas } = require('./ia');
const { crearConfirmacion } = require('./ia/confirmacion');

const confirmacion = crearConfirmacion(propuestas);
const router = express.Router();

router.get('/propuestas/:id', (req, res) => {
  const p = propuestas.obtener(req.params.id);
  if (!p) return res.status(404).json({ errores: ['No se encontró la propuesta.'] });
  res.json(p);
});

router.post('/propuestas/:id/confirmar', (req, res) => {
  const r = confirmacion.confirmar(req.params.id);   // se ignora el cuerpo: solo se guarda lo propuesto
  res.status(r.status).json(r.cuerpo);
});

router.post('/propuestas/:id/cancelar', (req, res) => {
  const r = confirmacion.cancelar(req.params.id);
  res.status(r.status).json(r.cuerpo);
});

router.get('/actividad', (req, res) => {
  res.json(propuestas.listarActividad({ limite: req.query.limite }));
});

module.exports = { router };
