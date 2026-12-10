// O8 · docker-compose.yml y .env.example (spec-ia-compose, reglas 12 a 16). Pruebas estáticas: no hace falta Docker.
// La prueba real con Docker Desktop es O9.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..');
const leer = (f) => fs.readFileSync(path.join(raiz, f), 'utf8').replace(/\r\n/g, '\n');
const compose = () => leer('docker-compose.yml');
const sinComentarios = (t) => t.split('\n').filter(l => !l.trim().startsWith('#')).join('\n');

/** Bloque de un servicio: desde "  nombre:" hasta el siguiente servicio o sección de primer nivel. */
function servicio(nombre) {
  const m = sinComentarios(compose()).match(new RegExp(`^  ${nombre}:\\n((?:(?:    .*)?\\n)+)`, 'm'));
  assert.ok(m, `falta el servicio ${nombre}`);
  return m[1];
}

test('hay dos servicios: app (con el Dockerfile existente) y ollama (imagen oficial)', () => {
  const c = sinComentarios(compose());
  assert.deepEqual([...c.matchAll(/^  ([a-z]+):$/gm)].map(m => m[1]).filter(n => ['app', 'ollama'].includes(n)), ['app', 'ollama']);
  assert.match(servicio('app'), /^    build: \.$/m);
  assert.match(servicio('ollama'), /^    image: ollama\/ollama(:[\w.-]+)?$/m);
});

test('ollama va en el perfil local y la app no tiene perfil ni depende de ollama para arrancar', () => {
  assert.match(servicio('ollama'), /^    profiles: \[local\]$/m);
  assert.doesNotMatch(servicio('app'), /profiles:/);
  assert.doesNotMatch(servicio('app'), /depends_on/, 'la app arranca sola, con Claude');
});

test('los modelos y los datos van en volúmenes con nombre, independientes', () => {
  assert.match(servicio('app'), /^      - acai_datos:\/app\/data$/m);
  assert.match(servicio('ollama'), /^      - ollama_modelos:\/root\/\.ollama$/m);
  const c = sinComentarios(compose());
  const vols = c.match(/^volumes:\n((?:  .*\n?)+)/m);
  assert.ok(vols, 'falta la sección de volúmenes');
  assert.deepEqual([...vols[1].matchAll(/^  (\w+):/gm)].map(m => m[1]).sort(), ['acai_datos', 'ollama_modelos']);
});

test('ollama no publica su puerto: solo lo alcanza la app por la red interna', () => {
  const o = servicio('ollama');
  assert.doesNotMatch(o, /^    ports:/m);
  assert.match(o, /^    expose:\n      - "11434"$/m);
});

test('la app publica su puerto y lee la configuración del archivo .env (opcional, para que el error sea claro)', () => {
  const a = servicio('app');
  assert.match(a, /ports:\n      - "\$\{PUERTO_ACAI:-3000\}:3000"/);
  assert.match(a, /env_file:\n      - path: \.env\n        required: false/);
  assert.match(a, /^      PORT: "?3000"?$/m, 'el puerto interno es fijo, el externo se elige con PUERTO_ACAI');
});

test('el healthcheck de ollama no usa curl (la imagen no lo trae) y reinicia salvo parada manual', () => {
  const o = servicio('ollama');
  assert.match(o, /healthcheck:\n      test: \["CMD", "ollama", "list"\]/);
  assert.doesNotMatch(o, /curl|wget/);
  assert.match(o, /restart: unless-stopped/);
  assert.match(servicio('app'), /restart: unless-stopped/);
});

test('ollama mantiene el modelo cargado en memoria (si no, cada consulta tras 5 minutos de pausa tarda como la primera)', () => {
  assert.match(servicio('ollama'), /^    environment:\n      OLLAMA_KEEP_ALIVE: "\$\{OLLAMA_KEEP_ALIVE:-24h\}"$/m);
});

test('el compose no contiene claves, contraseñas ni direcciones de internet con secretos', () => {
  const c = compose();
  assert.doesNotMatch(c, /sk-ant-|\bre_[A-Za-z0-9_]{10,}|\d{8,10}:[A-Za-z0-9_-]{35}/);
  assert.doesNotMatch(sinComentarios(c), /(PASSWORD|API_KEY|TOKEN|SECRET)\s*[:=]\s*[^\s$"'{]/, 'ningún secreto con valor escrito');
});

test('.env.example lista las variables, sin valores secretos, y el servicio ollama se alcanza por su nombre', () => {
  const e = leer('.env.example');
  for (const v of ['ADMIN_PASSWORD', 'ANTHROPIC_API_KEY', 'IA_PROVEEDOR', 'OLLAMA_MODELO', 'OLLAMA_TIMEOUT_MS', 'IA_TOPE_TOKENS_MES', 'PUERTO_ACAI'])
    assert.match(e, new RegExp(`^#? ?${v}=`, 'm'), `falta ${v}`);
  assert.doesNotMatch(e, /sk-ant-|^ADMIN_PASSWORD=\S/m, 'ni clave ni contraseña escritas');
  assert.match(e, /^IA_PROVEEDOR=anthropic$/m, 'por defecto se usa Claude');
  assert.doesNotMatch(e, /^OLLAMA_URL=/m, 'la URL de ollama ya viene bien por defecto dentro del contenedor');
});

test('.env queda fuera de git y de la imagen; .env.example sí se versiona', () => {
  const gi = leer('.gitignore'), di = leer('.dockerignore');
  assert.match(gi, /^\.env$/m);
  assert.match(gi, /^!\.env\.example$/m);
  assert.match(di, /^\.env$/m);
  assert.match(di, /^\.env\.\*$/m);
  assert.match(di, /^docker-compose\.yml$/m, 'el compose no hace falta dentro de la imagen');
});
