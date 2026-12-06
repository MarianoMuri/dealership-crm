const config = require('../src/config');
const { enviarInvitacion, html } = require('../src/mail');

const respuesta = (status, cuerpo) => ({ ok: status < 300, status, json: async () => cuerpo });
const usuario = { nombre: 'Laura Sosa', email: 'laura@crm.test' };

describe('mail con Resend', () => {
  beforeEach(() => Object.assign(config.mail, { proveedor: 'resend', resendApiKey: 're_test', remitente: 'CRM <no-reply@crm.test>', responderA: 'contacto@crm.test' }));
  afterEach(() => { config.mail.proveedor = ''; });

  test('manda remitente, destinatario, texto y HTML con el link, y una clave de idempotencia', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(respuesta(200, { id: 'mail_1' }));
    const r = await enviarInvitacion(usuario, 'tok/en+1', { fetchImpl });
    expect(r).toMatchObject({ enviado: true, id: 'mail_1' });
    const [url, op] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(op.headers.Authorization).toBe('Bearer re_test');
    expect(op.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    const body = JSON.parse(op.body);
    expect(body).toMatchObject({ from: 'CRM <no-reply@crm.test>', to: ['laura@crm.test'], reply_to: 'contacto@crm.test' });
    expect(body.text).toContain('/definir-clave?token=tok%2Fen%2B1');
    expect(body.html).toContain('Elegir mi contraseña');
  });

  test('reintenta ante 429 o 5xx con la misma clave, y no ante un error de configuración', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(respuesta(503, { message: 'caído' }))
      .mockResolvedValueOnce(respuesta(429, { message: 'límite' }))
      .mockResolvedValueOnce(respuesta(200, { id: 'mail_2' }));
    expect((await enviarInvitacion(usuario, 't', { fetchImpl, pausaMs: 1 })).enviado).toBe(true);
    const claves = fetchImpl.mock.calls.map(([, op]) => op.headers['Idempotency-Key']);
    expect(new Set(claves).size).toBe(1);

    const malConfigurado = jest.fn().mockResolvedValue(respuesta(403, { message: 'The domain is not verified' }));
    const r = await enviarInvitacion(usuario, 't', { fetchImpl: malConfigurado, pausaMs: 1 });
    expect(r).toMatchObject({ enviado: false, error: expect.stringContaining('not verified') });
    expect(malConfigurado).toHaveBeenCalledTimes(1);
  });

  test('sin conexión no rompe: devuelve el error', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const r = await enviarInvitacion(usuario, 't', { fetchImpl: jest.fn().mockRejectedValue(new Error('ECONNRESET')), pausaMs: 1 });
    expect(r).toMatchObject({ enviado: false, error: expect.stringContaining('ECONNRESET') });
  });

  test('el HTML escapa los datos', () => {
    expect(html({ parrafos: ['<script>x</script>'] })).toContain('&lt;script&gt;');
  });
});
