import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useAccion } from '../lib/hooks';
import { Campo, ErrorMsg } from '../components/ui';

/** Link de invitación o de "olvidé mi contraseña": el usuario elige su contraseña. */
export default function DefinirClave() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [clave, setClave] = useState('');
  const [repetir, setRepetir] = useState('');
  const [listo, setListo] = useState(false);
  const guardar = useAccion(async () => {
    if (clave !== repetir) throw new Error('Las contraseñas no coinciden.');
    await api('/api/auth/definir-clave', { method: 'POST', body: { token, clave } });
    setListo(true);
  });

  return (
    <main className="login">
      <div className="logo">Dealership <span>CRM</span></div>
      <div className="card">
        {listo ? (
          <>
            <div className="ok-box">Listo. Ya podés ingresar con tu mail y la contraseña nueva.</div>
            <Link className="btn" to="/login">Ir a ingresar</Link>
          </>
        ) : !token ? (
          <div className="lock">El link no es válido. Pedí uno nuevo a Gerencia.</div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); guardar.ejecutar(); }}>
            <h3>Elegí tu contraseña</h3>
            <p className="muted">Mínimo 10 caracteres. El link sirve una sola vez.</p>
            <Campo label="Contraseña"><input type="password" autoComplete="new-password" value={clave} onChange={(e) => setClave(e.target.value)} minLength={10} required /></Campo>
            <Campo label="Repetila"><input type="password" autoComplete="new-password" value={repetir} onChange={(e) => setRepetir(e.target.value)} required /></Campo>
            <ErrorMsg error={guardar.error} />
            <div className="acciones"><button className="btn" disabled={guardar.enviando}>Guardar</button></div>
          </form>
        )}
      </div>
    </main>
  );
}
