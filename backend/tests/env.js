process.env.WA_PHONE_NUMBER_ID = '123456789';
process.env.WA_TOKEN = 'token-de-prueba';
process.env.WA_APP_SECRET = 'secreto-de-prueba';
process.env.WA_VERIFY_TOKEN = 'verificar-zn';
process.env.TEL_ADMINISTRACION = '291 400-0000';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || '';
process.env.WA_SIMULAR = 'false';
process.env.JWT_SECRET = 'secreto-de-prueba-con-mas-de-treinta-y-dos-caracteres';
process.env.APP_URL = 'http://crm.test';
process.env.LOGIN_LIMITE_IP = '1000';
process.env.UPLOADS_DIR = require('path').join(require('os').tmpdir(), `crm-test-uploads-${process.pid}`);
// Los tests no dependen de que exista un build del frontend; web.test.js arma uno temporal.
process.env.WEB_DIR = require('path').join(require('os').tmpdir(), `crm-test-web-inexistente-${process.pid}`);
process.env.LEADS_WEB_TOKEN = 'clave-web-de-prueba';
process.env.META_LEADS_VERIFY_TOKEN = 'verificar-leads';
process.env.META_PAGE_TOKEN = 'token-pagina';
