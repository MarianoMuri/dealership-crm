# Deploy

Una sola imagen Docker: la API sirve el frontend. Necesita PostgreSQL y un disco persistente para las fotos.

## Render (blueprint incluido)

1. En Render: **New → Blueprint** y elegir este repositorio. `render.yaml` crea el servicio web, la base PostgreSQL y el disco de fotos.
2. Completar las variables marcadas como manuales:
   - `APP_URL`: la URL pública (por ejemplo `https://crm.tudominio.com`). Se usa en los links de invitación.
   - `EMPRESA_NOMBRE` y `TEL_ADMINISTRACION`: aparecen en los WhatsApp al cliente.
   - `PUNTO_VENTA`: el punto de venta de facturación.
   - WhatsApp (`WA_*`): dejar `WA_SIMULAR=true` hasta tener el número verificado y las plantillas aprobadas.
3. `JWT_SECRET` lo genera Render. No se comparte ni se sube al repositorio.
4. Crear el primer usuario desde el **Shell** del servicio:
   ```bash
   node scripts/crear-duenio.js "Nombre Apellido" mail@empresa.com
   ```
   El comando muestra el link para elegir la contraseña. El resto de los usuarios se crean desde la pantalla de Usuarios.
5. En Meta, configurar el webhook en `https://<tu-dominio>/webhooks/whatsapp` con el `WA_VERIFY_TOKEN`.

## Otro hosting (Railway, Fly.io, un VPS)

```bash
docker build -t dealership-crm .
docker run -p 3000:3000 \
  -e DATABASE_URL=postgres://... \
  -e JWT_SECRET=... \
  -e APP_URL=https://crm.tudominio.com \
  -v /ruta/persistente:/data \
  dealership-crm
```

## Antes de usarlo con datos reales

- **Backups** automáticos de la base (el plan de Render los incluye; en un VPS, `pg_dump` programado).
- **Migraciones:** hoy el esquema se crea con `sequelize.sync()`. Antes de cambiar el esquema con datos cargados, pasar a migraciones.
- **Mail:** configurar un proveedor para que las invitaciones y la recuperación de contraseña lleguen por mail.
- **ARCA:** con el certificado digital y el punto de venta electrónico, `FACTURADOR=arca`.
