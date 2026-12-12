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

## Clientes

```mermaid
stateDiagram-v2
    [*] --> LeadNuevo: cualquier usuario carga (con la pregunta del usado)
    LeadNuevo --> EnSeguimiento: primer seguimiento
    EnSeguimiento --> ProximoAVender
    LeadNuevo --> VentaInformada: el vendedor informa
    EnSeguimiento --> VentaInformada
    ProximoAVender --> VentaInformada
    VentaInformada --> Reservado: seña en Caja
    EnSeguimiento --> Reservado: seña en Caja
    Reservado --> Vendido
    Vendido --> Entregado
    LeadNuevo --> NoCompro: motivo obligatorio
    EnSeguimiento --> NoCompro
    ProximoAVender --> NoCompro
```

### 12. El contacto es de la empresa, no del vendedor
- El cliente lo carga **Recepción** (o entra por la web o el WhatsApp de la empresa), nunca el vendedor.
- **La pregunta del usado es obligatoria:** sí o no, y si es sí, con patente. Una vez declarado, el vendedor no lo puede quitar. Es la defensa contra el usado que se vende por afuera.
- **El vendedor no cambia el teléfono.** Si pudiera, pondría el suyo y la confirmación del pago le llegaría a él.

### 13. Asignación por turnos
Le toca al vendedor activo que hace más tiempo no recibe un cliente (`MAX(asignadoEn)` por vendedor). Queda en la base, así que no se reinicia si se cae el servidor. Los vendedores desactivados no reciben clientes.

**Clientes repetidos:** si el celular ya tiene una operación abierta, no se vuelve a asignar y el sistema avisa quién lo atiende. Así un vendedor no puede "recuperar" un cliente ajeno haciéndolo cargar de nuevo.

### 14. Nada se cierra sin control
- **"No compró"** exige un motivo, y si es "Otro", una explicación. Si el cliente tenía usado declarado, se genera una alerta para que la empresa lo llame.
- **"Vendido"** no lo cierra el vendedor: queda como *venta informada* hasta que Caja registra la seña, que pasa el cliente a **Reservado**.
- Cada contacto y cada cambio de estado queda como **evento** en la ficha. Los eventos no se editan ni se borran.

### 15. Fechas en hora argentina
Se guardan en UTC. "Hoy", "atrasado" y "próximos días" se calculan en `America/Argentina/Buenos_Aires`, así un seguimiento de las 22 h no aparece como del día siguiente.

## Stock

```mermaid
stateDiagram-v2
    state "0km" as K {
        [*] --> PendienteRecepcion: alta (manual o Excel)
        PendienteRecepcion --> Disponible: recibida sin observaciones
        PendienteRecepcion --> Bloqueada: recibida con daños
        Disponible --> Bloqueada: Gerencia
        Bloqueada --> Disponible: Gerencia
    }
    state "Usado" as U {
        [*] --> PendienteIngreso: sin 08 o sin fotos (o desde Excel)
        [*] --> EnStock: 08 de la concesionaria + fotos
        PendienteIngreso --> EnStock: ingreso completo
        EnStock --> Bloqueado: Gerencia
        Bloqueado --> EnStock: Gerencia
        EnStock --> Vendido
    }
```

### 16. Todo usado entra con fotos y con su titular a la vista
- Todo usado nace **Pendiente de ingreso** y pasa a **En stock** cuando tiene al menos una foto.
- **El titular siempre se sabe.** Si el 08 no está a nombre de la concesionaria (está a nombre de un tercero o todavía no hay 08), es **obligatorio cargar a nombre de quién está**. El usado entra igual, y en el caso de un tercero se genera una alerta informativa con el nombre del titular.
- **Parte de pago:** el usado se vincula al cliente que lo entregó. Si la patente no coincide con la declarada, se genera una alerta.

### 16 bis. Fotos
- **Validación por contenido:** se aceptan JPG, PNG y WEBP, y el tipo se detecta por los primeros bytes del archivo, no por la extensión. Hasta 8 MB por foto y 30 por usado.
- **Almacenamiento:** se guardan con un nombre al azar en `UPLOADS_DIR` (en producción, un volumen persistente o un bucket). En la base queda la referencia y quién la subió. **Las fotos no se borran.**
- **Links firmados:** cada usado trae `fotosUrl`, su galería. Cada foto se sirve con un **link firmado (HMAC) que vence en 60 minutos**, así se puede usar en `<img src>` sin mandar el token y un link copiado deja de funcionar solo.
- **Quién las ve:** todos los roles, porque el vendedor se las muestra al cliente. Las suben Usados o Gerencia.

### 17. Precios con historial y doble control
- **Historial completo:** cada precio queda en `cambios_precio`, desde el de alta. Ninguno se pisa.
- **0km:** el precio lo cambian solo Gerencia o el Dueño.
- **Usados:** el sector Usados puede subir el precio, pero **una baja queda pendiente** hasta que Gerencia la aprueba. Mientras tanto genera alerta, y no se pueden apilar dos bajas pendientes.
- **Doble firma visible:** en la ficha se ve quién pidió cada baja y quién la aprobó.

### 18. Importación desde Excel
El frontend lee el archivo y manda las filas. El servidor valida cada una con las mismas reglas del alta manual:
- VIN de 17 caracteres, sin I, O ni Q;
- patente válida;
- que no esté repetida en el archivo ni ya cargada;
- montos válidos.

**Vista previa y confirmación:** sin `confirmar`, solo devuelve el resultado fila por fila. Con `confirmar: true`, importa las filas válidas en una transacción (máximo 500). Los usados importados quedan **pendientes de ingreso** hasta que se les suben las fotos.

### 19. Costos visibles solo para quien corresponde
El vendedor, Recepción y Caja ven el stock y el precio, pero no el costo, los gastos ni el margen. Administración ve los costos de los 0km, Usados los de los usados, y Gerencia y el Dueño ven todo.

### 20. Alertas del stock
| Situación | Alerta |
|---|---|
| Toma más de 12% debajo del mercado | Toma muy por debajo del mercado |
| 08 a nombre de un tercero (entra igual, con el nombre del titular) | 08 a nombre de un tercero |
| Usado de parte de pago con otra patente que la declarada | Usado distinto al declarado |
| Usado vendido en 3 días o menos, más de 8% debajo del mercado | Usado vendido rápido y barato |
| Mismo comprador de usados en 6 meses | Comprador de usados que se repite |
| Gasto mayor al 8% de la toma | Gasto alto en usado |
| 0km recibido con daños o faltantes | Recepción de 0km con observaciones |
| Baja de precio pedida por Usados | Baja de precio pendiente |

## Caja

```mermaid
sequenceDiagram
    participant C as Caja
    participant API as API
    participant DB as PostgreSQL
    C->>API: POST /pagos (Seña, unidadTipo, unidadId)
    API->>DB: UPDATE unidad SET estado='Reservada', comprador=… WHERE id=… AND estado='Disponible'
    alt 0 filas
        API-->>C: 409 "la unidad no está disponible"
    else 1 fila
        API->>DB: pago + historial + cliente "Reservado" + WhatsApp en cola
        API-->>C: 201 + recibo
    end
```

### 21. La seña reserva la unidad (0km o usado)
- **Reserva atómica:** la seña indica qué unidad se reserva. La reserva es un `UPDATE … WHERE estado = libre`: si dos cajas señan la misma unidad a la vez, una sola gana (hay un test de concurrencia contra PostgreSQL).
- **Pagos atados a la unidad:** los saldos y la liquidación del crédito van siempre sobre la unidad reservada del cliente. No se puede pagar sin seña ni imputar un pago a otra unidad.
- **Una reserva sale de circulación:** un usado reservado ya no lo puede vender el sector Usados.
- **Liberar una reserva:** lo hacen solo Gerencia o el Dueño, con motivo. La unidad vuelve a la venta, el cliente vuelve a seguimiento y, si había pagos, se genera una alerta para definir la devolución.

### 22. Estado de cuenta
`precio − descuentos aprobados − usado entregado en parte de pago − pagos en Caja = saldo`. Se manda por WhatsApp desde el número de la empresa (plantilla `estado_cuenta`): si el cliente pagó algo que no figura, lo reclama antes de retirar la unidad.

### 23. Descuentos
El vendedor los pide para sus clientes, con motivo, y no se pueden apilar pedidos pendientes. Gerencia o el Dueño aprueban o rechazan, y solo los aprobados bajan el precio.

### 24. Facturación
- **Tipo de factura:** A para responsables inscriptos, con CUIT validado por dígito verificador. B para el resto, con DNI o CUIT obligatorio porque es la venta de un auto.
- **Montos:** total = precio − descuentos aprobados. El usado entregado es un medio de pago y no baja el precio. Neto e IVA según la categoría, con alícuotas configurables (autos y utilitarios).
- **Numeración:** correlativa por tipo y punto de venta. Un índice único evita números repetidos, se reintenta si dos cajas facturan a la vez y una unidad no se factura dos veces.
- **Facturador intercambiable:** hoy `simulado`. El de **ARCA** (WSAA + WSFEv1) se conecta cuando estén el certificado digital y el punto de venta electrónico; mientras tanto responde 503 con un mensaje claro y no deja nada a medias.
- **Usados:** la factura queda bloqueada hasta que el contador defina el régimen de IVA de bienes usados.

### 25. Financiación
Etapas: carpeta → enviada → aprobada → prenda firmada → liquidada. El vendedor pide la financiación y Administración, Caja o Gerencia la tramitan. Al liquidarse, el monto entra como **pago en Caja** sobre la unidad reservada, con su WhatsApp. La entidad no se marca como "pago de un tercero". Si el cliente no tiene una unidad reservada, la carpeta no se liquida.

## Control

### 26. Documentación y entrega
- **Checklist según la venta:**
  - 0km: boleto, factura (se marca sola al facturar), certificado de fabricación, formulario 01, patentamiento, seguro y patente asignada;
  - usado: boleto, informe de dominio, verificación policial, 08 firmado y seguro;
  - en los dos casos, la **prenda** si hay crédito prendario.
- **Desmarcar** un documento ya completo genera una alerta.
- **La entrega la autorizan Gerencia o el Dueño** y el sistema la rechaza con la lista de lo que falta si no están: la factura del 0km, toda la documentación, **saldo cero** y el **estado de cuenta enviado al cliente después del último pago**, así el cliente vio el total final antes de retirar la unidad.

### 27. Usado declarado que no entró
Es la alerta central del sistema. Si el cliente declaró un usado al llegar y la venta se factura (0km) o se entrega (usado) sin que ese usado haya entrado en parte de pago, se genera **una** alerta para pedir el informe de dominio y llamar al cliente.

### 28. Panel del dueño
- **Alertas abiertas** por tipo.
- **Indicadores por vendedor:**
  - ventas y conversión;
  - ventas con usado declarado y cuántos de esos usados no entraron;
  - "no compró" con usado;
  - pagos de terceros;
  - descuentos aprobados.
- Un vendedor con 3 o más banderas queda marcado para revisar.
- **Cerrar una alerta** exige contar qué se verificó, y queda en el historial.

### 29. Historial inalterable, en dos capas
1. **Aplicación:** hooks de Sequelize impiden `update` y `destroy`, individuales o masivos, sobre `auditoria` y `eventos`.
2. **Base de datos:** un trigger de PostgreSQL rechaza `UPDATE` y `DELETE` aunque alguien entre directo a la base. Se crea solo al sincronizar, y lo cubre un test.

### 30. Comisiones
- **Cálculo:** % sobre el **neto sin IVA** de cada factura, es decir, precio menos descuentos aprobados y sin IVA, con la alícuota que corresponda al auto o al utilitario.
- **Valores congelados:** el vendedor y el % quedan **fijos en la factura**. Reasignar el cliente o cambiar el % después no altera lo ya facturado.
- **Visibilidad:** el vendedor ve su total y la comisión de cada venta; el detalle del cálculo lo ven Gerencia y el Dueño.
- **Quién define el %:** solo el Dueño, y cada cambio queda registrado.

## Frontend y deploy

### 31. React + Vite, sin librería de componentes
La demo ya tenía el diseño validado con el cliente, así que se pasó a componentes de React con el mismo CSS. Sin librería de UI ni de estado global: cada pantalla pide sus datos con un hook (`useDatos`) y las acciones usan `useAccion` (estado de "enviando" y error). Menos dependencias, menos superficie que mantener.

### 32. Tokens en el navegador
- **Access token (15 min) solo en memoria:** no queda guardado en el navegador.
- **Refresh token en `localStorage`** para no pedir login en cada pestaña. Rota en cada uso y el backend detecta reutilización (decisión 13): si alguien lo copia y lo usa, se corta toda la familia de sesiones.
- **Una sola renovación a la vez:** si varios pedidos reciben 401 juntos, esperan la misma renovación. Mandar el mismo refresh dos veces se vería como un robo y cerraría la sesión. Lo cubre un test.
- La alternativa (cookie `httpOnly`) protege mejor contra XSS pero exige CSRF y complica un deploy en dominios separados. Como mitigación, la API sirve el frontend con la CSP de helmet (`script-src 'self'`) y React escapa todo el contenido.

### 33. Los permisos viven en el servidor
El menú por rol solo ordena la pantalla. Cada acción la vuelve a validar la API, así que un usuario que fuerce una URL o un botón recibe 403.

### 34. Excel en el navegador con `read-excel-file`
El archivo se lee en el navegador y a la API llegan filas en JSON (validadas fila por fila, decisión 18). Se descartó el paquete `xlsx` de npm porque la versión publicada ahí tiene vulnerabilidades conocidas sin parche.

### 35. Un solo servicio
La API sirve el build del frontend (`frontend/dist`): mismo dominio, sin CORS, y las fotos con links firmados funcionan sin configuración extra. `index.html` va sin caché y los archivos con hash se cachean un año, así cada deploy se ve al instante. Las rutas `/api`, `/webhooks` y `/salud` nunca devuelven el frontend. Imagen Docker en dos etapas y blueprint de Render con PostgreSQL y disco persistente para las fotos.

## Puesta en marcha

### 36. Migraciones con línea base
- **PostgreSQL usa migraciones** (Umzug, registradas en `SequelizeMeta`); SQLite y los tests siguen con `sync()`.
- **0001 es la línea base:** el SQL del esquema al cierre del Sprint 6 (`pg_dump --schema-only`), incluido el trigger del historial. No se edita.
- **Las siguientes son `.js` idempotentes** (`agregarColumna` revisa si ya existe), porque una base creada antes con `sync()` puede tener la columna.
- **Bases viejas:** si la base ya tiene tablas pero no tiene registro de migraciones, la línea base se marca como aplicada y corren solo las nuevas.
- **Un test lo controla:** migra una base vacía y la compara (columnas, índices y triggers) con la que arman los modelos. Si alguien cambia un modelo y se olvida la migración, el CI falla.
- El servidor migra al arrancar; también está `npm run migrar`.

### 37. Mail con Resend
API HTTP (sin SMTP). Clave de idempotencia por mail, así un reintento no lo duplica; reintenta ante 429 o 5xx y no ante errores de configuración (dominio sin verificar). Nunca lanza: si el mail falla, el usuario se crea igual y la pantalla avisa para reenviar la invitación. Sin proveedor configurado, el mail sale por consola.

### 38. Backup diario
Servicio aparte con cron (`backup/`): `pg_dump` por la red interna del hosting (la base no se expone), verificación de que la copia se puede leer y no está vacía, cifrado AES-256 (`openssl`, PBKDF2 con 600.000 iteraciones) y subida a Google Drive con OAuth y permiso `drive.file` (la app solo ve su propia carpeta). Retención: cada copia es la base completa con todo el historial; se guardan las diarias de 30 días y **la primera de cada mes para siempre** (configurable en años). Borra recién después de subir bien la de hoy. El script de subida usa solo la biblioteca estándar de Python y tiene test contra un Drive simulado.

### 39. Encuesta postventa por WhatsApp
- **Sin bienvenida:** se probó un WhatsApp al cargar el cliente y se quitó por decisión del negocio. El primer mensaje que recibe el cliente es la confirmación de su pago en Caja.
- **Encuesta:** se programa al entregar y sale a los días configurados (usa el mismo `proximoIntento` de la cola de salida). Pregunta cómo lo atendió el vendedor e invita a contar si pagó algo que no figuró en los recibos.
- **Respuesta:** el primer mensaje del cliente después de la encuesta queda en su ficha. Todo lo que no sea "Muy bien" (botón "Regular" o "Mal", o un comentario) genera la alerta **"Encuesta postventa con reclamo"** con el nombre del vendedor.
- Meta decide la categoría de cada plantilla al aprobarla; si la recategoriza como Marketing, cambia el costo por mensaje.

### 40. Reportes en Excel
Generados en el servidor con `exceljs`: ventas y comisiones, pagos, clientes y stock (con costos). Solo Gerencia y el Dueño, y **cada descarga queda en el historial** porque es información sensible que sale del sistema. Las fechas se escriben en hora de Argentina sin depender de la zona del servidor, y los totales van como fórmulas. `exceljs` arrastra avisos moderados de `npm audit` en dependencias de compresión que no se usan con datos externos; se revisa en cada actualización.

## Asistente de ventas con IA

### 41. Un asistente que atiende, califica y deriva
- **Entrada:** un número nuevo que escribe al WhatsApp de la empresa se crea como cliente (origen WhatsApp) y lo atiende el asistente. Los clientes que carga Recepción no los toca.
- **Calificación:** averigua qué busca, cómo paga, si entrega usado (modelo, año, km) y para cuándo, y guarda un **puntaje de 0 a 100** con el motivo. Del usado alcanza con modelo, año y km: no se piden patente ni fotos (el peritaje lo coordina el vendedor). Si el cliente manda fotos por su cuenta, el modelo lee los datos.
- **El usado declarado por WhatsApp alimenta el control antifraude** igual que si lo cargara Recepción (alerta "usado declarado que no entró").
- **Derivación:** con 70 o más (o si pide una persona) se asigna un vendedor por turno, que recibe un resumen; desde ahí la IA deja de responder. Si una persona escribe desde el CRM, también toma la conversación.
- **Sin el modelo exacto:** primero ofrece alternativas del mismo segmento que haya en stock (Hilux → Amarok, S10, Ranger). Si no hay ninguna, le dice que puede entrar algo similar y deja un vendedor responsable con la búsqueda anotada; el asistente sigue la charla. Esto vale solo para lo que vende la concesionaria (autos, SUV, camionetas, utilitarios): si pide otra cosa, aclara que no se trabaja.

### 42. Herramientas en vez de confianza en el prompt
El modelo (API de Mensajes de Claude, con tool use) solo puede actuar mediante herramientas que ejecuta el servidor: buscar stock (sin costos), mandar fotos de usados, simular financiación con las líneas que carga Gerencia, registrar la calificación, avisar búsqueda sin stock, derivar y cerrar. No hay herramienta para reservar, cobrar, dar descuentos ni ver otros clientes, así que un mensaje que intente manipularlo no puede hacer nada de eso.

### 43. Robustez y costos
- **Espera de unos segundos** antes de responder: si el cliente manda varios mensajes seguidos, sale una sola respuesta.
- **Límite de respuestas por hora y por cliente;** al superarlo, deriva y avisa.
- **Si la IA falla,** el cliente recibe "en breve te contacta un asesor", se deriva y queda una alerta. Un barrido cada 5 minutos recupera respuestas perdidas por un reinicio.
- **Caché del system prompt** y modelo elegible por Gerencia (Sonnet o Haiku) para controlar el costo.

### 44. Seguimientos con la regla de 24 horas de WhatsApp
- Dentro de las 24 h desde el último mensaje del cliente, texto libre; fuera, solo la plantilla aprobada `seguimiento_lead` (Marketing).
- Seguimientos a los 2, 5, 10, 17 y 25 días sin respuesta (configurable); a los 30 pasa a **"Dormido"**. No se borra: si vuelve a escribir, se reactiva.
- **La novedad del seguimiento sale de datos reales** (lo que hay en stock o lo que acaba de entrar), nunca la inventa la IA.
- **Cuando entra una unidad** que coincide con lo que buscaba alguien (incluidos los dormidos), se le adelanta el seguimiento con esa novedad, una sola vez por unidad.
- **Baja:** "no quiero comprar" cierra el contacto con el motivo; "no me escriban más" lo marca para no contactar y no recibe seguimientos.

## IA para el equipo

### 45. Respuestas con forma fija
Las funciones de IA para el equipo obligan al modelo a contestar con una herramienta `responder` que tiene un esquema JSON (`tool_choice`). El resultado siempre es un objeto válido, sin parsear texto libre. Todas comparten la misma regla: usar solo los datos que se le pasan y decir "no sé" antes que inventar.

### 46. Cada función tiene un camino sin IA
Sin clave, o con las funciones apagadas por Gerencia, el sistema funciona igual que antes: el resumen diario sale con los datos en limpio, la encuesta alerta todo lo que no es "Muy bien", y las pantallas esconden los botones de IA. Si la IA falla, se usa el mismo camino.

### 47. Qué hace cada una
- **Resumen diario (a las 8, por mail al Dueño y Gerencia):** pagos, ventas, clientes nuevos, actividad del asistente y alertas del día anterior, con lo que hay que mirar primero. Se guarda uno por día y no se manda dos veces.
- **Encuesta postventa:** separa "conforme" de "reclamo", y un reclamo común de un **posible pago fuera de Caja**, que genera una alerta propia.
- **Mensajes de clientes que atiende una persona:** cada mensaje queda en la agenda del vendedor con un resumen. Si el cliente habla de pagarle a alguien por fuera de Caja, alerta al Dueño.
- **Señales por vendedor:** compara a cada vendedor con el resto en los últimos 90 días (usados que no entran, tomas contra mercado, descuentos, pagos de terceros, tiempo de primer contacto). Habla de señales, no de culpables.
- **Ayuda para el vendedor:** resumen de la ficha, próximo paso y un mensaje de WhatsApp listo, con el stock que coincide. No se manda el teléfono del cliente.
- **Documentos con foto:** lee cédula, título, 08 o DNI y completa el alta del usado. La foto no se guarda: solo viaja a la IA.
- **Toma sugerida:** rango de toma y venta con el valor de la guía y las operaciones propias (toma, publicación, venta y días). Sin datos suficientes, no da números. La ve solo Gerencia, al cotizar un peritaje.
- **Preguntas en lenguaje común:** el modelo solo tiene consultas de lectura y agregadas (ventas, pagos, clientes, stock, descuentos, alertas, comisiones, vendedores). No puede modificar nada, y cada pregunta queda en el historial.

## Peritaje y toma

### 48. Quien perita no pone precio
El perito (sector Usados) carga cómo está el auto: km, VTV, grabado de autopartes, cubiertas, llaves, service, arreglos con costo estimado, observaciones y fotos. No ve ni carga valores. La toma la cotiza Gerencia: separar a quien revisa el auto de quien decide cuánto se paga evita que una misma persona arregle un precio bajo con el cliente o un comerciante.

### 49. Valor de guía menos un porcentaje
Gerencia carga el valor de la guía (ACARA por defecto; también CCA, InfoAuto u otra) y el sistema sugiere la toma restando el porcentaje vigente (15 % por defecto, lo cambia Gerencia y queda en el historial). Muestra también lo que darían los arreglos estimados y, con IA, el rango según las operaciones propias. La toma final la decide Gerencia; si se aparta de la sugerida, el historial dice para qué lado. El porcentaje vigente se guarda en cada cotización, así un cambio posterior no altera las anteriores. No se leen guías automáticamente: son publicaciones de terceros y se consultan a mano.

### 50. El alta sale del peritaje
Usados da de alta el usado eligiendo un peritaje cotizado: patente, modelo, año y km salen del peritaje; la toma y el valor de guía, de la cotización. Un peritaje se usa una sola vez (se marca "Tomado" dentro de la misma transacción). Sin peritaje, solo Gerencia o el Dueño cargan valores a mano o por Excel. Como el descuento sobre la guía lo decidió Gerencia, esa alta no dispara la alerta de "toma muy por debajo del mercado".

### 51. El vendedor ve la toma, el cliente la escucha en persona
El vendedor ve la toma final de los peritajes de sus clientes (no la guía ni la sugerida) y queda un evento en la ficha cuando Gerencia cotiza. El asistente de WhatsApp no da números por el usado: explica que hay que peritarlo e invita al cliente a la concesionaria.

## Leads automáticos y gestiones del vendedor

### 52. Los leads de formularios entran solos, con su consulta
El formulario de la web (`POST /webhooks/leads/web`, con la clave `LEADS_WEB_TOKEN` en `X-Leads-Token`) y los formularios de Instagram y Facebook (Meta Lead Ads, `/webhooks/leads/meta`, firma HMAC y lectura del lead con el token de la página) crean el cliente con origen Web, Instagram o Facebook y guardan la consulta: campaña, conjunto, anuncio, formulario, producto y mensaje. Si el celular ya tiene un proceso abierto, la consulta se suma a ese cliente y no se reasigna. Meta puede reenviar el aviso: cada lead se procesa una sola vez.

### 53. El presupuesto no inventa precios ni tomas
El precio sale del stock (si la unidad no está en stock, se carga a mano y queda marcado). La toma del usado no puede superar la que cotizó Gerencia en el peritaje, y el vendedor no puede poner bonificación: se presupuesta a precio de lista (ver 59). Los presupuestos no se editan: si cambia algo, se hace otro.

### 54. Prueba de manejo con registro verificado, y archivos con link firmado
La prueba agendada va al calendario del vendedor; para darla por realizada hay que marcar que se verificó el registro de conducir. Los archivos del cliente solo pueden ser PDF o imágenes (se revisan los primeros bytes, no la extensión) y se abren con links firmados que vencen solos, igual que las fotos.

### 55. Todo paso queda en el historial del cliente, con quién lo hizo
Cada acción sobre un cliente deja un evento con su autor, desde quien lo recibe (Recepción, el formulario de la web, Instagram/Facebook o el asistente de WhatsApp) hasta la entrega: seguimientos, presupuestos y sus envíos, pruebas de manejo, archivos, peritaje y sus fotos, cotización, señas y pagos, descuentos, financiación, factura, documentación, entrega y encuesta. Los mensajes de WhatsApp quedan completos en la conversación; en el historial queda cuando el cliente vuelve a escribir, cuando el vendedor le escribe desde el CRM y si un mensaje no se pudo entregar. Los eventos no se pueden modificar ni borrar.

### 56. El cliente que vuelve a consultar no se duplica
Al cargar el celular, Recepción ve si ya es cliente de un vendedor (se busca por celular, entre los clientes abiertos o reservados). No se crea otro: lo pasa como "volvió a consultar" al mismo vendedor o a otro que elija, y el cliente recibe el mismo tratamiento que un lead nuevo: vuelve a "Lead nuevo", sin próxima acción, y la demora de la atención se cuenta de nuevo (si está reservado o con la venta informada, el estado no se toca porque hay plata o una unidad de por medio). Si cambia de vendedor, queda en el historial con quién lo hizo y Gerencia recibe una alerta. Lo mismo pasa cuando vuelve a llegar por el formulario de la web o de Instagram/Facebook: vuelve a "Leads nuevos" de su vendedor.

### 57. Dato derivado: el vendedor anterior mira, no trabaja
Cuando un cliente pasa de un vendedor a otro (volvió a consultar y Recepción se lo dio a otro, o lo reasignó Gerencia), queda registrado de quién a quién. El vendedor que lo tenía lo ve como "Dato derivado": en su lista de clientes y en una tarjeta del tablero (últimos 30 días), y puede abrir "Ver cliente" con todo el historial, pero no puede cargar nada (seguimientos, presupuestos, envíos, archivos) ni abrir la ficha. Lo trabaja solo el vendedor actual.

### 58. Recepción arranca en el tablero con la suma de todos los vendedores
Recepción entra al mismo tablero que el vendedor, pero con la suma de todos: leads nuevos (demorados y recientes), oportunidades en seguimiento, atrasados, próximos a vender, vendidos y no vendidos, con el nombre del vendedor en cada cliente. Puede ver coincidencias y el perfil, pero no atender. El ranking de ventas lo ven solo vendedores, Gerencia y el Dueño: Recepción, Caja, Administración y Usados no. Gerencia y el Dueño también pueden ver "Todos los vendedores" en el tablero.

### 59. El vendedor no pide descuentos: el precio final lo ponen Gerencia o el Dueño
Cuando se cierra el negocio y la unidad está reservada, Gerencia o el Dueño ponen el precio final de la operación (puede ser menor o mayor que la lista). Queda como un ajuste aprobado que toman el estado de cuenta y la factura, con quién lo hizo en el historial del cliente y en la auditoría. Ya facturada, no se puede cambiar.

### 60. Reabrir un caso cerrado: se trabaja como un cliente nuevo
Un caso cerrado como "No compró" o "Dormido" se puede reabrir, como en Tecnom. Se carga la causa (obligatoria), el vendedor y la próxima acción (por defecto, mañana a las 11 hs). El cliente vuelve a "Lead nuevo", sin primer contacto, con la demora contada desde la reapertura, y sale de "No vendidos". Recepción, Gerencia y el Dueño eligen el vendedor; el vendedor solo reabre sus propios casos y le quedan a él (así no puede pasarse clientes ajenos). Si cambia de vendedor, el anterior lo sigue viendo como dato derivado y Gerencia recibe la alerta. Si ese celular ya tiene un caso abierto no se reabre: se trabaja el abierto (no se duplican datos). Todo queda en el historial y en la auditoría.

### 61. "Crear oportunidad": todos cargan, y lo que carga el vendedor le queda a él
Cualquier usuario puede cargar un cliente desde "Crear oportunidad", una pantalla con solo los campos (como "Nueva oportunidad" en Tecnom). Si lo carga el vendedor, le queda a él; si lo cargan otros, se asigna por turno (Gerencia y el Dueño pueden elegir el vendedor). En el historial queda el rol y el nombre de quien lo cargó. Si el celular ya es cliente de otro vendedor, el vendedor no puede cargarlo ni ver sus datos: tiene que pasarlo Recepción como "volvió a consultar". Desde la misma pantalla se elige si presupuestar (0km, usado o plan de ahorro): al guardar se abre el presupuesto en la ficha.

### 62. Presupuesto por link, con aviso al vendedor cuando el cliente lo abre
Como en Tecnom, al cliente no se le manda el texto del presupuesto sino un link propio (/p/:token, imposible de adivinar). La página muestra arriba una sola foto, la del frente de la primera unidad (los 0km tienen fotos que sube cualquier rol; los usados, las de Usados), o el logo si no hay; los datos de la concesionaria (nombre, logo, dirección, teléfono, web y condiciones generales, que cargan el Dueño o Gerencia en "Concesionaria"), el vendedor con botón para escribirle por WhatsApp, las unidades (sin precio de lista, "a pagar" ni tipo de operación: los números van en las condiciones comerciales), el anticipo y las condiciones comerciales, y se puede imprimir o guardar en PDF. Cada vez que el cliente lo abre queda en el historial y el vendedor recibe un aviso en la campanita del CRM y por mail. No cuentan la vista previa que arma WhatsApp (no corre JavaScript), las recargas dentro de los 10 minutos ni las aperturas desde una compu con sesión del CRM. La página se arma en el servidor con su propia política de seguridad (solo scripts con nonce) y todo el contenido escapado.
El presupuesto vale 48 hs: la vigencia la pone el sistema, no el vendedor.

### 63. Avisos al vendedor (campanita)
El vendedor recibe un aviso en la campanita cuando le asignan un dato (alta por otro usuario, lead de la web o de Meta, derivación del asistente, volvió a consultar, caso reabierto), cuando se perita el usado de su cliente, cuando Gerencia cotiza la toma o marca que no se toma, y cuando el cliente abre el presupuesto (este último también por mail). Lo que el vendedor hace él mismo no le genera aviso. Los avisos se guardan en la base (tabla notificaciones), se crean dentro de la misma operación y se marcan como leídos al abrir la campanita.

### 64. Titulares: datos permanentes del comprador, sin duplicados y con historial
Los datos que pide el registro (domicilio, CUIT/CUIL, nacimiento, IVA, estado civil, profesión, datos laborales, cónyuge y consentimiento de contacto) viven en "titulares", separados de cada venta, para reusarlos si el cliente vuelve a comprar. DNI y CUIT/CUIL son únicos. Una venta tiene un comprador y, si hay, condóminos con su porcentaje (suman 100). Cada cambio queda en cambios_titular (dato anterior y nuevo, quién y cuándo), protegido igual que el historial. Para que nadie se lleve la base no hay listado ni exportación: la búsqueda pide documento o 3 letras, trae hasta 8 resultados y queda en la auditoría; el vendedor solo abre a un titular que encontró o cargó (permiso firmado por unas horas) o que está en una venta suya.

### 65. Preventa: la hoja de la operación, firmada por el gerente
La hoja de preventa es una tabla propia (`preventas`, una por cliente) y se carga en la misma transacción que "Vendido": si algo no valida, no se informa la venta. Va numerada en forma consecutiva (`numero`, PV-000001…): el número se toma al guardar, con un candado en PostgreSQL, así no se saltea ni se repite aunque una carga falle (el id de la tabla sí podría saltearse). Dice de qué sucursal se vendió (lista en `concesionaria.sucursales`). La unidad se elige del stock (0km o usados no vendidos) y entonces el modelo, el color, el VIN o la patente y el precio de lista salen del stock y no se pueden cambiar a mano; si la unidad no está, se carga a mano con su precio de lista. El descuento es lista menos venta (no puede ser negativo). Lo que paga el cliente (contado, usado, financiación) tiene que dar exactamente el precio de venta más los gastos. La observación de gastos queda en el historial cada vez que cambia, con quién la escribió. Además, en la ficha cualquiera que ve al cliente puede agregar observaciones a la preventa (`notas`): se agregan con nombre, rol y hora, no se editan ni se borran, van al historial y no borran la firma, porque no cambian la operación. Los titulares no se repiten en la hoja: se toman de la venta (decisión 64). La firma solo el gerente, en el sistema (también puede el dueño; el historial dice quién firmó). La corrigen el vendedor del cliente (hasta que se factura), Administración y Gerencia; corregirla borra la firma y queda en el historial. La hoja impresa sale de los mismos datos, con los datos de la concesionaria cargados en el sistema (no hay marca fija en el código).

### 66. El gerente y el dueño también tienen clientes propios
Además de controlar, el gerente y el dueño atienden clientes. Pueden ser "vendedor" de un cliente (`vendedorId` apunta a un usuario vendedor, gerente o dueño), tienen "Mi tablero" (`/api/tablero?vendedorId=yo`) y su propio calendario. Se les puede asignar a mano (al crear, al reasignar, al reabrir o cuando vuelve a consultar), pero la asignación automática por turno (Recepción sin elegir, leads de la web y de Meta, asistente) sigue siendo solo entre vendedores, para no cargarles datos que no pidieron. El ranking de ventas es solo de vendedores.

### 67. Cuando un usuario deja de trabajar, sus clientes van a Recepción
Al desactivar un usuario, sus clientes abiertos (de "Lead nuevo" a "Reservado") no se reparten solos: quedan en "Para reasignar" (`GET /api/clientes/para-reasignar`: clientes vigentes cuyo vendedor está inactivo), con aviso a Recepción y una alerta. Recepción o Gerencia los pasan a un vendedor activo (`POST /api/clientes/reasignar`) y conservan el estado y la próxima acción: el trabajador nuevo los encuentra en el mismo lugar de su tablero. Para un lead nuevo, la demora empieza a contar de nuevo. Cada paso queda en el historial y como derivación ("Dejó de trabajar"). Mientras tanto no figuran en el tablero de todos, para no confundirlos con trabajo de alguien activo. Lo ya cerrado no se toca.

### 68. El celular se carga con un solo formato
Lo que se carga a mano (alta de cliente, edición del teléfono, titulares y celular del vendedor) tiene que venir como 10 números: característica sin 0 + número sin 15, sin espacios, guiones, puntos ni +. Antes se aceptaba cualquier forma y se normalizaba; ahora se rechaza con un mensaje que dice qué corregir (`errorCelular`, igual en el servidor y en la pantalla), porque un celular mal cargado termina en un WhatsApp que no llega o en un cliente duplicado que no se detecta. Los leads que llegan solos (web, Meta) no se pueden rechazar: se siguen normalizando como antes. La búsqueda por celular sigue aceptando cualquier forma.

### 69. Gerente y Dueño pueden todo; los Dueños los maneja solo el administrador
El Gerente y el Dueño tienen permiso para todas las acciones (el control de rol los deja pasar siempre); la separación de tareas sigue para el resto de los roles y todo queda en el historial, que es lo que permite controlar después quién hizo qué. Usuarios: Dueño y Gerente crean y modifican todos los roles menos Dueño; Recepción solo vendedores. Los usuarios con rol Dueño solo los crea, cambia o desactiva el administrador del sistema, que se define por configuración (`ADMINISTRADORES`, mails separados por coma) y no desde la pantalla, para que nadie pueda darse ese poder a sí mismo. El primer Dueño se sigue creando con `npm run crear-duenio`.

### 70. Encuesta de venta con link propio (WhatsApp y mail)
La encuesta deja de ser una respuesta suelta a un mensaje de WhatsApp: al entregar se crea una `EncuestaVenta` con un token aleatorio de 24 bytes y la plantilla `encuesta_venta` manda el link `/e/:token` a los días configurados (`WA_ENCUESTA_DIAS`, 3 por defecto). El mismo link sale por mail desde la cola, si el cliente tiene mail. La página se arma en el servidor, sin JavaScript (un formulario común, con CSP propia) y no pide datos: el token ya identifica al cliente, su vendedor y su unidad. Se responde una sola vez (la actualización solo gana si la encuesta sigue sin responder) y vence a los 30 días; se guardan la hora, la IP y el dispositivo. Las respuestas van a la ficha (Gerencia y Administración) y al historial. Alerta a Gerencia con experiencia de 0 a 6, atención de 1 a 3, algún "No" o un comentario; "no todo lo que pagué figura en los recibos" genera además la alerta de posible pago fuera de Caja. Las respuestas a la encuesta vieja que ya se haya mandado se siguen tomando como antes.

### 71. El nombre de la empresa sale de la pantalla Concesionaria
Para ofrecer el sistema a distintas concesionarias sin tocar el servidor, el nombre que firma los WhatsApp, los mails y el asistente sale de la pantalla Concesionaria, igual que el nombre y el logo del presupuesto y de la encuesta. `src/empresa.js` lo guarda en memoria, porque las plantillas se arman sin consultar la base: se carga al arrancar y lo actualizan los hooks del modelo cada vez que se guarda o se borra. `EMPRESA_NOMBRE` queda como respaldo mientras la pantalla está vacía.

### 72. Buscador del tablero: filtra el mismo tablero
`GET /api/tablero?q=` devuelve el mismo tablero con solo los clientes que coinciden (como Tecnom): la pantalla no cambia, solo bajan los números de cada recuadro y de cada lista (atrasados, para hoy, por mes), y cada cliente sigue en su sección para trabajarlo desde ahí. No se abre ni se oculta nada solo. Con búsqueda, Vendidos y No vendidos miran toda la historia y no solo los últimos meses. El alcance es el del rol: el vendedor, sus clientes; Recepción, todos (incluidos los de quien dejó de trabajar); Gerencia y el Dueño, lo que tengan elegido en "Ver". Busca por nombre, patente o modelo del usado (cada palabra, sin acentos en PostgreSQL) o por celular contra `telefonoNormalizado`. La pantalla espera 300 ms después de la última tecla antes de consultar.

### 73. Necesidades del cliente: texto libre en el cliente
Como en Tecnom, las necesidades son un solo texto libre (`clientes.necesidades`, migración 0020) y no campos sueltos: el vendedor anota lo que le sirve para cerrar la venta, y la forma de pago y el usado ya se cargan en sus lugares (preventa, peritaje). Se edita con `PUT /api/clientes/:id/necesidades` o junto con el seguimiento; si no cambia no se registra nada, y cada cambio deja un evento en el historial con su autor. Mismos permisos que el seguimiento: el vendedor del cliente, Gerencia y el Dueño.
