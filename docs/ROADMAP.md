# Roadmap

## Sprint 0 · v0.1.0 ✅
- Prototipo navegable del CRM completo con 7 roles (`/demo`)
- API de pagos con confirmación automática por WhatsApp Business
- Cola de salida con reintentos, webhook firmado y alertas
- Tests de integración y CI

## Sprint 1 · Autenticación y usuarios ✅
- Login con JWT y refresh token; contraseña elegida por el usuario desde un link por mail
- ABM de usuarios y roles con permisos validados en el servidor
- Límite de intentos de login, helmet y CORS

## Sprint 2 · Clientes y tablero del vendedor ✅
- Ingreso de clientes con asignación por turnos entre vendedores activos
- Teléfono y usado declarado de solo lectura para el vendedor
- Seguimientos (atrasados, hoy, próximos) y motivo obligatorio de no compra
- Pendiente: WhatsApp de bienvenida al cliente desde el número de la empresa ("te va a atender…, los pagos solo en Caja")

## Sprint 3 · Stock ✅
- Alta de 0km y usados: manual e importación desde Excel con validación por fila
- Ficha de unidad: historial de precios, aprobación de bajas, bloqueo, gastos y margen
- Recepción de 0km en playa

## Sprint 4 · Caja, facturación y financiación ✅
- La seña en Caja reserva la unidad, sea **0km o usado**: queda bloqueada para cualquier otra venta
- Facturación A/B con numeración y CAE (facturador simulado); **ARCA real pendiente del certificado digital**
- Pendiente del contador: factura de usados (régimen de IVA de bienes usados)
- Carpetas de financiación por etapas; la liquidación entra como pago
- Estado de cuenta automático al cliente antes de la entrega

## Sprint 5 · Control ✅
- Documentación por venta y entrega con requisitos
- Panel del dueño con alertas cruzadas
- Historial inalterable (trigger en PostgreSQL) y pantalla de auditoría
- Comisiones (1% sin IVA, % configurable por el Dueño)
- Pendiente: encuesta postventa automática y reportes exportables a Excel

## Sprint 6 · Frontend y deploy ✅
- Aplicación React (Vite) conectada a la API: todas las pantallas por rol
- Sesión: access token en memoria y renovación automática con el refresh token
- Importación de Excel en el navegador con vista previa por fila
- Una sola imagen Docker (la API sirve el frontend) y blueprint de Render con PostgreSQL y disco para fotos
- Datos de prueba (`npm run datos-demo`)

## Sprint 7 · Puesta en marcha ✅
- Migraciones de PostgreSQL con línea base y test que compara la base migrada con los modelos
- Mail real con Resend (invitaciones y recuperación de contraseña)
- Backup diario cifrado a Google Drive, como trabajo programado del hosting
- WhatsApp de bienvenida ("los pagos se hacen solo en Caja") y encuesta postventa con alerta si hay reclamo
- Reportes en Excel: ventas y comisiones, pagos, clientes y stock

## Próximo
- Elegir hosting y dominio; cargar las variables de producción
- Número de WhatsApp y aprobación de las cuatro plantillas
- Certificado de ARCA y punto de venta electrónico
- Pendiente del contador: factura de usados (régimen de IVA de bienes usados)
