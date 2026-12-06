const config = require('../config');

class ErrorIA extends Error {
  constructor(mensaje) { super(mensaje); this.name = 'ErrorIA'; }
}

/**
 * Llama a la API de Mensajes de Claude (sin SDK: menos dependencias y fácil de simular en tests).
 * Reintenta ante 429, 5xx y 529 (sobrecarga). El system prompt va con caché: se paga una sola vez por ventana.
 */
async function llamarClaude({ system, messages, tools, toolChoice, maxTokens = 800, modelo }, { fetchImpl = globalThis.fetch, intentos = 3, pausaMs = 1000 } = {}) {
  if (!config.ia.apiKey) throw new ErrorIA('Falta ANTHROPIC_API_KEY.');
  const cuerpo = {
    model: modelo || config.ia.modelo,
    max_tokens: maxTokens,
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    messages,
    ...(tools?.length ? { tools } : {}),
    ...(toolChoice ? { tool_choice: toolChoice } : {}),
  };
  let ultimo;
  for (let i = 1; i <= intentos; i += 1) {
    try {
      const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': config.ia.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify(cuerpo),
      });
      const datos = await res.json().catch(() => ({}));
      if (res.ok) return datos;
      ultimo = `Claude ${res.status}: ${datos.error?.message || 'error'}`;
      if (![429, 500, 502, 503, 504, 529].includes(res.status)) break;
    } catch (e) {
      ultimo = `Sin conexión con Claude: ${e.message}`;
    }
    if (i < intentos) await new Promise((r) => { setTimeout(r, pausaMs * 2 ** (i - 1)); });
  }
  throw new ErrorIA(ultimo);
}

/** Texto de la respuesta (los bloques de texto, sin las herramientas). */
const textoDe = (respuesta) => (respuesta.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();

module.exports = { llamarClaude, textoDe, ErrorIA };
