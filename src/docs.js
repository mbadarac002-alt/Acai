// Documentación interactiva de la API (Swagger UI) en /api-docs. Se monta detrás del acceso del panel (ver server.js).
// La pantalla de Swagger UI se carga desde un CDN con la versión fija, así que hace falta conexión para verla.
const express = require('express');
const spec = require('./openapi');

const SWAGGER_UI = '5.17.14';
const CDN = `https://cdn.jsdelivr.net/npm/swagger-ui-dist@${SWAGGER_UI}`;

const pagina = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>API del panel · Açaí</title>
  <link rel="stylesheet" href="${CDN}/swagger-ui.css">
</head>
<body>
  <div id="swagger"></div>
  <script src="${CDN}/swagger-ui-bundle.js"></script>
  <script>
    window.ui = SwaggerUIBundle({ url: '/api-docs/openapi.json', dom_id: '#swagger', deepLinking: true, docExpansion: 'list', tryItOutEnabled: true });
  </script>
</body>
</html>
`;

const router = express.Router();
router.get('/', (req, res) => { res.set('Cache-Control', 'no-store'); res.type('html').send(pagina); });
router.get('/openapi.json', (req, res) => { res.set('Cache-Control', 'no-store'); res.json(spec); });

module.exports = { router };
