# Frontend

React 19 + Vite + React Router. Consume la API de [`/backend`](../backend).

```bash
npm install
npm run dev     # http://localhost:5173, /api va a http://localhost:3000
npm test        # Vitest + Testing Library
npm run build   # dist/, lo sirve la API en producción
```

## Estructura

- `src/lib/api.js`: cliente de la API (tokens, renovación automática, errores).
- `src/lib/sesion.jsx`: contexto de sesión.
- `src/lib/menu.js`: secciones por rol (los permisos reales los valida la API).
- `src/lib/excel.js`: lectura de las plantillas de Excel en el navegador.
- `src/pages/`: una pantalla por sección.
- `src/components/ui.jsx`: modal, tabla, avisos y campos.
- `public/plantillas/`: plantillas de Excel para el alta de 0km y usados.

Si la API está en otro dominio, definir `VITE_API_URL` al construir (ver `.env.example`). El deploy recomendado sirve todo desde la API.
