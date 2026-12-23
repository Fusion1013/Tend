import { useState, type FormEvent } from 'react';
import { GROWING, REPOTTING, WINTER, refillDays, species } from '@tend/content';
import { addDays, isWatering, startOfDay } from '@tend/core';
import type { Trackable } from '@tend/schema';
import { changed, logEvents, newEvent, newRow, newTask, now, removed, savePlant, saveTask, write } from '../db/db.ts';
import { useApp, type Task } from '../home.ts';
import { Check, Field, FreshnessBar, RoomSelect, Sheet } from '../ui.tsx';
import { TaskList, dueText } from './TaskRow.tsx';

export function Plants() {
  const { home, open } = useApp();
  const rows = home.plants.map((p) => ({ p, water: home.tasks.find((x) => x.plant?.id === p.id && isWatering(x.t.kind)) }));
  const other = home.tasks.filter((x) => x.plant && !isWatering(x.t.kind) && x.s.isDue);
  const thirsty = rows.filter((r) => r.water?.s.isDue).length;
  return (
    <main className="grid gap-4">
      <h1 className="text-2xl font-semibold">Plants</h1>
      {thirsty > 0 && <button className="btn" onClick={() => open({ kind: 'round' })}>Start watering round ({thirsty})</button>}
      {rows.length > 0 ? (
        <ul className="card divide-y divide-line overflow-hidden">
          {rows.map(({ p, water }) => (
            <li key={p.id}>
              <button className="flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left" onClick={() => open({ kind: 'plant', id: p.id })}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{p.name}</span>
                  <span className="block text-sm text-soft">
                    {water && dueText(water, home.at).replace(/^Done/, water.t.kind === 'refill' ? 'Refilled' : 'Watered').replace('Not done yet', 'New')}
                  </span>
                </span>
                <FreshnessBar value={water?.s.freshness ?? null} />
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="text-soft">Add your plants and Tend reminds you when they need water. Each one is worth 20 XP.</p>}
      <button className="btn-quiet" onClick={() => open({ kind: 'plant', id: null })}>Add a plant</button>
      {other.length > 0 && <section><h2 className="mb-2 font-semibold">Also due</h2><TaskList tasks={other} /></section>}
    </main>
  );
}

/** Every thirsty plant, room by room, plus those due in the next two days. */
export function RoundSheet() {
  const { home, close, log } = useApp();
  // Fixed when the round opens, so plants stay in place while they are ticked off
  const [ids] = useState(() => {
    const soon = addDays(startOfDay(home.at), 3);
    return home.tasks.filter((x) => isWatering(x.t.kind) && (x.s.isDue || (x.s.nextDueAt ?? Infinity) < soon))
      .map((x) => ({ id: x.t.id, due: x.s.isDue }));
  });
  const [done, setDone] = useState<Record<string, string>>({}); // trackable id -> event id
  const roomOrder = (x: Task) => (x.room ? home.rooms.indexOf(x.room) : Infinity);
  const pick = (due: boolean) => ids.filter((i) => i.due === due)
    .flatMap((i) => home.tasks.find((x) => x.t.id === i.id) ?? []).sort((a, b) => roomOrder(a) - roomOrder(b));
  const due = pick(true);
  const extra = pick(false);
  const left = due.filter((x) => !done[x.t.id]);

  const toggle = (x: Task) => {
    const eventId = done[x.t.id];
    const event = eventId ? newEvent(x.t.id, 'undone', { eventId }) : newEvent(x.t.id, 'completed');
    void logEvents([event]);
    const next = { ...done };
    if (eventId) delete next[x.t.id];
    else next[x.t.id] = event.id;
    setDone(next);
  };
  const rows = (list: Task[]) => (
    <ul className="card divide-y divide-line px-4">
      {list.map((x) => (
        <li key={x.t.id}>
          <Check checked={Boolean(done[x.t.id])} onChange={() => toggle(x)} label={
            <span className="block py-2">
              {x.plant!.name}
              <span className="block text-sm text-soft">{[x.room?.name, x.t.kind === 'refill' && 'refill the reservoir'].filter(Boolean).join(', ')}</span>
            </span>} />
        </li>
      ))}
    </ul>
  );
  return (
    <Sheet title="Watering round" onClose={close}>
      {due.length > 0 ? rows(due) : <p className="text-soft">Nobody is thirsty.</p>}
      {extra.length > 0 && <><h3 className="font-semibold">While you're at it</h3>{rows(extra)}</>}
      {left.length > 0
        ? <button className="btn" onClick={() => {
            log(left.map((x) => newEvent(x.t.id, 'completed')), left.length === 1 ? `${left[0]!.plant!.name} watered` : `${left.length} plants watered`);
            close();
          }}>{left.length === due.length ? 'All done' : left.length === 1 ? 'Mark the last one done' : `Mark the other ${left.length} done`}</button>
        : <button className="btn" onClick={close}>Finish</button>}
    </Sheet>
  );
}

export function PlantSheet({ id }: { id: string | null }) {
  const { home, close, log } = useApp();
  const old = home.plants.find((p) => p.id === id);
  const tasks = home.tasks.filter((x) => x.plant && x.plant.id === id).map((x) => x.t);
  const waterTask = tasks.find((t) => isWatering(t.kind));
  const feedTask = tasks.find((t) => t.kind === 'fertilize');
  const repotTask = tasks.find((t) => t.kind === 'repot');
  const [f, setF] = useState(() => ({
    speciesId: old?.speciesId ?? '', name: old?.name ?? '', roomId: old?.roomId ?? null,
    self: old?.potType === 'self_watering', days: String(waterTask?.intervalDays ?? 7),
    ago: 'unknown', feed: old ? Boolean(feedTask) : true, repot: old ? Boolean(repotTask) : true, notes: old?.notes ?? '',
  }));
  const kind = species.find((s) => s.id === f.speciesId);
  const winter = kind?.winter ?? 1.5;
  const set = (patch: Partial<typeof f>) => setF((prev) => ({ ...prev, ...patch }));
  /** Species and pot type decide the suggested interval. */
  const suggest = (speciesId: string, self: boolean) => {
    const days = species.find((s) => s.id === speciesId)?.waterDays ?? 7;
    return String(self ? refillDays(days) : days);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = f.name.trim() || kind?.name;
    if (!name) return;
    const values = { name, speciesId: f.speciesId || null, roomId: f.roomId, potType: f.self ? 'self_watering' as const : 'normal' as const, notes: f.notes.trim() };
    const plant = old ? changed(old, values) : { ...newRow(), ...values };
    const today = startOfDay(now());
    const days = Number(f.days);
    const seasonal = { months: WINTER, multiplier: winter };
    const factor = WINTER.includes(new Date(today).getMonth() + 1) ? winter : 1;

    const save = (task: Trackable | undefined, patch: Partial<Trackable>, first: number) => saveTask(task
      ? changed(task, patch)
      : newTask({ module: 'plants', plantId: plant.id, title: 'Plant care', firstDueAt: first, ...patch }));
    const ops = [
      savePlant(plant),
      save(waterTask, { kind: f.self ? 'refill' : 'watering', intervalDays: days, seasonal },
        f.ago === 'unknown' ? today : addDays(today, Math.max(0, Math.round(days * factor) - Number(f.ago)))),
    ];
    if (f.feed) ops.push(save(feedTask, { kind: 'fertilize', intervalDays: kind?.fertilizeDays ?? 30, activeMonths: GROWING }, addDays(today, 14)));
    else if (feedTask) ops.push(saveTask(removed(feedTask)));
    if (f.repot) ops.push(save(repotTask, { kind: 'repot', intervalDays: 730, activeMonths: REPOTTING, effort: 'M' }, addDays(today, 365)));
    else if (repotTask) ops.push(saveTask(removed(repotTask)));
    void write(...ops).then(() => { if (!old) log([newEvent(plant.id, 'created', {}, undefined, 'plant')], `${name} added`); });
    close();
  };

  return (
    <Sheet title={old ? old.name : 'Add a plant'} onClose={close}>
      <form className="grid gap-4" onSubmit={submit}>
        <Field label="Kind of plant">
          <select className="field" value={f.speciesId} onChange={(e) => set({ speciesId: e.target.value, days: suggest(e.target.value, f.self) })}>
            <option value="">Something else</option>
            {species.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.latin})</option>)}
          </select>
        </Field>
        {kind?.toxicToPets && <p className="text-sm text-amber">Toxic to cats and dogs if they chew on it.</p>}
        <Field label="Name"><input className="field" required={!kind} maxLength={100} placeholder={kind?.name} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Room"><RoomSelect rooms={home.rooms} value={f.roomId} onChange={(roomId) => set({ roomId })} /></Field>
        <Check label="Self-watering pot" checked={f.self} onChange={(self) => set({ self, days: suggest(f.speciesId, self) })} />
        <Field label={f.self ? 'Refill the reservoir every (days)' : 'Water every (days)'} hint={`From October to March: every ${Math.round(Number(f.days) * winter)} days`}>
          <input className="field" type="number" inputMode="numeric" min={1} max={365} step={1} required value={f.days} onChange={(e) => set({ days: e.target.value })} />
        </Field>
        {!old && (
          <Field label={f.self ? 'Last refilled' : 'Last watered'}>
            <select className="field" value={f.ago} onChange={(e) => set({ ago: e.target.value })}>
              <option value="unknown">I don't know</option><option value="0">Today</option><option value="1">Yesterday</option>
              <option value="3">About 3 days ago</option><option value="7">About a week ago</option>
            </select>
          </Field>
        )}
        <div>
          <Check label="Remind me to fertilize (April to August)" checked={f.feed} onChange={(feed) => set({ feed })} />
          <Check label="Remind me to repot every 2 years (spring)" checked={f.repot} onChange={(repot) => set({ repot })} />
        </div>
        <Field label="Notes"><textarea className="field" rows={2} maxLength={2000} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
        <button className="btn">{old ? 'Save' : 'Add plant'}</button>
        {old && (
          <button type="button" className="min-h-11 text-amber" onClick={() => {
            if (confirm(`Remove "${old.name}"? You keep the XP you earned.`)) { void write(savePlant(removed(old)), ...tasks.map((t) => saveTask(removed(t)))); close(); }
          }}>Remove plant</button>
        )}
      </form>
      {tasks.length > 0 && <section><h3 className="mb-2 font-semibold">Care</h3><TaskList tasks={home.tasks.filter((x) => x.t.plantId === id)} /></section>}
    </Sheet>
  );
}
