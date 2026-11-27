// Modo "simular" de las cargas (RA-1 del asistente de la propietaria): con ?simular=1 se valida y se calcula igual que al
// guardar, pero no se escribe nada en la base y se responde 200 con lo que se guardaría.
const simula = (req) => ['1', 'true'].includes(String(req.query.simular || '').toLowerCase());

module.exports = { simula };
