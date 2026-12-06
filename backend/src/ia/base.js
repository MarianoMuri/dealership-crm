const config = require('../config');
const { Configuracion } = require('../db');
const { llamarClaude, ErrorIA } = require('../asistente/claude');

/**
 * Funciones de IA para el equipo (no para clientes). Necesitan la clave de Claude; Gerencia las puede apagar.
 * Si no hay IA, cada función tiene un camino sin IA: el sistema sigue funcionando igual que antes.
 */
async function iaDisponible() {
  if (!config.ia.apiKey) return false;
  const c = await Configuracion.findByPk('ia_funciones');
  return c?.valor !== 'false';
}

async function modeloActual() {
  const c = await Configuracion.findByPk('ia_modelo');
  return c?.valor || config.ia.modelo;
}

/**
 * Pide una respuesta con forma fija: se obliga al modelo a usar una herramienta "responder" con ese esquema.
 * Así el resultado siempre es un objeto válido, sin parsear texto libre.
 */
async function pedirJSON({ system, contenido, esquema, maxTokens = 1000 }, opciones = {}) {
  const respuesta = await llamarClaude({
    system, maxTokens, modelo: await modeloActual(),
    messages: [{ role: 'user', content: typeof contenido === 'string' ? [{ type: 'text', text: contenido }] : contenido }],
    tools: [{ name: 'responder', description: 'Entrega la respuesta.', input_schema: esquema }],
    toolChoice: { type: 'tool', name: 'responder' },
  }, opciones);
  const uso = (respuesta.content || []).find((b) => b.type === 'tool_use' && b.name === 'responder');
  if (!uso) throw new ErrorIA('La IA no devolvió una respuesta con el formato pedido.');
  return uso.input;
}

class ErrorIAFuncion extends Error {
  constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}

async function exigirIA() {
  if (!(await iaDisponible())) throw new ErrorIAFuncion('Las funciones de IA no están disponibles (falta la clave o están apagadas).', 503);
}

const REGLA_DATOS = 'Usá solo los datos que te paso. Si algo no está en los datos, decí que no lo sabés; nunca inventes números, nombres ni hechos.';

module.exports = {
  iaDisponible, modeloActual, pedirJSON, exigirIA, ErrorIAFuncion, REGLA_DATOS,
};
