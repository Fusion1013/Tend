import { startAuthentication, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { useState, type FormEvent } from 'react';
import { api, errorText } from '../api.ts';

export function SignIn({ setup, onDone }: { setup: boolean; onDone: () => void }) {
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const attempt = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      onDone();
    } catch (e) {
      // NotAllowedError: the passkey prompt was closed
      setError(e instanceof Error && e.name === 'NotAllowedError' ? 'Passkey sign-in was cancelled' : errorText(e));
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void attempt(() => (setup ? api('/auth/setup', { token, password }) : api('/auth/login', { password })));
  };
  const usePasskey = () => attempt(async () => {
    const optionsJSON = await api<PublicKeyCredentialRequestOptionsJSON>('/auth/passkey/login/options', {});
    await api('/auth/passkey/login/verify', await startAuthentication({ optionsJSON }));
  });

  return (
    <main className="mx-auto grid min-h-dvh max-w-sm content-center gap-6 p-6">
      <div className="grid justify-items-center gap-3 text-center">
        <img src="/icon.svg" alt="" className="size-16 rounded-2xl" />
        <h1 className="text-2xl font-semibold">{setup ? 'Set up Tend' : 'Tend'}</h1>
        {setup && <p className="text-soft">Enter the setup code from your server's .env file and choose a password.</p>}
      </div>
      <form onSubmit={submit} className="grid gap-3">
        {setup && (
          <label className="grid gap-1">Setup code
            <input className="field" required autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
          </label>
        )}
        <label className="grid gap-1">Password
          <input className="field" type="password" required minLength={setup ? 10 : undefined}
            autoComplete={setup ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
          {setup && <span className="text-sm text-soft">At least 10 characters</span>}
        </label>
        {error && <p role="alert" className="text-amber">{error}</p>}
        <button className="btn" disabled={busy}>{setup ? 'Create account' : 'Sign in'}</button>
      </form>
      {!setup && <button className="btn-quiet" disabled={busy} onClick={usePasskey}>Sign in with a passkey</button>}
    </main>
  );
}
