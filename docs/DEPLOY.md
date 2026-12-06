# Deploy

Una sola imagen Docker: la API sirve el frontend. Necesita PostgreSQL y un disco persistente para las fotos.

## Render (blueprint incluido)

1. En Render: **New → Blueprint** y elegir este repositorio. `render.yaml` crea el servicio web, la base PostgreSQL y el disco de fotos.
2. Completar las variables marcadas como manuales:
   - `APP_URL`: la URL pública (por ejemplo `https://crm.tudominio.com`). Se usa en los links de invitación.
   - `EMPRESA_NOMBRE` y `TEL_ADMINISTRACION`: aparecen en los WhatsApp al cliente.
   - `PUNTO_VENTA`: el punto de venta de facturación.
   - WhatsApp (`WA_*`): dejar `WA_SIMULAR=true` hasta tener el número verificado y las plantillas aprobadas (`backend/plantillas/*.json`: confirmación de pago, estado de cuenta y encuesta postventa).
   - Asistente IA: `ANTHROPIC_API_KEY` (la clave de la API de Claude). Sin ella el asistente queda apagado. Se prende, se apaga y se elige el modelo desde la pantalla "Asistente IA".
   - Mail: `RESEND_API_KEY` y `MAIL_REMITENTE` con un dominio verificado en Resend (puede ser el mismo dominio y la misma cuenta que ya usan otros sistemas). `MAIL_RESPONDER_A` es la casilla real donde llegan las respuestas.
3. `JWT_SECRET` lo genera Render. No se comparte ni se sube al repositorio.
4. Crear el primer usuario desde el **Shell** del servicio:
   ```bash
   node scripts/crear-duenio.js "Nombre Apellido" mail@empresa.com
   ```
   El comando muestra el link para elegir la contraseña. El resto de los usuarios se crean desde la pantalla de Usuarios.
5. En Meta, configurar el webhook en `https://<tu-dominio>/webhooks/whatsapp` con el `WA_VERIFY_TOKEN`.

## Backup diario a Google Drive

El blueprint crea un trabajo programado (`dealership-crm-backup`) que todos los días a las 03:00 (hora de Argentina) copia la base por la red interna, la cifra y la sube a la carpeta **"Backups CRM (automático)"** de Drive.

Qué se conserva:
- **Cada copia es la base completa**, con todo el historial desde el primer día (en el sistema nada se borra).
- **Diarias:** las de los últimos 30 días.
- **Mensuales:** la primera copia de cada mes se guarda **para siempre**, así queda una foto de la base por mes durante años.

Variables (manuales, en el panel del hosting):

| Variable | Qué es |
|---|---|
| `BACKUP_PASSPHRASE` | Clave de cifrado. **Guardarla en un gestor de contraseñas:** sin ella ninguna copia se puede abrir |
| `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET`, `GDRIVE_REFRESH_TOKEN` | Acceso OAuth a Drive con permiso `drive.file`. Si ya hay un acceso creado para otro sistema, se pueden reutilizar los mismos valores: cada sistema usa su propia carpeta |
| `BACKUP_RETENTION_DAYS` | Opcional. Días de copias diarias (30 por defecto) |
| `BACKUP_MENSUALES_ANIOS` | Opcional. Años que se guardan las copias mensuales. Vacío o 0: para siempre |
| `BACKUP_CARPETA` | Opcional, nombre de la carpeta en Drive |

Para probarlo sin esperar: *Trigger Run* en el trabajo programado. El log tiene que terminar en `Subido: crm-AAAA-MM-DD-HHMM.dump.enc`.

Para abrir una copia: bajar el `.dump.enc` de Drive y correr

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in crm-AAAA-MM-DD-HHMM.dump.enc -out crm.dump
pg_restore --no-owner --dbname="postgres://..." crm.dump   # en una base vacía
```

En Railway u otro hosting: un servicio aparte con *Root Directory* `backup`, cron `0 6 * * *` y las mismas variables (`DATABASE_URL` como referencia interna a la base).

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

- **Backup:** cargar las variables del trabajo programado y hacer una corrida de prueba.
- **Migraciones:** se aplican solas al arrancar el servidor (`npm run migrar` para correrlas a mano).
- **Mail:** verificar el dominio en Resend y probar una invitación.
- **ARCA:** con el certificado digital y el punto de venta electrónico, `FACTURADOR=arca`.
