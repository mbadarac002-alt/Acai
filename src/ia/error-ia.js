// Error de la IA con un código estable para que quien lo recibe decida qué responder. Lo usan todos los clientes
// (Claude y Ollama); vive en su propio archivo para que ninguno dependa del otro. cliente.js lo sigue exportando.

class ErrorIA extends Error {
  constructor(codigo, mensaje, status) {
    super(mensaje);
    this.name = 'ErrorIA';
    this.codigo = codigo; // 'ia_no_configurada' | 'ia_no_disponible' | 'ia_error'
    if (status) this.status = status;
  }
}

module.exports = ErrorIA;
