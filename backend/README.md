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
cp .env.example .env        # completar JWT_SECRET; WA_SIMULAR=true para probar sin número
npm test                    # 181 tests (175 en SQLite; concurrencia, trigger del historial y migraciones corren en PostgreSQL)
npm run migrar              # aplica las migraciones pendientes (el servidor también lo hace al arrancar)
npm run datos-demo          # opcional, base vacía: un usuario por rol, stock y clientes de prueba
npm run dev
```

Primer uso: crear el Dueño (muestra el link para elegir la contraseña). Los demás usuarios se crean desde el sistema.

```bash
npm run crear-duenio -- "Valeria Ortiz" valeria@concesionaria.demo
```

Ingresar y registrar una seña (con un usuario de rol Caja):

```bash
TOKEN=$(curl -s -X POST localhost:3000/api/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"andrea@concesionaria.demo","clave":"..."}' | jq -r .accessToken)

curl -X POST localhost:3000/api/pagos -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"clienteId":1,"concepto":"Seña","monto":1200000,"medio":"Transferencia","unidadTipo":"0km","unidadId":1}'
```

## Endpoints

| Método | Ruta | Quién | Qué hace |
|---|---|---|---|
| POST | `/api/auth/login` | Cualquiera | Mail y contraseña → token de acceso (15 min) y token de sesión (30 días) |
| POST | `/api/auth/renovar` | Cualquiera | Rota el token de sesión y entrega uno de acceso nuevo |
| POST | `/api/auth/logout` | Cualquiera | Cierra la sesión |
| POST | `/api/auth/definir-clave` | Link de invitación | Elegir la contraseña (alta o recuperación) |
| POST | `/api/auth/olvide-clave` | Cualquiera | Manda el link de recuperación (no revela si el mail existe) |
| GET | `/api/auth/yo` | Logueado | Datos del usuario actual |
| POST | `/api/clientes` | Recepción, Gerente, Dueño | Alta con la pregunta del usado obligatoria; asignación por turnos |
| GET | `/api/clientes` | Logueado | Listado con búsqueda y filtros (el vendedor ve solo los suyos) |
| GET | `/api/clientes/:id` | Logueado | Ficha con el historial de contactos |
| PATCH | `/api/clientes/:id` | Según el campo | Datos; el vendedor no cambia el teléfono ni quita el usado |
| POST | `/api/clientes/:id/seguimientos` | Su vendedor, Gerente | Contacto realizado + próxima acción obligatoria |
| POST | `/api/clientes/:id/no-compro` | Su vendedor, Gerente | Motivo obligatorio; alerta si tenía usado |
| POST | `/api/clientes/:id/venta-informada` | Su vendedor | Queda pendiente hasta la seña en Caja |
| GET | `/api/tablero` | Vendedor, Gerente, Dueño | Leads, seguimientos (atrasados, hoy, próximos) y ranking |
| GET | `/api/stock` | Logueado | 0km y usados con resumen; costos solo para quien corresponde |
| POST | `/api/stock/0km` | Administración | Alta manual de un 0km (queda pendiente de recepción) |
| POST | `/api/stock/:tipo/importar` | Administración (0km), Usados | Filas de Excel: sin `confirmar` valida; con `confirmar: true` importa las válidas |
| POST | `/api/stock/0km/:id/recibir` | Administración | Recepción en playa: km, llaves, kit y daños |
| POST | `/api/stock/usados` | Usados | Alta de usado (queda pendiente hasta tener fotos; titular obligatorio si el 08 no es de la concesionaria) |
| POST | `/api/stock/usados/:id/fotos` | Usados, Gerente, Dueño | Subir fotos (multipart, campo `fotos`). La primera pasa el usado al stock |
| GET | `/api/stock/usados/:id/fotos` | Logueado | Galería con links firmados |
| GET | `/api/fotos/:id?exp=…&firma=…` | Link firmado | La foto (vence a los 60 min) |
| POST | `/api/stock/usados/:id/ingresar` | Usados | Corregir titular y km de un usado pendiente |
| GET | `/api/stock/:tipo/:id` | Logueado | Ficha con historial de precios, gastos y margen |
| POST | `/api/stock/:tipo/:id/precio` | Gerente, Dueño, Usados | Cambio de precio con motivo; las bajas de Usados quedan pendientes |
| POST | `/api/stock/precios/:id/resolver` | Gerente, Dueño | Aprobar o rechazar una baja |
| POST | `/api/stock/:tipo/:id/bloquear` · `desbloquear` | Gerente, Dueño | Bloqueo para la venta con motivo |
| POST | `/api/stock/usados/:id/gastos` | Usados, Gerente, Dueño | Gasto con proveedor (alerta si supera el 8% de la toma) |
| POST | `/api/stock/usados/:id/vender` | Usados | Venta con alertas de venta rápida y barata y de comprador repetido |
| GET | `/api/ventas/:clienteId/documentacion` | Admin, Gerencia, su vendedor | Checklist de la venta (0km o usado; prenda si hay crédito) |
| PUT | `/api/ventas/:clienteId/documentacion/:clave` | Admin, Gerente, Dueño | Marcar o desmarcar un documento (desmarcar genera alerta) |
| POST | `/api/ventas/:clienteId/entregar` | Gerente, Dueño | Entrega: exige documentación, saldo cero y estado de cuenta enviado |
| GET | `/api/panel` | Gerente, Dueño | Alertas abiertas e indicadores por vendedor |
| POST | `/api/alertas/:id/resolver` | Gerente, Dueño | Cerrar una alerta contando qué se verificó |
| GET | `/api/auditoria` | Gerente, Dueño | Historial con filtros (área, usuario, texto, fechas) |
| GET | `/api/comisiones?mes=AAAA-MM` | Vendedor (lo suyo), Gerente, Dueño | Comisiones sobre el neto facturado |
| GET/PUT | `/api/asistente/ajustes` | Gerente, Dueño | Prender o apagar el asistente y elegir el modelo |
| GET | `/api/asistente/conversaciones` | Gerente, Dueño | Conversaciones con puntaje y quién atiende |
| GET | `/api/asistente/clientes/:id/conversacion` | Su vendedor, Gerencia | Mensajes de WhatsApp y calificación |
| POST | `/api/asistente/clientes/:id/whatsapp` | Su vendedor, Gerencia | Responder por WhatsApp (dentro de las 24 h) |
| GET/POST/PUT | `/api/asistente/financiacion` | Ver: todos · Cambiar: Gerencia | Líneas de financiación y simulador |
| GET/POST | `/api/ia/resumen-diario` | Gerente, Dueño | Último resumen diario o generarlo ahora |
| GET | `/api/ia/patrones` | Gerente, Dueño | Señales por vendedor (IA) |
| POST | `/api/ia/clientes/:id/ayuda` | Su vendedor, Gerencia | Resumen, próximo paso y mensaje sugerido |
| POST | `/api/ia/documento` | Usados, Admin, Recepción, Gerencia | Lee cédula, título, 08 o DNI (foto, no se guarda) |
| POST | `/api/ia/precio-toma` | Usados, Gerencia | Rango de toma sugerido |
| POST | `/api/ia/preguntar` | Gerente, Dueño | Preguntas en lenguaje común |
| GET | `/api/reportes/{ventas,pagos,clientes,stock}.xlsx?mes=AAAA-MM` | Gerente, Dueño | Reportes en Excel (cada descarga queda en el historial) |
| PUT | `/api/comisiones/porcentaje` | Dueño | Cambiar el % (rige para lo que se facture desde ese momento) |
| GET | `/api/usuarios` | Dueño, Gerente | Listado y roles que puede asignar |
| POST | `/api/usuarios` | Dueño, Gerente | Alta con invitación por mail |
| PATCH | `/api/usuarios/:id` | Dueño, Gerente | Cambiar rol, nombre, activar o desactivar |
| POST | `/api/usuarios/:id/reenviar-invitacion` | Dueño, Gerente | Nuevo link (anula el anterior) |
| POST | `/api/pagos` | Caja | Registra el pago y dispara el WhatsApp. La seña indica `unidadTipo` (`0km`/`usado`) y `unidadId`, y la reserva |
| POST | `/api/stock/:tipo/:id/liberar-reserva` | Gerente, Dueño | Libera la reserva con motivo (alerta si había pagos) |
| GET | `/api/caja/estado-cuenta/:clienteId` | Caja, Admin, Gerencia, su vendedor | Precio − descuentos − usado entregado − pagos = saldo |
| POST | `/api/caja/estado-cuenta/:clienteId/enviar` | Caja, Admin, Gerencia | Estado de cuenta por WhatsApp (plantilla `estado_cuenta`) |
| POST | `/api/caja/descuentos` | Su vendedor | Pedido de descuento con motivo |
| POST | `/api/caja/descuentos/:id/resolver` | Gerente, Dueño | Aprobar o rechazar |
| POST | `/api/caja/facturas` | Caja, Administración | Factura A o B del 0km reservado (CUIT validado, numeración correlativa) |
| POST | `/api/caja/financiaciones` | Su vendedor, Admin, Caja, Gerencia | Solicitud de crédito prendario, plan de ahorro o leasing |
| POST | `/api/caja/financiaciones/:id/avanzar` · `rechazar` | Admin, Caja, Gerencia | Etapas; al liquidarse entra como pago |
| GET | `/api/pagos/:id/whatsapp` | Caja, Administración, Gerente, Dueño | Estado del aviso: enviado, entregado, leído o fallido |
| GET | `/webhooks/whatsapp` | Meta | Verificación del webhook |
| POST | `/webhooks/whatsapp` | Meta | Estados de los mensajes y mensajes de clientes |

## Puesta en marcha con WhatsApp real

1. Crear o verificar la cuenta de **Meta Business** a nombre de la empresa
2. En **WhatsApp Manager**, conectar el número de la empresa. Si ya está en la app WhatsApp Business, se puede usar la coexistencia y seguir usando la app.
3. Enviar a aprobación las plantillas de `plantillas/`: `confirmacion_pago`, `estado_cuenta` y `encuesta_venta` (categoría **Utility**) y `seguimiento_lead` (categoría **Marketing**, la usa el asistente para retomar contacto), idioma `es_AR`. La encuesta de venta manda el link propio del cliente (`/e/...`); la misma encuesta sale por mail si el cliente tiene mail.
4. Crear un **token de usuario del sistema** con permisos `whatsapp_business_messaging` y `whatsapp_business_management`.
5. Completar `.env`: `WA_PHONE_NUMBER_ID`, `WA_TOKEN`, `WA_APP_SECRET`, `WA_VERIFY_TOKEN`, `TEL_ADMINISTRACION`, y poner `WA_SIMULAR=false`.
6. En la app de Meta, configurar el webhook con la URL `https://<dominio>/webhooks/whatsapp`, el mismo `WA_VERIFY_TOKEN`, y suscribirse al campo `messages`.
7. Confirmar en la documentación de Meta la versión vigente de la Graph API (`WA_API_VERSION`).

## Producción

- Usar migraciones en lugar de `sequelize.sync()`.
- Configurar `JWT_SECRET` (mínimo 32 caracteres), `APP_URL` y `CORS_ORIGINS`.
- Historial inalterable: el trigger de PostgreSQL que rechaza `UPDATE` y `DELETE` en `auditoria` y `eventos` se crea solo al sincronizar la base (ver `src/db.js`). En producción conviene además que el usuario de la aplicación no tenga permisos de `TRUNCATE` ni `DROP`.
- El token de Meta y el app secret van en las variables del hosting, nunca en el repo.

## Stack

Node 18+ · Express · Sequelize · PostgreSQL · Jest + Supertest · WhatsApp Cloud API (Meta)
