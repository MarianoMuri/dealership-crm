const { normalizarCelularAR } = require('../src/whatsapp/telefono');

describe('normalizarCelularAR', () => {
  test.each([
    ['291 455-1201', '5492914551201'],
    ['0291 15 455-1201', '5492914551201'],
    ['291-15-4551201', '5492914551201'],
    ['+54 9 291 455 1201', '5492914551201'],
    ['5492914551201', '5492914551201'],
    ['11 2345-6789', '5491123456789'],
    ['011 15 2345-6789', '5491123456789'],
    ['2966 12-3456', '5492966123456'],
  ])('%s → %s', (entrada, esperado) => {
    expect(normalizarCelularAR(entrada)).toBe(esperado);
  });

  test.each([[''], [null], ['4551201'], ['15 455-1201'], ['abc']])('rechaza %p', (entrada) => {
    expect(normalizarCelularAR(entrada)).toBeNull();
  });
});
