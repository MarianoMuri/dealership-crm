import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import * as clienteApi from './api';

const Contexto = createContext(null);

/** Al abrir la app intenta retomar la sesión con el refresh token guardado. */
export function ProveedorSesion({ children }) {
  const [usuario, setUsuario] = useState(null);
  const [cargando, setCargando] = useState(clienteApi.haySesionGuardada());

  useEffect(() => {
    clienteApi.enCierreDeSesion(() => setUsuario(null));
    if (!clienteApi.haySesionGuardada()) return;
    clienteApi.renovar().then(setUsuario).catch(() => setUsuario(null)).finally(() => setCargando(false));
  }, []);

  const ingresar = useCallback(async (email, clave) => {
    const u = await clienteApi.login(email, clave);
    setUsuario(u);
    return u;
  }, []);

  const salir = useCallback(async () => {
    await clienteApi.logout();
    setUsuario(null);
  }, []);

  const valor = useMemo(() => ({ usuario, cargando, ingresar, salir }), [usuario, cargando, ingresar, salir]);
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export const useSesion = () => useContext(Contexto);
