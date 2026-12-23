import { useEffect, useState } from 'react';
import { api, errorText } from '../api.ts';
import { useApp } from '../home.ts';
import { agoText } from './TaskRow.tsx';

type Key = { id: string; label: string; createdAt: number; lastUsedAt: number | null };
const GUIDES = [
  { title: 'Log something with Siri or an NFC tag', path: 'done', field: 'item', steps: ['Name the shortcut after what you did, for example "Watered the plants". That name is also what you say to Siri.'],
    value: 'plants, bins, laundry, or the name of a chore',
    after: ['For an NFC tag, open Automation in the Shortcuts app, choose NFC, scan the tag and let it run this shortcut.'] },
  { title: 'Add a recipe from the share menu', path: 'recipe', field: 'url', steps: ['Name it "Add to Tend". Open its details and turn on "Show in Share Sheet", for Safari web pages and URLs.'],
    value: 'Shortcut Input', after: [] },
  { title: 'Add something to the shopping list', path: 'shopping', field: 'item', steps: ['Add the action "Dictate Text" first.'], value: 'Dictated Text', after: [] },
];

export function Shortcuts() {
  const { home, open } = useApp();
  const [keys, setKeys] = useState<Key[]>([]);
  const [token, setToken] = useState('');
  const [message, setMessage] = useState('');
  const load = () => api<Key[]>('/keys').then(setKeys).catch((e) => setMessage(errorText(e)));
  useEffect(() => { void load(); }, []);
  const create = async () => {
    setMessage('');
    try { setToken((await api<{ token: string }>('/keys', { label: 'iPhone' })).token); await load(); } catch (e) { setMessage(errorText(e)); }
  };
  const remove = async (k: Key) => {
    if (!confirm(`Remove the key "${k.label}"? Shortcuts that use it stop working.`)) return;
    try { await api(`/keys/${k.id}/remove`, {}); await load(); } catch (e) { setMessage(errorText(e)); }
  };
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => setMessage('Copied'), () => setMessage("Couldn't copy. Select the text instead."));

  return (
    <section className="card grid gap-3 p-4">
      <h2 className="font-semibold">QR labels, NFC and Siri</h2>
      <button className="btn-quiet" onClick={() => open({ kind: 'labels', id: null })}>Print QR labels</button>
      <p className="text-soft">With the Shortcuts app on your iPhone you can log things with Siri or an NFC tag, and save recipes from the share menu. A shortcut needs a key. It can add things, but never read your data.</p>
      {token && (
        <div className="grid gap-2 rounded-xl border border-leaf p-3">
          <p>Copy this key now. It is shown only once.</p>
          <code className="text-sm break-all select-all">{token}</code>
          <button className="btn" onClick={() => void copy(token)}>Copy key</button>
        </div>
      )}
      {keys.length > 0 && (
        <ul className="divide-y divide-line">
          {keys.map((k) => (
            <li key={k.id} className="flex min-h-12 items-center gap-3">
              <span className="min-w-0 flex-1">{k.label}<span className="block text-sm text-soft">Made {agoText(k.createdAt, home.at)}, {k.lastUsedAt ? `used ${agoText(k.lastUsedAt, home.at)}` : 'not used yet'}</span></span>
              <button className="min-h-11 px-2 text-sm text-soft" aria-label={`Remove key ${k.label}`} onClick={() => void remove(k)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <button className="btn-quiet" onClick={() => void create()}>Make a key</button>
      {message && <p role="status">{message}</p>}
      {GUIDES.map((g) => (
        <details key={g.path}>
          <summary className="min-h-11 cursor-pointer py-2">{g.title}</summary>
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            <li>In the Shortcuts app, make a new shortcut. {g.steps[0]}</li>
            <li>Add the action "Get Contents of URL" with this address: <code className="break-all select-all">{location.origin}/api/shortcuts/{g.path}</code></li>
            <li>Under Show More, set Method to POST. Add a header named <code>Authorization</code> with the value <code>Bearer</code>, a space and your key.</li>
            <li>Set Request Body to JSON and add a text field named <code>{g.field}</code> with: {g.value}.</li>
            <li>Add "Get Dictionary Value" for the key <code>message</code>, then "Show Notification" with the result.</li>
            {g.after.map((a) => <li key={a}>{a}</li>)}
          </ol>
        </details>
      ))}
    </section>
  );
}
