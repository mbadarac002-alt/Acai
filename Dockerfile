# Imagen de Açaí (spec-docker, INV-10). Las claves y la contraseña se pasan al arrancar, nunca van en la imagen.
FROM node:22-slim
ENV NODE_ENV=production ACAI_CONTENEDOR=1
WORKDIR /app

# Primero las dependencias: si solo cambia el código, Docker reutiliza esta parte.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Se copia solo lo que la aplicación necesita.
COPY src ./src
COPY public ./public

# La base de datos queda en /app/data: montar ahí un volumen para que no se pierda.
RUN mkdir -p /app/data

# Puerto por defecto (se cambia con la variable PORT).
EXPOSE 3000

# Forma exec: node recibe la orden de detenerse y cierra ordenadamente.
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
