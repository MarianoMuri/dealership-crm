# Arquitectura

## Flujo de un pago

```mermaid
sequenceDiagram
    participant C as Caja
    participant API as API (Express)
    participant DB as PostgreSQL
    participant Q as Cola (mensajes_wa)
    participant M as WhatsApp Cloud API
    participant CL as Cliente

    C->>API: POST /api/pagos
    API->>DB: BEGIN
    API->>DB: INSERT pago (recibo = id)
    API->>DB: INSERT auditoría
    API->>DB: INSERT alerta (si paga un tercero)
    API->>Q: INSERT mensaje "pendiente"
    API->>DB: COMMIT
    API->>Q: toma atómica: pendiente → enviando
    API->>M: plantilla confirmacion_pago
    M-->>API: wamid
    API->>Q: enviando → enviado
    M->>CL: "Recibimos su seña de $1.200.000…"
    M-->>API: webhook firmado: delivered / read / failed
    API->>Q: entregado / leído (o alerta si falló)
```

## Decisiones

### 1. Outbox transaccional en lugar de enviar "en vivo"
El mensaje se guarda en la **misma transacción** que el pago. Si el pago existe, el aviso existe, aunque la API de Meta esté caída en ese momento. El envío ocurre después del `COMMIT`, y un proceso cada 60 segundos reintenta lo pendiente con backoff exponencial.

### 2. Idempotencia
- **Índice único** `(pagoId, plantilla)`: un pago no puede generar dos avisos.
- **Toma atómica**: `UPDATE … SET estado='enviando' WHERE id=? AND estado='pendiente'`. Si dos procesos intentan mandar el mismo mensaje, solo uno lo consigue.
- Los mensajes que quedan trabados en "enviando" más de 10 minutos (por ejemplo, si se cayó el proceso) vuelven a la cola.

### 3. Errores reintentables y definitivos
| Error | Acción |
|---|---|
| Sin conexión, 5xx, 429 o límite de envío (códigos 4, 80007, 130429) | Reintenta a los 2, 4, 8 y 16 minutos |
| 4xx definitivo (plantilla inexistente, parámetros inválidos) | No reintenta y genera alerta |
| Webhook `failed` (por ejemplo, el número no tiene WhatsApp) | Marca el mensaje como fallido y genera alerta para llamar al cliente |

### 4. Webhook seguro
Se guarda el cuerpo crudo del request (`express.json({ verify })`) y se valida la firma `X-Hub-Signature-256` con HMAC SHA-256 y `timingSafeEqual`. Responde 200 de inmediato y procesa después, porque Meta reintenta si la respuesta tarda.

### 5. Estados monótonos
Los webhooks pueden llegar desordenados. El estado solo avanza (`pendiente < enviando < enviado < entregado < leído`); un `delivered` que llega tarde no pisa un `read`.

### 6. Teléfonos: no adivinar
Mandar la confirmación de pago al número equivocado es peor que no mandarla. Si el número es ambiguo (por ejemplo, un "15" que podría ir en dos posiciones), no se envía y se genera una alerta.

### 7. Número de recibo
El recibo sale del `id` que asigna la base (`R-000123`), no de un `COUNT(*)`, que puede repetirse si dos cajas cobran al mismo tiempo.

## Modelo de datos (módulo de pagos)

```mermaid
erDiagram
    CLIENTES ||--o{ PAGOS : tiene
    CLIENTES ||--o{ MENSAJES_WA : recibe
    PAGOS ||--o{ MENSAJES_WA : dispara
    CLIENTES { int id string nombre string telefono string vendedor }
    PAGOS { int id string recibo enum concepto decimal monto string medio bool pagaTercero string registradoPor }
    MENSAJES_WA { int id enum direccion string plantilla string telefono enum estado string waId int intentos date proximoIntento }
    ALERTAS { int id string tipo text detalle bool resuelta }
    AUDITORIA { int id string usuario string area string accion text detalle }
```

`auditoria` es solo de inserción. En PostgreSQL, un trigger bloquea cualquier `UPDATE` o `DELETE` (ver `backend/README.md`).

## Autenticación

```mermaid
sequenceDiagram
    participant F as Frontend
    participant API as API
    participant DB as PostgreSQL
    F->>API: POST /auth/login (mail, contraseña)
    API->>DB: bcrypt.compare · intentos fallidos · bloqueo
    API-->>F: access JWT (15 min) + refresh opaco (30 días)
    F->>API: GET /api/... Authorization: Bearer <access>
    API->>DB: carga el usuario: ¿activo? ¿rol?
    F->>API: POST /auth/renovar (refresh)
    API->>DB: revoca el refresh y emite otro (misma familia)
```

### 8. El rol se lee de la base en cada pedido
El JWT solo lleva el id del usuario. Si el Dueño desactiva a alguien o le cambia el rol, el cambio rige en el pedido siguiente, sin esperar a que venza el token. Desactivar también revoca todas sus sesiones.

### 9. Refresh tokens con rotación y detección de reuso
El refresh es un valor al azar de 48 bytes; en la base se guarda solo su hash SHA-256. Cada renovación lo invalida y emite uno nuevo de la misma *familia*. Si llega uno ya usado, alguien lo copió: se revoca la familia completa, se genera una alerta y se deja registro. Estos cambios se guardan antes de responder el 401, fuera de cualquier transacción que pueda deshacerse.

El frontend tiene que renovar de a una sola vez (una promesa compartida). Dos renovaciones en paralelo con el mismo token se interpretan como reuso.

### 10. Contraseñas e invitaciones
- **Contraseñas:** se guardan con bcrypt (costo 12). Mínimo 10 caracteres, con letras y números, y sin el nombre ni el usuario de la persona.
- **Sin contraseñas por chat:** nadie crea contraseñas ajenas. El alta manda un link de un solo uso que vence a las 72 horas, y cada link nuevo anula el anterior.
- **Respuestas que no revelan cuentas:** el login responde lo mismo si el mail no existe o si la contraseña es incorrecta, y compara contra un hash falso para tardar lo mismo en los dos casos. "Olvidé mi contraseña" responde igual exista o no el mail.
- **Bloqueo:** 5 intentos fallidos bloquean el usuario 15 minutos y generan alerta. Aparte, hay un límite por IP.

### 11. Reglas de roles
| Regla | Por qué |
|---|---|
| Solo Dueño y Gerente administran usuarios | Separación de funciones |
| El Gerente no crea ni modifica Dueños ni Gerentes | Que nadie pueda darse más poder que su jefe |
| Nadie se desactiva ni se cambia el rol a sí mismo | Evita escalar privilegios o borrar el rastro propio |
| Siempre queda al menos un Dueño activo | El sistema nunca queda sin administrador |
| Los usuarios no se borran | Su historial tiene que poder auditarse |
