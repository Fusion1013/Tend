import { useEffect, useState, type FormEvent } from 'react';
import { laundryPresets } from '@tend/content';
import type { LaundryType } from '@tend/schema';
import { changed, newRow, now, removed, saveLoad, saveTask, saveType, write } from '../db/db.ts';
import { useApp } from '../home.ts';
import { dry, linkChores, loadsOf, newLoad, putAway, start, type Load } from '../laundry.ts';
import { Check, Field, Sheet } from '../ui.tsx';

function span(ms: number): string {
  const min = Math.max(1, Math.ceil(ms / 60_000));
  return min < 60 ? `${min} min` : min < 48 * 60 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} days`;
}
const clockAt = (t: number) => new Date(t).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });

function phaseText({ l, type, phase }: Load, at: number): string {
  if (phase === 'washing') return `Washing, done at ${clockAt(l.washEndsAt!)}`;
  if (phase === 'wet') return `Washed ${span(at - l.washEndsAt!)} ago`;
  if (phase === 'drying') return `${type?.drying === 'dryer' ? 'In the dryer' : 'Hanging'}, ${span(l.dryEndsAt! - at)} left`;
  return phase === 'dry' ? 'Dry, ready to put away' : 'In the hamper';
}

export function LoadRow({ load }: { load: Load }) {
  const app = useApp();
  const { l, type, name, phase } = load;
  const [starting, setStarting] = useState(false);
  const [min, setMin] = useState(String(type?.washMin ?? 90));
  const primary = phase === 'wet' || phase === 'dry';
  return (
    <li className="grid gap-2 px-4 py-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="truncate">{name}</div>
          <div className="text-sm text-soft">{phaseText(load, app.home.at)}</div>
        </div>
        {phase === 'waiting' && !starting && <button className="btn-quiet shrink-0" aria-label={`Start ${name}`} onClick={() => setStarting(true)}>Start</button>}
        {(phase === 'washing' || phase === 'wet') && (
          <button className={`${primary ? 'btn' : 'btn-quiet'} shrink-0`} onClick={() => dry(app, load)}>{type?.drying === 'dryer' ? 'In the dryer' : 'Hung up'}</button>
        )}
        {(phase === 'drying' || phase === 'dry') && <button className={`${primary ? 'btn' : 'btn-quiet'} shrink-0`} onClick={() => putAway(app, load)}>Put away</button>}
      </div>
      {phase === 'waiting' && starting && (
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); setStarting(false); start(app, load, Number(min)); }}>
          <div className="flex-1"><Field label="Minutes">
            <input className="field" type="number" inputMode="numeric" min={1} max={600} required autoFocus value={min} onChange={(e) => setMin(e.target.value)} />
          </Field></div>
          <button type="button" className="min-h-11 px-3 text-soft" onClick={() => { void write(saveLoad(removed(l))); }}>Remove</button>
          <button className="btn">Start timer</button>
        </form>
      )}
    </li>
  );
}

/** The minute tick of the home data is enough for hours, but not for the last minutes of a wash. */
export function useTimerRefresh() {
  const { home, refresh } = useApp();
  const next = Math.min(...home.loads.flatMap((l) => (l.state === 'washing' ? l.washEndsAt! : l.state === 'drying' ? l.dryEndsAt! : [])).filter((t) => t > home.at));
  useEffect(() => {
    if (next === Infinity || next - now() > 3_600_000) return;
    const t = setTimeout(refresh, Math.max(0, next - now()) + 50);
    return () => clearTimeout(t);
  }, [next, refresh]);
}

export function LaundrySheet() {
  const { home, close } = useApp();
  const [editing, setEditing] = useState<string | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set(['Darks', 'Lights', 'Towels', 'Sheets']));
  const [dryer, setDryer] = useState(false);
  const types = home.laundryTypes;

  if (types.length === 0) {
    const save = () => {
      const made: LaundryType[] = laundryPresets.filter((p) => chosen.has(p.name)).map((p) => ({ ...newRow(), ...p, ...(dryer && { drying: 'dryer' as const, dryMin: 90 }) }));
      void write(...made.map(saveType), ...linkChores(home.tasks, made).map(saveTask));
    };
    return (
      <Sheet title="Set up laundry" onClose={close}>
        <p className="text-soft">Which loads do you wash? You can change times and add more later.</p>
        <div>
          {laundryPresets.map((p) => (
            <Check key={p.name} label={p.name} checked={chosen.has(p.name)}
              onChange={(v) => { const next = new Set(chosen); if (v) next.add(p.name); else next.delete(p.name); setChosen(next); }} />
          ))}
        </div>
        <Check label="I mostly use a dryer" checked={dryer} onChange={setDryer} />
        <button className="btn" disabled={chosen.size === 0} onClick={save}>Save</button>
      </Sheet>
    );
  }
  if (editing !== null) return <TypeForm type={types.find((t) => t.id === editing)} onDone={() => setEditing(null)} />;

  const loads = loadsOf(home).filter((x) => x.phase !== 'done');
  return (
    <Sheet title="Laundry" onClose={close}>
      {loads.length > 0 ? <ul className="card divide-y divide-line">{loads.map((x) => <LoadRow key={x.l.id} load={x} />)}</ul>
        : <p className="text-soft">The hamper is empty.</p>}
      <section className="grid gap-2">
        <h3 className="font-semibold">Add to the hamper</h3>
        <div className="flex flex-wrap gap-2">
          {types.map((t) => <button key={t.id} className="chip" aria-label={`Add ${t.name}`} onClick={() => void write(saveLoad(newLoad(t.id)))}><span aria-hidden>+ </span>{t.name}</button>)}
        </div>
        <p className="text-sm text-soft">You get a notification when a wash is done, even with the app closed.</p>
      </section>
      <details>
        <summary className="min-h-11 cursor-pointer py-2 font-semibold">Load types and times</summary>
        <ul className="card divide-y divide-line">
          {types.map((t) => (
            <li key={t.id}><button className="flex min-h-14 w-full items-center gap-3 px-4 text-left" aria-label={`Edit ${t.name}`} onClick={() => setEditing(t.id)}>
              <span className="min-w-0 flex-1 truncate">{t.name}</span>
              <span className="text-sm text-soft">{t.washMin} min, {t.drying === 'rack' ? 'rack' : 'dryer'} {span(t.dryMin * 60_000)}</span>
            </button></li>
          ))}
        </ul>
        <button className="btn-quiet mt-3 w-full" onClick={() => setEditing('')}>Add a type</button>
      </details>
    </Sheet>
  );
}

function TypeForm({ type, onDone }: { type: LaundryType | undefined; onDone: () => void }) {
  const [f, setF] = useState({
    name: type?.name ?? '', wash: String(type?.washMin ?? 90), drying: type?.drying ?? ('rack' as LaundryType['drying']),
    dry: String(type ? (type.drying === 'rack' ? Math.round(type.dryMin / 60) : type.dryMin) : 24),
  });
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) return;
    const values = { name: f.name.trim(), washMin: Number(f.wash), drying: f.drying, dryMin: Number(f.dry) * (f.drying === 'rack' ? 60 : 1) };
    void write(saveType(type ? changed(type, values) : { ...newRow(), ...values }));
    onDone();
  };
  return (
    <Sheet title={type ? 'Edit load type' : 'Add a load type'} onClose={onDone}>
      <form className="grid gap-4" onSubmit={submit}>
        <Field label="Name"><input className="field" required maxLength={60} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Program (minutes)"><input className="field" type="number" inputMode="numeric" min={1} max={600} required value={f.wash} onChange={(e) => set({ wash: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Dries">
            <select className="field" value={f.drying} onChange={(e) => set(e.target.value === 'rack' ? { drying: 'rack', dry: '24' } : { drying: 'dryer', dry: '90' })}>
              <option value="rack">On a rack</option><option value="dryer">In the dryer</option>
            </select>
          </Field>
          <Field label={f.drying === 'rack' ? 'Drying (hours)' : 'Drying (minutes)'}>
            <input className="field" type="number" inputMode="numeric" min={1} max={f.drying === 'rack' ? 168 : 600} required value={f.dry} onChange={(e) => set({ dry: e.target.value })} />
          </Field>
        </div>
        <button className="btn">Save</button>
        {type && (
          <button type="button" className="min-h-11 text-amber" onClick={() => {
            if (confirm(`Remove "${type.name}"?`)) { void write(saveType(removed(type))); onDone(); }
          }}>Remove type</button>
        )}
      </form>
    </Sheet>
  );
}
