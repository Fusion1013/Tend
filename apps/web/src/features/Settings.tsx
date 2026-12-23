import { startRegistration, type PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { api, errorText } from '../api.ts';
import { Check } from '../ui.tsx';
import { Shortcuts } from './Shortcuts.tsx';
import { db } from '../db/db.ts';
import type { ReminderSettings } from '@tend/schema';
import { syncNow, syncStore, type SyncState } from '../db/sync.ts';

type NotifyConfig = { vapidPublicKey: string; ntfy: { server: string; topic: string } | null };
type Channel = 'ntfy' | 'webpush';

const SYNC_TEXT: Record<SyncState, string> = {
  idle: 'Up to date', syncing: 'Syncing', offline: "Offline. Changes are saved here and sent when you're back.",
  error: 'Sync failed. It will try again within a minute.', signedOut: 'Signed out',
};

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="card grid gap-3 p-4"><h2 className="font-semibold">{title}</h2>{children}</section>
);

export function Settings({ onSignedOut }: { onSignedOut: () => void }) {
  const sync = useSyncExternalStore(syncStore.subscribe, syncStore.get);
  const waiting = useLiveQuery(() => db.outbox.count()) ?? 0;
  const rejected = useLiveQuery(() => db.rejected.toArray()) ?? [];
  const [passkey, setPasskey] = useState('');

  const addPasskey = async () => {
    setPasskey('');
    try {
      const optionsJSON = await api<PublicKeyCredentialCreationOptionsJSON>('/auth/passkey/register/options', {});
      await api('/auth/passkey/register/verify', await startRegistration({ optionsJSON }));
      setPasskey('Passkey added. You can use it the next time you sign in.');
    } catch (e) {
      const name = e instanceof Error ? e.name : '';
      setPasskey(name === 'NotAllowedError' ? 'Adding the passkey was cancelled'
        : name === 'InvalidStateError' ? 'This device already has a passkey for Tend' : errorText(e));
    }
  };
  const signOut = async () => {
    await syncNow();
    const left = await db.outbox.count();
    if (left > 0 && !confirm(`${left} changes haven't reached the server. Signing out deletes them from this device. Sign out anyway?`)) return;
    try {
      await api('/auth/logout', {});
    } catch (e) {
      alert(`Could not sign out: ${errorText(e)}`);
      return;
    }
    const reg = await navigator.serviceWorker?.getRegistration();
    await (await reg?.pushManager?.getSubscription())?.unsubscribe();
    await Promise.all(db.tables.map((t) => t.clear()));
    onSignedOut();
  };

  return (
    <main className="grid gap-4">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <Section title="Sync">
        <p>{SYNC_TEXT[sync]}{waiting > 0 && ` (${waiting} waiting)`}</p>
        {rejected.length > 0 && (
          <div className="text-amber">
            <p>The server refused {rejected.length} change{rejected.length > 1 && 's'}:</p>
            <ul className="list-disc pl-5 text-sm">{rejected.map((r) => <li key={r.n}>{r.reason}</li>)}</ul>
          </div>
        )}
        <button className="btn-quiet" onClick={() => void syncNow()} disabled={sync === 'syncing'}>Sync now</button>
      </Section>
      <Reminders />
      <Notifications />
      <Shortcuts />
      <Section title="Sign-in">
        <p className="text-soft">A passkey lets you sign in with Face ID, Touch ID or Windows Hello.</p>
        <button className="btn-quiet" onClick={addPasskey}>Add a passkey</button>
        {passkey && <p role="status">{passkey}</p>}
        <button className="btn-quiet" onClick={signOut}>Sign out</button>
      </Section>
    </main>
  );
}

function Reminders() {
  const [r, setR] = useState<ReminderSettings | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api<ReminderSettings>('/reminders').then(setR).catch((e) => setError(errorText(e))); }, []);
  const save = async (patch: Partial<ReminderSettings>) => {
    const next = { ...r!, ...patch };
    setR(next);
    setError('');
    try { await api('/reminders', next); } catch (e) { setR(r); setError(`Not saved: ${errorText(e)}`); }
  };
  const row = (label: string, on: 'digest' | 'trash', time: 'digestTime' | 'trashTime') => r && (
    <div className="flex items-center gap-3">
      <div className="flex-1"><Check label={label} checked={r[on]} onChange={(v) => void save({ [on]: v })} /></div>
      <input aria-label={`${label}: time`} type="time" className="field w-auto!" required disabled={!r[on]} value={r[time]}
        onChange={(e) => { if (e.target.value) void save({ [time]: e.target.value }); }} />
    </div>
  );
  return (
    <Section title="Reminders">
      {row("What's due today", 'digest', 'digestTime')}
      {row('Bins, the evening before', 'trash', 'trashTime')}
      {r?.trash && <p className="text-sm text-soft">If the bins aren't marked as out, you get one more reminder at 06:30.</p>}
      {error && <p role="alert" className="text-amber">{error}</p>}
    </Section>
  );
}

function Notifications() {
  const [config, setConfig] = useState<NotifyConfig | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const canPush = 'PushManager' in window && 'serviceWorker' in navigator;

  useEffect(() => {
    api<NotifyConfig>('/notify/config').then(setConfig).catch((e) => setMessage(errorText(e)));
    void navigator.serviceWorker?.getRegistration()
      .then((r) => r?.pushManager?.getSubscription()).then((s) => setSubscribed(Boolean(s)));
  }, []);

  const guarded = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } catch (e) { setMessage(errorText(e)); }
    setBusy(false);
  };
  const enable = () => guarded(async () => {
    if (await Notification.requestPermission() !== 'granted') {
      setMessage("Notifications are blocked. Allow them in the browser's site settings.");
      return;
    }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: config!.vapidPublicKey });
    await api('/notify/subscribe', sub.toJSON());
    setSubscribed(true);
    setMessage('This browser will show notifications.');
  });
  const test = (channel: Channel) => guarded(async () => {
    const { jobId, actionId } = await api<{ jobId: string; actionId: string }>('/notify/test', { channel });
    setMessage('Sending in 10 seconds. Lock your phone now to see it on the lock screen.');
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      // The phone may be locked meanwhile, so a failed check isn't the end
      const r = await api<{ status: string; error: string | null; pressed: boolean }>(`/notify/test/${jobId}/${actionId}`).catch(() => null);
      if (r?.pressed) return setMessage('It works: the notification arrived and its button reached the server.');
      if (r?.status === 'failed') return setMessage(`Could not send: ${r.error}`);
      if (r?.status === 'done') setMessage('Sent. Press "Done" in the notification.');
      else if (r?.error) setMessage(`Trying again: ${r.error}`);
    }
    setMessage('The button was not pressed within 2 minutes.');
  });

  return (
    <Section title="Notifications">
      {config && (config.ntfy ? (
        <>
          <p>iPhone: in the ntfy app, add the server <code className="break-all">{config.ntfy.server}</code> and
            subscribe to <code className="break-all">{config.ntfy.topic}</code>.</p>
          <button className="btn-quiet" disabled={busy} onClick={() => test('ntfy')}>Test on iPhone</button>
        </>
      ) : <p className="text-soft">ntfy is not configured on the server, so the iPhone gets no notifications yet.</p>)}
      {config && canPush && (subscribed
        ? <button className="btn-quiet" disabled={busy} onClick={() => test('webpush')}>Test in this browser</button>
        : <button className="btn-quiet" disabled={busy} onClick={enable}>Turn on in this browser</button>)}
      {message && <p role="status">{message}</p>}
    </Section>
  );
}
