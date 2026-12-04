# Cómo se trabaja en este repo

## Ramas
- `main`: lo que está en producción. Solo recibe merges desde `develop` con un tag de versión.
- `develop`: integración del sprint en curso.
- `feature/<issue>-<descripcion>`: una rama por issue, por ejemplo `feature/12-login-jwt`.
- `fix/<issue>-<descripcion>`: correcciones.

## Commits
Se usa [Conventional Commits](https://www.conventionalcommits.org/es/):

```
feat(pagos): bloquear unidad al registrar seña
fix(whatsapp): no retroceder de "leído" a "entregado"
test(api): cubrir pago de un tercero
docs: diagrama del flujo de pagos
ci: correr tests en cada pull request
```

## Pull Requests
1. Se abren contra `develop` y referencian el issue (`Closes #12`).
2. El CI tiene que estar en verde.
3. Usan la plantilla del PR: qué cambia, cómo se probó y capturas si hay cambios de pantalla.

## Antes de subir
```bash
cd backend && npm test
```
No se suben claves: los tokens van en `.env`, que está en `.gitignore`, o en los secrets del hosting.
