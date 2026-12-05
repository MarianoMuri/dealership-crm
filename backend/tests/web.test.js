const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const config = require('../src/config');
const { crearApp } = require('../src/app');

/** La API sirve el build del frontend (un solo servicio) sin pisar las rutas de la API. */
describe('Frontend servido por la API', () => {
  let app;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-web-'));
  const original = config.webDir;

  beforeAll(() => {
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'index.html'), '<!DOCTYPE html><div id="root"></div>');
    fs.writeFileSync(path.join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
    config.webDir = dir;
    app = crearApp();
  });
  afterAll(() => { config.webDir = original; fs.rmSync(dir, { recursive: true, force: true }); });

  test('cualquier ruta del frontend devuelve index.html sin caché', async () => {
    for (const ruta of ['/', '/clientes/12', '/definir-clave?token=x']) {
      const r = await request(app).get(ruta);
      expect(r.status).toBe(200);
      expect(r.text).toContain('id="root"');
      expect(r.headers['cache-control']).toBe('no-cache');
    }
  });

  test('los archivos con hash se cachean un año', async () => {
    const r = await request(app).get('/assets/index-abc123.js');
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toContain('immutable');
  });

  test('las rutas de la API y del webhook nunca devuelven el frontend', async () => {
    for (const ruta of ['/api/no-existe', '/api/clientes', '/webhooks/whatsapp/x']) {
      const r = await request(app).get(ruta);
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(r.headers['content-type']).toContain('application/json');
    }
    expect((await request(app).get('/salud')).body).toEqual({ ok: true });
  });

  test('sin build, la API no sirve nada en /', async () => {
    config.webDir = path.join(dir, 'no-existe');
    const sinWeb = crearApp();
    config.webDir = dir;
    expect((await request(sinWeb).get('/')).status).toBe(404);
  });
});
