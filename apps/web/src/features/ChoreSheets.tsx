import { useState, type FormEvent } from 'react';
import { emptyRoom, roomTemplates, type RoomTemplate } from '@tend/content';
import { addDays, dayKey, onTimeRuns, parseDay, startOfDay } from '@tend/core';
import type { Trackable } from '@tend/schema';
import { changed, newEvent, newRow, newTask, now, removed, saveRoom, saveTask, write } from '../db/db.ts';
import { useApp } from '../home.ts';
import { typeForChore } from '../laundry.ts';
import { Check, Field, RoomSelect, Sheet } from '../ui.tsx';
import { agoText, dueText } from './TaskRow.tsx';

export function TaskSheet({ id, scanned = false }: { id: string; scanned?: boolean | undefined }) {
  const { home, open, close, log } = useApp();
  const [earlier, setEarlier] = useState('');
  const task = home.tasks.find((x) => x.t.id === id);
  if (!task) {
    return scanned ? <Sheet title="Nothing here" onClose={close}><p>This code belongs to something that was removed, or that hasn't reached this device yet.</p></Sheet> : null;
  }
  const run = onTimeRuns(home.events, home.game.ledger).get(id)?.current ?? 0;
  const { t, s, title } = task;
  const history = home.events.filter((e) => e.subjectId === id && (e.type === 'completed' || e.type === 'skipped')).reverse();
  const isBin = t.scheduleType === 'calendar';
  const act = (type: 'completed' | 'skipped' | 'snoozed', text: string, payload = {}, at?: number) => {
    log([{ ...newEvent(id, type, payload, at), source: scanned ? 'qr' : 'app' }], `${title}: ${text}`);
    close();
  };
  const day = startOfDay(home.at);
  const evening = day + 18 * 3_600_000;
  const max = dayKey(home.at);

  return (
    <Sheet title={title} onClose={close}>
      <p className="text-soft">{dueText(task, home.at)}{task.room && `. ${task.room.name}`}{run >= 3 && `. On time ${run} times in a row`}</p>
      {t.notes && <p className="whitespace-pre-wrap">{t.notes}</p>}
      <div className="grid grid-cols-2 gap-2">
        {(!isBin || s.isDue) && <button className="btn" onClick={() => act('completed', 'done')}>Done</button>}
        {t.kind === 'chore' && t.scheduleType === 'interval' && (
          <button className="btn-quiet" onClick={() => act('completed', 'quick clean', { light: true })}>Done quickly</button>
        )}
        {s.isDue && !isBin && home.at < evening && <button className="btn-quiet" onClick={() => act('snoozed', 'back tonight', { until: evening })}>Tonight</button>}
        {s.isDue && !isBin && <button className="btn-quiet" onClick={() => act('snoozed', 'back tomorrow', { until: addDays(day, 1) })}>Tomorrow</button>}
        {s.isDue && !isBin && <button className="btn-quiet" onClick={() => act('snoozed', 'back in 3 days', { until: addDays(day, 3) })}>In 3 days</button>}
        {(isBin ? s.isDue : t.scheduleType === 'interval') && <button className="btn-quiet" onClick={() => act('skipped', 'skipped')}>Skip this time</button>}
      </div>
      {t.kind === 'chore' && t.scheduleType === 'interval' && <p className="text-sm text-soft">"Done quickly" counts for half the time and half the XP.</p>}
      {!isBin && (
        <form className="flex items-end gap-2" onSubmit={(e) => {
          e.preventDefault();
          if (earlier === max) act('completed', 'done');
          else act('completed', 'done', {}, parseDay(earlier) + 12 * 3_600_000);
        }}>
          <div className="flex-1"><Field label="Done on an earlier day">
            <input className="field" type="date" required max={max} value={earlier} onChange={(e) => setEarlier(e.target.value)} />
          </Field></div>
          <button className="btn-quiet">Log it</button>
        </form>
      )}
      <section>
        <h3 className="font-semibold">History</h3>
        {history.length === 0 ? <p className="text-soft">Nothing logged yet.</p> : (
          <ul className="text-soft">
            {history.slice(0, 6).map((e) => (
              <li key={e.id}>
                {new Date(e.occurredAt).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
                {', '}{agoText(e.occurredAt, home.at)}{e.type === 'skipped' ? ' (skipped)' : e.payload.light === true ? ' (quickly)' : ''}
              </li>
            ))}
          </ul>
        )}
      </section>
      <button className="btn-quiet" onClick={() => open({ kind: 'labels', id })}>QR code</button>
      <button className="btn-quiet" onClick={() => open(
        isBin ? { kind: 'bins' } : t.plantId ? { kind: 'plant', id: t.plantId } : { kind: 'chore', id, roomId: null })}>
        {isBin ? 'Bins and pickup dates' : t.plantId ? 'Edit plant' : 'Edit chore'}
      </button>
    </Sheet>
  );
}

export function ChoreSheet({ id, roomId }: { id: string | null; roomId: string | null }) {
  const { home, close } = useApp();
  const old = home.tasks.find((x) => x.t.id === id)?.t;
  const [f, setF] = useState(() => ({
    title: old?.title ?? '', roomId: old ? old.roomId : roomId, effort: old?.effort ?? ('S' as Trackable['effort']),
    asNeeded: old?.scheduleType === 'as_needed', days: String(old?.intervalDays ?? 7), notes: old?.notes ?? '', laundryTypeId: old?.laundryTypeId ?? null,
  }));
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) return;
    const values: Pick<Trackable, 'title'> & Partial<Trackable> = {
      title: f.title.trim(), roomId: f.roomId, effort: f.effort, notes: f.notes.trim(),
      laundryTypeId: f.laundryTypeId,
      scheduleType: f.asNeeded ? 'as_needed' : 'interval', intervalDays: f.asNeeded ? null : Number(f.days),
    };
    void write(saveTask(old ? changed(old, values) : newTask(values)));
    close();
  };
  return (
    <Sheet title={old ? 'Edit chore' : 'Add a chore'} onClose={close}>
      <form className="grid gap-4" onSubmit={submit}>
        <Field label="Name"><input className="field" required maxLength={200} value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field label="Room"><RoomSelect rooms={home.rooms} value={f.roomId} onChange={(v) => set({ roomId: v })} /></Field>
        <Check label="Only as needed, without a schedule" checked={f.asNeeded} onChange={(v) => set({ asNeeded: v })} />
        <div className="grid grid-cols-2 gap-3">
          {!f.asNeeded && (
            <Field label="Every (days)">
              <input className="field" type="number" inputMode="numeric" min={1} max={3650} step={1} required value={f.days} onChange={(e) => set({ days: e.target.value })} />
            </Field>
          )}
          <Field label="Effort">
            <select className="field" value={f.effort} onChange={(e) => set({ effort: e.target.value as Trackable['effort'] })}>
              <option value="S">About 5 min</option><option value="M">About 15 min</option><option value="L">45 min or more</option>
            </select>
          </Field>
        </div>
        {home.laundryTypes.length > 0 && (
          <Field label="Adds to the hamper">
            <select className="field" value={f.laundryTypeId ?? ''} onChange={(e) => set({ laundryTypeId: e.target.value || null })}>
              <option value="">Nothing</option>{home.laundryTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="Notes"><textarea className="field" rows={2} maxLength={2000} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
        <button className="btn">{old ? 'Save' : 'Add chore'}</button>
        {old && (
          <button type="button" className="min-h-11 text-amber" onClick={() => {
            if (confirm(`Remove "${old.title}"? You keep the XP you earned.`)) { void write(saveTask(removed(old))); close(); }
          }}>Remove chore</button>
        )}
      </form>
    </Sheet>
  );
}

export function RoomSheet({ id }: { id: string | null }) {
  const { home, close, showRoom } = useApp();
  const old = home.rooms.find((r) => r.id === id);
  const [template, setTemplate] = useState<RoomTemplate | null>(old ? emptyRoom : null);
  const [name, setName] = useState(old?.name ?? '');
  const [skip, setSkip] = useState<ReadonlySet<string>>(new Set());

  if (!template) {
    const taken = new Set(home.rooms.map((r) => r.name));
    return (
      <Sheet title="Add a room" onClose={close}>
        <div className="grid grid-cols-2 gap-2">
          {[...roomTemplates.filter((t) => !taken.has(t.name)), emptyRoom].map((t) => (
            <button key={t.name} className="btn-quiet text-left" onClick={() => { setTemplate(t); setName(t.name); }}>
              <span aria-hidden>{t.icon}</span> {t.name || 'Something else'}
            </button>
          ))}
        </div>
      </Sheet>
    );
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (old) {
      void write(saveRoom(changed(old, { name: name.trim() })));
      return close();
    }
    const room = { ...newRow(), name: name.trim(), icon: template.icon, sort: (home.rooms.at(-1)?.sort ?? 0) + 1 };
    const picked = template.chores.filter((c) => !skip.has(c.title)).sort((a, b) => (a.days ?? 0) - (b.days ?? 0));
    const start = startOfDay(now());
    void write(saveRoom(room), ...picked.map((c, i) => saveTask(newTask({
      title: c.title, effort: c.effort, laundryTypeId: typeForChore(c.title, home.laundryTypes), roomId: room.id,
      scheduleType: c.days === null ? 'as_needed' : 'interval', intervalDays: c.days,
      // Spread over the first two weeks, so a new room doesn't mean a long list today
      firstDueAt: addDays(start, Math.floor((Math.min(c.days ?? 0, 14) * i) / picked.length)),
    }))));
    close();
    showRoom(room.id);
  };
  return (
    <Sheet title={old ? 'Edit room' : template.name ? `Add ${template.name.toLowerCase()}` : 'Add a room'} onClose={close}>
      <form className="grid gap-4" onSubmit={submit}>
        <Field label="Name"><input className="field" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {template.chores.length > 0 && (
          <fieldset>
            <legend className="font-semibold">Chores to start with</legend>
            {template.chores.map((c) => (
              <Check key={c.title} checked={!skip.has(c.title)}
                label={<span className="flex justify-between gap-3"><span>{c.title}</span><span className="text-soft">{c.days === null ? 'as needed' : `every ${c.days} days`}</span></span>}
                onChange={(v) => { const next = new Set(skip); if (v) next.delete(c.title); else next.add(c.title); setSkip(next); }} />
            ))}
            <p className="mt-1 text-sm text-soft">They are spread over the next two weeks. You can change each one later.</p>
          </fieldset>
        )}
        <button className="btn">{old ? 'Save' : 'Add room'}</button>
        {old && (
          <button type="button" className="min-h-11 text-amber" onClick={() => {
            if (!confirm(`Remove "${old.name}"? Its chores and plants stay, without a room.`)) return;
            void write(saveRoom(removed(old)));
            close();
            showRoom(null);
          }}>Remove room</button>
        )}
      </form>
    </Sheet>
  );
}
