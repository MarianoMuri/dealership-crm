# API · Pagos y WhatsApp

Confirmación automática de pagos por WhatsApp. Cuando **Caja** registra una seña o un pago, el cliente recibe al instante un mensaje desde el número de la empresa con el monto, la unidad y el número de recibo. Si el vendedor cobró otra cosa en mano, el cliente se entera ese mismo día.

```
Caja registra el pago ─► pago + historial + mensaje en cola (una sola transacción)
                      ─► Cloud API de Meta ─► WhatsApp del cliente
Meta ─► webhook ─► enviado / entregado / leído / fallido ─► ficha del pago y alertas
```

## Qué resuelve

- **El aviso no depende de nadie.** El mensaje se crea en la misma transacción que el pago: si existe el pago, existe el aviso.
- **Solo Caja dispara el aviso.** El vendedor no puede registrar pagos (403).
- **Cola con reintentos.** Si Meta está caído o limita el envío, se reintenta a los 2, 4, 8 y 16 minutos. Los errores definitivos (por ejemplo, una plantilla inexistente) no se reintentan y generan alerta.
- **Nunca se manda dos veces.** El índice único por pago y plantilla, más la toma atómica del mensaje, lo impiden.
- **Teléfonos argentinos.** Normaliza `0291 15 455-1201`, `+54 9 291…` y otras formas al formato E.164 (`5492914551201`). Si el número es ambiguo o inválido, no adivina: genera una alerta para llamar al cliente.
- **Webhook firmado.** Valida `X-Hub-Signature-256`, así nadie puede inventar un "entregado".
- **Estados en orden.** Un "leído" nunca vuelve a "entregado", aunque los eventos lleguen desordenados.
- **Respuestas del cliente.** Lo que escribe el cliente queda guardado en su ficha.
- **Pago de un tercero.** Genera además una alerta para Administración.

## Correr en local

```bash
npm install
cp .env.example .env        # WA_SIMULAR=true para probar sin número
npm test                    # 28 tests (27 en SQLite; la de concurrencia corre en PostgreSQL)
npm run dev
```

Registrar una seña de prueba (en desarrollo se pasa el usuario por encabezado):

```bash
curl -X POST localhost:3000/api/pagos \
  -H 'Content-Type: application/json' \
  -H 'x-usuario: {"nombre":"Andrea López","rol":"caja"}' \
  -d '{"clienteId":1,"concepto":"Seña","monto":1200000,"medio":"Transferencia","unidad":"Strada Volcano Negro"}'
```

## Endpoints

| Método | Ruta | Quién | Qué hace |
|---|---|---|---|
| POST | `/api/pagos` | Caja | Registra el pago y dispara el WhatsApp |
| GET | `/api/pagos/:id/whatsapp` | Caja, Administración, Gerente, Dueño | Estado del aviso: enviado, entregado, leído o fallido |
| GET | `/webhooks/whatsapp` | Meta | Verificación del webhook |
| POST | `/webhooks/whatsapp` | Meta | Estados de los mensajes y mensajes de clientes |

## Puesta en marcha con WhatsApp real

1. Crear o verificar la cuenta de **Meta Business** a nombre de la empresa
2. En **WhatsApp Manager**, conectar el número de la empresa. Si ya está en la app WhatsApp Business, se puede usar la coexistencia y seguir usando la app.
3. Enviar a aprobación la plantilla `plantillas/confirmacion_pago.json` (categoría **Utility**, idioma `es_AR`).
4. Crear un **token de usuario del sistema** con permisos `whatsapp_business_messaging` y `whatsapp_business_management`.
5. Completar `.env`: `WA_PHONE_NUMBER_ID`, `WA_TOKEN`, `WA_APP_SECRET`, `WA_VERIFY_TOKEN`, `TEL_ADMINISTRACION`, y poner `WA_SIMULAR=false`.
6. En la app de Meta, configurar el webhook con la URL `https://<dominio>/webhooks/whatsapp`, el mismo `WA_VERIFY_TOKEN`, y suscribirse al campo `messages`.
7. Confirmar en la documentación de Meta la versión vigente de la Graph API (`WA_API_VERSION`).

## Producción

- Usar migraciones en lugar de `sequelize.sync()`.
- Reemplazar el encabezado `x-usuario` por el login JWT del CRM. En producción ese atajo ya está apagado.
- Historial inalterable en PostgreSQL:
  ```sql
  CREATE FUNCTION bloquear_cambios() RETURNS trigger AS $$
  BEGIN RAISE EXCEPTION 'La auditoría no se puede modificar ni borrar'; END; $$ LANGUAGE plpgsql;
  CREATE TRIGGER auditoria_solo_insert BEFORE UPDATE OR DELETE ON auditoria
    FOR EACH ROW EXECUTE FUNCTION bloquear_cambios();
  ```
- El token de Meta y el app secret van en las variables del hosting, nunca en el repo.

## Stack

Node 18+ · Express · Sequelize · PostgreSQL · Jest + Supertest · WhatsApp Cloud API (Meta)
