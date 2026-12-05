import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

/**
 * Carga datos de la API y los vuelve a pedir cuando cambian las dependencias.
 * const { datos, error, cargando, recargar } = useDatos('/api/stock', { tipo: '0km' });
 */
export function useDatos(ruta, query) {
  const [estado, setEstado] = useState({ datos: null, error: null, cargando: Boolean(ruta) });
  const clave = JSON.stringify([ruta, query || null]);
  const vigente = useRef(0);

  const cargar = useCallback(async () => {
    if (!ruta) return;
    const n = ++vigente.current;
    setEstado((e) => ({ ...e, cargando: true, error: null }));
    try {
      const datos = await api(ruta, { query });
      if (n === vigente.current) setEstado({ datos, error: null, cargando: false });
    } catch (error) {
      if (n === vigente.current) setEstado((e) => ({ ...e, error, cargando: false }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave]);

  useEffect(() => { cargar(); }, [cargar]);
  return { ...estado, recargar: cargar };
}

/** Ejecuta una acción con estado de "enviando" y error, para formularios y botones. */
export function useAccion(fn) {
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState(null);
  const ejecutar = useCallback(async (...args) => {
    setEnviando(true); setError(null);
    try { return await fn(...args); } catch (e) { setError(e); return undefined; } finally { setEnviando(false); }
  }, [fn]);
  return { ejecutar, enviando, error, setError };
}
