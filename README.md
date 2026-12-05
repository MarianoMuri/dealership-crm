# Dealership CRM

**CRM antifraude para concesionarias de autos.** Cada área carga solo lo suyo, el vendedor nunca toca la plata, y el cliente recibe por WhatsApp la confirmación de cada pago en el momento en que Caja lo registra.

[![CI](https://github.com/MarianoMuri/dealership-crm/actions/workflows/ci.yml/badge.svg)](https://github.com/MarianoMuri/dealership-crm/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/Node.js-18%2B-339933?logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-4-000000?logo=express)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Sequelize-4169E1?logo=postgresql&logoColor=white)
![WhatsApp](https://img.shields.io/badge/WhatsApp-Cloud%20API-25D366?logo=whatsapp&logoColor=white)
![Tests](https://img.shields.io/badge/tests-122%20passing-brightgreen)

**[▶ Probar la demo online](https://marianomuri.github.io/dealership-crm/demo/)**: sin instalar nada. Usá el selector "Ver como" para cambiar de rol.

![Tablero del vendedor](docs/screenshots/tablero-vendedor.png)

## El problema

En una concesionaria chica, el vendedor suele hacer todo: atiende, cobra la seña, recibe el usado del cliente y lo vende. Eso abre dos agujeros que vi una y otra vez trabajando en el rubro:

1. **La seña que no se registra.** El vendedor cobra en mano y declara menos, o no declara nada.
2. **El usado que nunca entra.** El auto que el cliente entrega como parte de pago se vende por afuera, a un conocido y por debajo del mercado, antes de llegar al stock.

Los CRM comerciales resuelven el seguimiento de leads, pero no controlan caja, tasaciones ni usados.

## La solución

| Principio | Cómo se implementa |
|---|---|
| **Separación de funciones** | 7 roles (Dueño, Gerente, Administración, Recepción, Vendedor, Caja, Usados) y cada uno solo puede hacer lo suyo |
| **El cliente es el control** | Caja registra un pago → WhatsApp automático al cliente con monto, unidad y recibo |
| **Nada se borra** | Historial de todo lo que pasa en el sistema: quién, cuándo y qué. Las unidades y los usuarios se desactivan, no se eliminan |
| **Cruces automáticos** | Alertas por pagos de terceros, usados declarados que no entraron, bajas de precio, usados vendidos baratos y encuestas postventa |
| **Doble aprobación** | El vendedor *informa* la venta y Caja la confirma. Usados pide una baja de precio y el gerente la aprueba |

## Qué incluye

**Backend (`/backend`)**: API en Node.js con el circuito de pagos y WhatsApp listo para producción.

- **Control:** documentación y entrega con requisitos, alerta de usado declarado que no entró, panel del dueño con indicadores por vendedor, historial inalterable (también para quien entre directo a la base) y comisiones congeladas en la factura.
- **Caja:** la seña reserva la unidad (0km o usado) sin que dos cajas puedan reservar la misma, estado de cuenta por WhatsApp, descuentos con aprobación, facturación A/B con CUIT validado y financiación por etapas que se liquida como pago.
- **Stock:** 0km y usados con alta manual o por Excel validada fila por fila, recepción en playa, usados con fotos y titular del 08 a la vista, bajas de precio con aprobación, gastos, margen real y alertas de ventas sospechosas.
- **Clientes y tablero del vendedor:** alta por Recepción con la pregunta del usado obligatoria, asignación por turnos, detección de clientes repetidos, seguimientos con próxima acción, "no compró" con motivo y alerta, y un tablero con demorados, atrasados y ranking.
- **Login y usuarios:** JWT con token de sesión rotativo y detección de robo, bloqueo por intentos, invitaciones por mail con link de un solo uso, y reglas de roles validadas en el servidor.

- `POST /api/pagos`: solo el rol Caja. Guarda el pago, el historial, la alerta si paga un tercero y el aviso en cola, todo en **una sola transacción**.
- Integración con la **WhatsApp Cloud API** mediante una plantilla Utility aprobada por Meta.
- **Cola de salida (outbox) con reintentos**: 2, 4, 8 y 16 minutos. Toma atómica del mensaje e índice único, para que **ningún aviso salga dos veces**.
- **Webhook firmado** (HMAC SHA-256 con `X-Hub-Signature-256`). Registra enviado, entregado, leído y fallido sin retroceder de estado aunque los eventos lleguen desordenados.
- **Normalización de celulares argentinos** a E.164: `0291 15 455-1201` queda `5492914551201`. Si el número es ambiguo, no adivina: genera una alerta.
- **122 tests de integración** con Jest y Supertest: control, caja, reservas, facturación, stock, precios, clientes, tablero, login, sesiones, roles, permisos, reintentos, idempotencia, firma y orden de estados.

**Demo interactiva (`/demo`)**: prototipo navegable del CRM completo, con datos de ejemplo. Se usa con el selector "Ver como" para recorrer cada rol.

- Tablero del vendedor con leads, seguimientos (atrasados, hoy, próximos) y ranking.
- Ingreso de clientes con asignación automática de vendedor por turnos.
- Stock de 0km y usados con alta manual o **importación desde Excel**, validada fila por fila.
- Ficha de unidad: cambios de precio con motivo, aprobación de bajas, bloqueo, gastos y margen real.
- Reservas y pagos, **facturación A/B** (simulada) y financiación: prendario, plan de ahorro y leasing, por etapas.
- Documentación por venta: la entrega se bloquea si falta algo.
- Comisiones del 1% sin IVA (con tasas distintas para autos y utilitarios). El vendedor ve su total; el detalle, solo Gerencia y Dueño.
- Panel del dueño, reportes, historial filtrable y administración de usuarios y roles.

## Capturas

| Panel del dueño | Historial |
|---|---|
| ![Panel del dueño](docs/screenshots/panel-dueno.png) | ![Historial](docs/screenshots/historial.png) |
| **Ficha de unidad** | **Comisiones** |
| ![Ficha de unidad](docs/screenshots/ficha-unidad.png) | ![Comisiones](docs/screenshots/comisiones.png) |

## Correrlo

**Demo:** [online](https://marianomuri.github.io/dealership-crm/demo/), o abrí `demo/index.html` en el navegador.

**API:**

```bash
cd backend
npm install
cp .env.example .env     # WA_SIMULAR=true para probar sin número de WhatsApp
npm test
npm run crear-duenio -- "Nombre Apellido" mail@empresa.com
npm run dev
```

```bash
curl -X POST localhost:3000/api/pagos \
  -H 'Content-Type: application/json' \
  -H 'x-usuario: {"nombre":"Andrea López","rol":"caja"}' \
  -d '{"clienteId":1,"concepto":"Seña","monto":1200000,"medio":"Transferencia","unidad":"Strada Volcano Negro"}'
```

La configuración de WhatsApp está en [`backend/README.md`](backend/README.md). Las decisiones técnicas están en [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), y lo que viene en [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Stack

Node.js · Express · Sequelize · PostgreSQL · WhatsApp Cloud API (Meta) · Jest · Supertest · GitHub Actions · HTML/CSS/JS (demo)

## Autor

**Mariano Murinigo**: Técnico Universitario en Programación (UTN), con experiencia en ventas y gerencia comercial en concesionarias oficiales. Este proyecto nace de ver estos problemas desde adentro.

[LinkedIn](https://www.linkedin.com/in/marianomurinigo/) · [GitHub](https://github.com/MarianoMuri)
