# Imagen única: la API sirve el frontend (mismo dominio, sin CORS).
# 1) Build del frontend
FROM node:22-alpine AS web
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# 2) API con dependencias de producción
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY backend/src ./src
COPY backend/scripts ./scripts
COPY backend/plantillas ./plantillas
COPY backend/migraciones ./migraciones
COPY --from=web /app/frontend/dist /app/frontend/dist
# Las fotos van a un disco persistente montado en /data (ver render.yaml).
ENV UPLOADS_DIR=/data/uploads
RUN mkdir -p /data/uploads && chown -R node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://localhost:${PORT:-3000}/salud || exit 1
CMD ["node", "src/server.js"]
