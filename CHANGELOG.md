# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y [Semantic Versioning](https://semver.org/lang/es/).

## [Sin publicar]

### Arreglado
- `npm run datos-demo` volvía a fallar al informar la venta de prueba sin titular: ahora carga el titular.
- Presupuesto: en "Datos de la unidad actual del cliente", el modelo y el dominio ya no vienen cargados con el usado declarado; los completa el vendedor.
- "Crear oportunidad": al elegir presupuestar 0km, usado o plan de ahorro, los campos del presupuesto aparecen ahí mismo y se guardan junto con el cliente (antes se abrían recién después de guardar). El usado que declara el cliente pasa solo a "Datos de la unidad actual". En la demo, "Válido hasta" toma la fecha real (hoy + 7 días).
- Próxima acción: por defecto queda "Realizar seguimiento" para el día siguiente a las 11 hs (hora argentina), tanto en el seguimiento como en la prueba de manejo. En la demo, las fechas rápidas ("Mañana a la mañana", "En 3 días", etc.) se calculan desde el día de hoy real.
- Tests: en PostgreSQL la base se vacía con TRUNCATE entre tests en lugar de recrear todas las tablas. Antes, en GitHub, a veces se pasaba de 5 segundos y fallaban tests sin motivo; ahora la suite tarda unos 30 s en lugar de 90.

### Agregado
- Necesidades del cliente, como en Tecnom: un campo de texto libre donde el vendedor escribe lo que busca el cliente (modelo, uso, cómo paga, plazos). Se escribe al registrar el seguimiento ("Ingresar necesidades del cliente") o en "Ver cliente" y en la ficha, y se guarda con ✓ o se cancela con ✕. Cada cambio queda en el historial. Lo escriben el vendedor del cliente, Gerencia o el Dueño. En el demo reemplaza a los campos de forma de pago y usado que abría ese link.
- Recuadros del tablero en blanco cuando están en 0; desde 1 toman su color.
- El tablero de ventas con el estilo de Tecnom (como en el demo): recuadros grandes de color con ícono (Leads nuevos en ámbar, Oportunidades en seguimiento en celeste, Próximos a ser vendidos en azul acero, Vendidos en verde, No vendidos en rojo), y al tocarlos se abre debajo su sección con las filas Atrasados / Para hoy / Próximos días y su cantidad. Crear oportunidad, Calendario, Ver stock y el Ranking pasan a la columna de la derecha. Igual para todos los que tienen tablero (vendedor, Recepción, Gerente y Dueño).
- Buscador en el tablero, como en Tecnom: por nombre, celular o patente/modelo del usado (sin acentos y en cualquier orden). El tablero queda igual y, a medida que escribís, cada número (y cada lista de adentro: atrasados, para hoy, por mes) cuenta solo lo que coincide. Desde ahí se lo sigue trabajando como siempre. El vendedor busca en todos sus clientes, también los históricos; Recepción, en los de todos los vendedores (también los de quien dejó de trabajar); Gerencia y el Dueño, en lo que tengan elegido (todos por defecto).
- Un solo lugar para el nombre de la empresa: los WhatsApp, los mails y el asistente usan el nombre cargado en la pantalla Concesionaria (igual que el presupuesto y la encuesta). Al guardarlo, se aplica enseguida, sin reiniciar. `EMPRESA_NOMBRE` queda solo de respaldo mientras esa pantalla está vacía.
- Encuesta de venta con link propio, en reemplazo de la encuesta por botones de WhatsApp: a los 3 días de la entrega le llega al cliente por WhatsApp y por mail (si tiene) un link a una página con 4 preguntas y un comentario: experiencia de compra (0 a 10), atención del vendedor (1 a 5), si la entrega fue como le prometieron y si todo lo que pagó figura en los recibos. Se responde una sola vez, vence a los 30 días, no pide datos (el link ya sabe quién es) y queda en la ficha del cliente (la ven Gerencia y Administración). Alerta a Gerencia si la experiencia es de 0 a 6, la atención de 1 a 3, hay algún "No" o un comentario; si dice que pagó algo que no figura en los recibos, la alerta es de posible pago fuera de Caja.
- Stock: el filtro de estado tiene una sola opción por estado, igual para 0km y usados: Disponible (0km disponible o usado en stock), Reservado, Vendido (incluye entregados) y Bloqueado. Antes aparecían repetidos ("Vendida" y "Vendido", "Disponible" y "En stock").
- Pedir financiación: el cliente se busca con la lupa (nombre, celular o patente) en lugar de elegirlo de una lista; nuevo tipo "Crédito personal"; la entidad se elige de una lista (las habituales y las de las líneas del asistente) o "Otro", que pide escribir cuál en observaciones; nuevo campo "Gastos del crédito" en pesos, junto al monto. Caja, Administración y Gerencia pueden iniciar la carpeta desde Caja; el vendedor, desde la ficha del cliente.
- Encabezado más corto: quien tiene Tablero (vendedor, recepción, gerente y dueño) ya no ve "Calendario" en el menú de arriba; entra desde el botón del Tablero, a la derecha. En el demo tampoco aparece "Ingreso de clientes": se entra con "Crear oportunidad".
- Permisos: el Gerente y el Dueño pueden hacer todo (cobrar, facturar, dar de alta 0km y usados, tasar, vender usados, pedir financiación, definir el % de comisión…); todo queda en el historial igual. Usuarios: el Dueño y el Gerente crean todos los roles menos Dueño; Recepción puede crear (y desactivar) vendedores. A los usuarios con rol Dueño los crea, cambia o desactiva solo el administrador del sistema (su mail va en `ADMINISTRADORES`).
- "Vendido": el titular se busca con la lupa por DNI, CUIT/CUIL, celular (con o sin 0, 15 o característica) o nombre y apellido en cualquier orden y sin importar acentos ("juan perez" encuentra a "Pérez, Juan Carlos"). La Base de clientes busca igual. Si ya está en la base, "Usar estos datos" lo toma tal cual, sin volver a cargarlo (se ve el resumen y se puede revisar o actualizar). Si no está, el botón "+" lo carga ahí mismo y queda en la Base de clientes.
- Hoja de preventa (como la de papel), numerada en forma consecutiva (PV-000001, PV-000002…): al marcar "Vendido", debajo de los titulares se completa la sucursal donde se vendió (las sucursales se cargan en "Concesionaria"), la unidad elegida del stock de 0km o usados (si no está, se carga a mano), el precio de lista (sale solo del stock), el descuento y el precio de venta, los gastos (flete, formularios, patentamiento, cédulas azules, crédito, sellado, prenda, envío, grabado de autopartes GP02, sellado de prenda, impuesto provincial, proporcional de patente y otros) con su total y una observación que queda en el historial con el nombre de quien la escribió, las observaciones de la preventa (quedan en el historial con el nombre de quien las escribe; después, desde la ficha, cualquiera que ve al cliente puede agregar más sin borrar la firma), la forma de pago (contado inmediato, al retirar, usado, financiación, tarjetas de crédito, cheques y otros, con una observación que queda en el historial con el nombre de quien la escribió), que tiene que dar exactamente el precio de venta más los gastos, el usado que entrega (con copia del título), vendedor 1 y 2 con su comisión, quién patenta, hoja de ruta y la financiación. En la ficha del cliente queda la sección "Preventa": la firma solo el gerente en el sistema (también puede firmar el dueño; en el historial queda quién firmó), se imprime en una hoja A4 con los datos de la concesionaria, los titulares y el recuadro de firma, y se puede corregir: si se corrige después de firmada, la firma se borra y hay que volver a firmar.
- El gerente y el dueño también atienden sus propios clientes, con "Mi tablero" (en Tablero, "Ver: Mis clientes") y "Mis clientes" en el Calendario. Al crear una oportunidad se la pueden quedar ("Yo, me lo quedo"; desde Mi tablero viene elegido), y Recepción o Gerencia también les pueden dar o pasar un cliente. La asignación automática por turno sigue siendo solo entre vendedores. Cada uno puede cargar su propio celular en Usuarios (sale en sus presupuestos).
- Cuando un usuario deja de trabajar (se lo desactiva), sus clientes abiertos quedan en Recepción, en "Para reasignar" (en el Tablero; también lo ve Gerencia). Recepción elige a quién pasárselos y siguen en el mismo lugar con el trabajador nuevo: un lead nuevo va a sus leads nuevos (la demora cuenta desde que lo recibe) y uno en seguimiento va a sus seguimientos con la misma próxima acción. Queda en el historial quién lo tenía y quién se lo pasó, al nuevo le llega el aviso y a Recepción le avisa la campanita (también si uno de esos clientes vuelve a consultar).
- Celular cargado a mano (alta de cliente, titulares y celular del vendedor): tiene que ser de 10 números, con la característica sin el 0 y el número sin el 15, sin espacios, guiones ni puntos (ej.: 2915145142). Mientras se escribe, el sistema dice qué está mal ("va sin el 0", "va sin el 15", "solo con números"…) y no deja guardar. Los leads que llegan solos de la web o de Meta se siguen aceptando y se normalizan.
- Titulares (datos para patentar o transferir, como la hoja de preventa): al marcar "Vendido" se busca al titular por DNI, CUIT/CUIL o apellido; si existe se elige y se actualiza lo que cambió (no se duplica), y si no, se carga con domicilio, contacto, consentimiento de contacto (mail y teléfono por separado), CUIT/CUIL, nacimiento, IVA, estado civil, profesión, datos laborales y cónyuge. Para empresas: razón social, CUIT y el representante o apoderado que firma (nombre, DNI, CUIT/CUIL y cargo). Se pueden sumar condóminos con su porcentaje (100 %, 50/50, 70/30…; tienen que sumar 100 %). Cada cambio queda registrado con el dato anterior y el nuevo, y no se puede borrar. No hay listado ni exportación: la búsqueda trae pocos resultados y queda registrada. Administración los ve en la ficha del cliente.
- Base de clientes: todos los titulares en orden alfabético, con buscador (apellido, nombre, DNI, CUIT/CUIL o localidad), de a 50 por página y sin descarga. Cada ficha muestra los datos, las compras y los cambios. Dueño, Gerencia, Administración, Caja y Recepción ven todo; el vendedor ve nombre y localidad (para saber si existe) y los datos completos de sus clientes.
- Avisos al vendedor en la campanita, como en Tecnom: cuando le asignan un dato (lo carga Recepción u otro usuario, entra un lead de la web o de Meta, lo deriva el asistente, vuelve a consultar o le reabren un caso), cuando Usados perita el usado de su cliente, cuando Gerencia cotiza la toma o marca que no se toma, y cuando el cliente abre el presupuesto.
- "No compró": link azul "Indicar Prueba de Manejo" (como en Tecnom) para registrar la prueba antes de cerrar el dato. No es obligatorio y no aparece si ya hay una prueba realizada.
- Presupuesto por link, como en Tecnom, con un diseño moderno: al cliente le llega un link (por WhatsApp o mail) con el presupuesto y los datos de la concesionaria (logo, dirección, teléfono, web, condiciones generales), el vendedor con botón para escribirle, las unidades (sin precio de lista, sin "a pagar" ni tipo de operación: los números van en las condiciones comerciales) y las condiciones comerciales; arriba va una foto del frente de la unidad o, si no hay foto, el logo de la concesionaria; se puede imprimir o guardar en PDF y se ve bien en el celular. Cada vez que el cliente lo abre queda en el historial y al vendedor le llega el aviso en la campanita y por mail. Nueva sección "Concesionaria" (Dueño y Gerencia) para cargar esos datos, y celular del vendedor en Usuarios.
- Fotos de los 0km: cualquier usuario las sube desde la ficha de la unidad; la primera (la del frente) sale en el presupuesto.
- El presupuesto vale 48 hs: lo pone el sistema y el vendedor no lo puede cambiar (antes 7 días).
- "Crear oportunidad" (como "Nueva oportunidad" en Tecnom): una pantalla con solo los campos para cargar al cliente, sin la lista de clientes, y la opción de presupuestar 0km, usado o plan de ahorro (al guardar se abre el presupuesto). Está en el tablero y en Clientes. Todos los usuarios pueden cargar; si lo carga el vendedor, le queda a él. En el historial queda el rol y el nombre de quien lo cargó.
- Reabrir caso, como en Tecnom: un cliente que estaba "No compró" o "Dormido" se reabre con la causa, el vendedor y la próxima acción. Vuelve a Leads nuevos y se trabaja como un cliente que entró nuevo. El vendedor reabre solo sus casos; Recepción, Gerencia y el Dueño eligen a quién dárselo (si cambia, el anterior lo ve como dato derivado y Gerencia recibe el aviso). Queda todo en el historial.
- Prueba de manejo como en Tecnom: se elige "Otro", "Prueba ofrecida, unidad no disponible", "Prueba ofrecida, no aceptada", una de las unidades ofrecidas en los presupuestos o el stock disponible (0km o usado). Cada unidad presupuestada tiene su botón de prueba. Todo queda en el historial de "Ver cliente".
- Presupuestos sin bonificación: el vendedor presupuesta a precio de lista; el precio final lo ponen Gerencia o el Dueño al cerrar el negocio.
- Precio final de la operación: el vendedor ya no pide descuentos. Con la unidad reservada, Gerencia o el Dueño ponen el precio final desde el estado de cuenta; lo toman el estado de cuenta y la factura, y queda en el historial.
- "Vendidos" en el tablero se despliega por mes igual que "No vendidos" (con la unidad y el estado de cada venta y cálculo entre fechas). "Próximos a ser vendidos" se despliega como "Oportunidades en seguimiento": atrasados, para hoy y para los próximos días, y ya no se mezcla con los seguimientos.
- "No vendidos" en el tablero, como en Tecnom: al tocarlo se despliega por mes; cada cliente muestra sus datos, el motivo, el último evento y el historial completo. Con "Cálculo entre fechas". Para Recepción y Gerencia, la suma de todos los vendedores.
- Recepción arranca en el tablero con la suma de todos los vendedores (leads nuevos, en seguimiento, atrasados, próximos a vender, vendidos, no vendidos), sin el ranking. Gerencia y el Dueño también pueden elegir "Todos los vendedores".
- Dato derivado: si un cliente pasa a otro vendedor, el que lo tenía lo sigue viendo marcado como "Dato derivado" (en su lista y en el tablero) con todo el historial, pero sin poder cargar nada.
- Cliente que vuelve a consultar: no se duplica. Recepción ve a qué vendedor pertenece apenas carga el celular, se lo da al mismo o a otro, y vuelve a ser un lead nuevo, con el mismo tratamiento (Ver coincidencia, Atender, demora de la atención) y la marca "Volvió a consultar". Si cambia de vendedor, Gerencia recibe el aviso.
- Historial completo: cada paso del cliente queda registrado con quién lo hizo, desde quien lo recibió (Recepción, web, Instagram, Facebook o WhatsApp). Ahora también quedan: la documentación, las fotos del peritaje, cuando su usado entra al stock, los WhatsApp que le escribe el vendedor desde el CRM, cuando el cliente vuelve a escribir, los mensajes que no se pudieron entregar y la calificación del asistente.
- Leads automáticos: el formulario de la web y los formularios de Instagram y Facebook (Meta Lead Ads) crean el cliente solo, con la consulta (campaña, conjunto, anuncio, producto y mensaje) a la vista en la ficha y en "Ver cliente". Nuevos orígenes Instagram y Facebook. Si el cliente ya tiene un proceso abierto, la consulta se suma a ese cliente.
- Presupuestos como en Tecnom: tipo de unidad (0km, usado o plan de ahorro), tipo de operación, una o varias unidades para comparar (del stock con su precio, o que no están en stock), bonificación por unidad (con aviso a Gerencia), condiciones comerciales, anticipo, validez y la unidad actual del cliente (marca, modelo, año, km, dominio, permuta o no y valor de toma, hasta el que cotizó Gerencia). Se envían por WhatsApp, mail o se imprimen. Un cliente abierto puede tener todos los presupuestos que haga falta.
- Pruebas de manejo: se agendan, aparecen en el calendario y al cerrarlas exige el registro de conducir verificado.
- Archivos adjuntos por cliente (PDF e imágenes), con links firmados.
- "Ver cliente" suma la consulta web, los presupuestos, las pruebas y los archivos de cada proceso, y sus totales.
- Calendario con las próximas acciones que agendó cada vendedor: vista de mes, semana y día; en rojo las atrasadas y en celeste las pendientes. El vendedor ve solo sus clientes; Gerencia y el Dueño ven todos o filtran por vendedor.
- "Atender" un lead nuevo: en el tablero se despliega con sus datos y el botón Atender abre la atención. Ahí el vendedor marca si le interesa un 0km, un usado o sin definir, y elige la unidad del stock vigente (o "Otro" y la escribe); queda en el historial. Al guardar, pregunta si ir al tablero o ver el perfil del cliente.
- "Ver coincidencia" en cada lead nuevo: antes de atenderlo, el vendedor ve si el cliente ya tuvo gestiones (mismo celular, aunque las haya llevado otro vendedor) o "No se han encontrado gestiones", y desde ahí entra a Atender. Los leads con gestiones anteriores se marcan con ⚠.
- Ficha rápida desde el calendario y procesos anteriores en la ficha del cliente: si el cliente ya había consultado y otro vendedor lo cerró, quien lo atiende ahora ve todo ese historial.

### Cambiado
- Demo: el tablero del vendedor ya no repite el stock (está en su pestaña) y suma el Calendario.
- "Vendido" (antes "Informar venta"): tipo de venta 0km o usado, la unidad del stock vigente (viene la que le interesaba y se puede cambiar, u "Otro"), fecha de venta (la del momento, editable, nunca futura) y observaciones. Queda en el historial; sigue pendiente hasta la seña en Caja. También en la demo.
- "Ver cliente" (solo lectura), como el perfil de Tecnom: datos del cliente, resumen (procesos comerciales y vehículos comprados) y cada proceso —el actual y los anteriores del mismo celular— con próxima acción o fecha de cierre, fecha de alta, vendedor, origen, búsqueda, usado, demora de la primera atención e historial de eventos. Está en el tablero, el calendario y la ficha. También en la demo.
- Cada seguimiento registra la planificación o replanificación de la próxima acción ("del … al …") en el historial.
- Reservas y pagos por cliente: la lista muestra solo el nombre de cada cliente y se despliega con cada pago (fecha, recibo, concepto, monto, medio, quién pagó y observaciones). El vendedor ve solo sus clientes; Dueño, Gerencia, Caja y Administración ven todos. Caja puede cargar observaciones en cada pago (migración 0007). También en la demo, donde el vendedor ya no ve la facturación de otros clientes.
- "No compró": además del motivo, un campo de observaciones (opcional) que queda en el historial. También en la demo.
- Leads nuevos: solo "Demorados en la atención" (más de una hora asignado sin atender) y "Derivados recientemente"; se quitó el grupo "Recepción".

## [1.1.0] - 2026-12-05

IA en ventas y en el equipo, y peritaje de usados con la toma cotizada por Gerencia.

### Agregado
- Peritaje de usados: el perito carga km, VTV, grabado de autopartes, cubiertas, llaves, service, arreglos con costo estimado, observaciones y fotos, sin precios.
- Cotización de la toma por Gerencia: carga el valor de la guía (ACARA u otra) y el sistema sugiere la toma con un descuento que define Gerencia (15 % por defecto). El vendedor ve la toma final en la ficha del cliente.
- IA para el equipo: resumen diario por mail, análisis de la encuesta postventa, lectura de mensajes de clientes, señales por vendedor, ayuda para el vendedor, lectura de documentos con foto, toma sugerida y preguntas en lenguaje común. Todo con un camino sin IA.
- Asistente de ventas por WhatsApp con IA (Claude): atiende 24 h, califica con puntaje, asesora con stock real, fotos y financiación, ofrece alternativas del mismo segmento, deriva a un vendedor y hace seguimiento hasta la venta o el pase a "Dormido".
- Líneas de financiación que carga Gerencia, con simulador.
- Pantalla Asistente IA y conversación de WhatsApp en la ficha del cliente, con respuesta desde el CRM.
- Estado de cliente "Dormido" y plantilla `seguimiento_lead`.

### Quitado
- WhatsApp de bienvenida al cliente nuevo: el cliente recibe WhatsApp recién cuando paga en Caja.

### Cambiado
- El alta de un usado por el sector Usados sale de un peritaje cotizado: el valor de toma lo pone Gerencia. Cargar valores a mano o importar usados por Excel queda para Gerencia y el Dueño.
- La toma sugerida con IA la ve solo Gerencia, junto a la cotización.
- El asistente de WhatsApp no da ningún número por el usado: explica que hay que peritarlo e invita al cliente a la concesionaria.
- Backup: además de las copias diarias de 30 días, la primera copia de cada mes se guarda para siempre (configurable con `BACKUP_MENSUALES_ANIOS`).

## [1.0.0] - 2026-12-05

Primera versión completa: API, aplicación web en React, deploy con Docker y puesta en marcha.

### Agregado
- Migraciones de PostgreSQL (Umzug) con línea base; el servidor migra al arrancar y `npm run migrar` las corre a mano.
- Mail real con Resend, con reintentos e idempotencia; la pantalla de Usuarios avisa si la invitación no salió.
- Backup diario cifrado a Google Drive (`backup/`), incluido en el blueprint de Render.
- WhatsApp de bienvenida al cliente nuevo y encuesta postventa días después de la entrega; las respuestas que no son "Muy bien" generan una alerta.
- Reportes en Excel (ventas y comisiones, pagos, clientes y stock) para Gerencia y el Dueño, registrados en el historial.
- Aplicación web en React + Vite conectada a la API, con menú y permisos por rol: tablero, clientes, ficha de la venta, stock, caja, panel, historial, comisiones y usuarios.
- Sesión con access token en memoria y renovación automática (una sola renovación aunque haya pedidos simultáneos).
- Importación de Excel en el navegador con vista previa; plantillas descargables (la de usados incluye "Nombre del titular").
- La API sirve el build del frontend: un solo servicio, mismo dominio, con caché larga para los archivos con hash.
- Dockerfile, `render.yaml` y job de CI que construye la imagen y verifica que arranca.
- Script `npm run datos-demo` con un usuario por rol, stock y clientes de prueba.
- Documentación de cada venta (0km o usado, con prenda si hay crédito) y entrega con requisitos: documentación completa, saldo cero y estado de cuenta enviado después del último pago.
- Alerta "Usado declarado que no entró" al facturar o entregar.
- Panel del dueño: alertas abiertas, indicadores por vendedor y cierre de alertas con lo que se verificó.
- Historial inalterable en la aplicación y en PostgreSQL (trigger), con filtros por área, usuario, texto y fechas.
- Comisiones sobre el neto facturado; el vendedor y el % quedan fijos en la factura; el % lo define el Dueño.
- La seña reserva la unidad, sea 0km o usado, de forma atómica (dos cajas no pueden reservar la misma). Los pagos quedan atados a la unidad.
- Liberar una reserva (Gerencia, con motivo), con alerta si había pagos.
- Descuentos: pedido del vendedor y aprobación de Gerencia.
- Estado de cuenta y envío por WhatsApp (plantilla `estado_cuenta`).
- Facturación A/B: CUIT validado, IVA por categoría, numeración correlativa y facturador intercambiable (simulado; ARCA pendiente del certificado).
- Financiación por etapas; al liquidarse entra como pago en Caja.
- Stock de 0km: alta manual y por Excel (vista previa y confirmación, validación por fila) y recepción en playa con km, llaves, kit y daños.
- Stock de usados: entran al stock al tener fotos; si el 08 no es de la concesionaria, se registra a nombre de quién está. Vínculo con el cliente en parte de pago.
- Fotos de usados: subida validada por contenido, almacenamiento y galería con links firmados que vencen.
- Historial de precios; bajas de usados con aprobación de Gerencia.
- Bloqueo de unidades con motivo, gastos de usados y margen real.
- Venta de usados con alertas de venta rápida y barata y de comprador repetido.
- Costos, gastos y márgenes visibles solo para los roles que corresponden.
- Clientes: alta por Recepción con la pregunta del usado obligatoria (con patente) y celular validado.
- Asignación por turnos entre vendedores activos, persistida en la base.
- Detección de clientes repetidos por celular: no se reasignan y se avisa quién los atiende.
- El vendedor ve solo sus clientes, no cambia el teléfono y no quita el usado declarado. Gerencia reasigna.
- Seguimientos con próxima acción obligatoria, "no compró" con motivo (alerta si tenía usado) y venta informada.
- La seña en Caja pasa el cliente a Reservado y queda en su historial.
- Tablero del vendedor: leads demorados, recientes y de Recepción; seguimientos atrasados, de hoy y próximos; ranking.
- Búsqueda de clientes sin distinguir mayúsculas, con paginación.
- Login con mail y contraseña: token de acceso JWT (15 min) y token de sesión rotativo (30 días).
- Detección de reuso del token de sesión: corta la sesión completa y genera alerta.
- Bloqueo por 5 intentos fallidos, límite por IP y respuestas que no revelan si un mail existe.
- Usuarios: alta con invitación por mail (link de un solo uso), cambio de rol y desactivación.
- Reglas de roles: el Gerente no toca Dueños ni Gerentes, nadie se modifica a sí mismo y siempre queda un Dueño.
- "Olvidé mi contraseña", y cierre de sesiones al cambiarla.
- Script `crear-duenio` para la instalación.
- Encabezados de seguridad (helmet) y CORS configurable.

### Cambiado
- Los pagos requieren un usuario logueado con rol Caja; se quitó el encabezado de prueba `x-usuario`.

### Corregido
- Al detectar un token de sesión robado, la alerta y el cierre de sesiones ahora se guardan (antes se deshacían junto con la transacción).

## [0.1.0] - 2026-12-04

### Agregado
- API de pagos: solo el rol Caja registra pagos; el número de recibo sale del id de la base.
- Confirmación de pago por WhatsApp Business (Cloud API) con la plantilla `confirmacion_pago`.
- Cola de salida con reintentos (backoff exponencial), toma atómica e índice único por pago.
- Webhook con validación de firma HMAC SHA-256 y estados monótonos.
- Normalización de celulares argentinos a E.164.
- Alertas por pago de un tercero, teléfono inválido y avisos no entregados.
- Historial de auditoría de solo inserción.
- Demo interactiva del CRM completo con 7 roles.
- 28 tests de integración (contra PostgreSQL en CI) con GitHub Actions.

[1.0.0]: https://github.com/MarianoMuri/dealership-crm/releases/tag/v1.0.0
