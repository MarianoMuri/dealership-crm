# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y [Semantic Versioning](https://semver.org/lang/es/).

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
