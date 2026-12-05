import { useState } from 'react';
import { api } from '../lib/api';
import { useSesion } from '../lib/sesion';
import { Campo, ErrorMsg } from '../components/ui';
import { useAccion } from '../lib/hooks';

export default function Login() {
  const { ingresar } = useSesion();
  const [email, setEmail] = useState('');
  const [clave, setClave] = useState('');
  const [olvido, setOlvido] = useState(false);
  const [aviso, setAviso] = useState(null);
  const entrar = useAccion(() => ingresar(email.trim(), clave));
  const recuperar = useAccion(async () => {
    const r = await api('/api/auth/olvide-clave', { method: 'POST', body: { email: email.trim() } });
    setAviso(r.mensaje);
  });

  return (
    <main className="login">
      <div className="logo">Dealership <span>CRM</span></div>
      <div className="card">
        {!olvido ? (
          <form onSubmit={(e) => { e.preventDefault(); entrar.ejecutar(); }}>
            <h3>Ingresar</h3>
            <Campo label="Mail"><input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></Campo>
            <Campo label="Contraseña"><input type="password" autoComplete="current-password" value={clave} onChange={(e) => setClave(e.target.value)} required /></Campo>
            <ErrorMsg error={entrar.error} />
            <div className="acciones">
              <button className="btn" disabled={entrar.enviando}>{entrar.enviando ? 'Ingresando…' : 'Ingresar'}</button>
              <button type="button" className="btn ghost" onClick={() => { setOlvido(true); setAviso(null); }}>Olvidé mi contraseña</button>
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); recuperar.ejecutar(); }}>
            <h3>Recuperar contraseña</h3>
            <p className="muted">Te mandamos un link al mail para elegir una nueva.</p>
            <Campo label="Mail"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Campo>
            <ErrorMsg error={recuperar.error} />
            {aviso && <div className="ok-box">{aviso}</div>}
            <div className="acciones">
              <button className="btn" disabled={recuperar.enviando}>Enviar link</button>
              <button type="button" className="btn ghost" onClick={() => setOlvido(false)}>Volver</button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
