import { useState, type FormEvent } from 'react';
import { addDays, dayKey, everyWeeks, parseDay, startOfDay } from '@tend/core';
import type { Trackable } from '@tend/schema';
import { changed, newTask, removed, saveTask, write } from '../db/db.ts';
import { useApp } from '../home.ts';
import { Field, Sheet } from '../ui.tsx';

const COLORS = { green: '#5c8a63', brown: '#8d6a4a', blue: '#5480a8', yellow: '#c79a35', grey: '#7d827e', red: '#b0645c' };
const colorOf = (b: Trackable) => COLORS[b.color as keyof typeof COLORS] ?? COLORS.green;
const Dot = ({ color }: { color: string }) => <span aria-hidden className="inline-block size-3 shrink-0 rounded-full ring-1 ring-card" style={{ background: color }} />;

export function BinsSheet() {
  const { home, close } = useApp();
  const bins = home.tasks.filter((x) => x.t.scheduleType === 'calendar').map((x) => x.t).sort((a, b) => a.createdAt - b.createdAt);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [name, setName] = useState('');
  const [color, setColor] = useState<keyof typeof COLORS>('green');
  const [month, setMonth] = useState(() => new Date(new Date(home.at).getFullYear(), new Date(home.at).getMonth(), 1));
  const [from, setFrom] = useState('');
  const [weeks, setWeeks] = useState('2');
  const today = dayKey(home.at);
  const selected = bins.filter((b) => !off.has(b.id));

  const setDates = (list: Trackable[], update: (dates: Set<string>) => void) => write(...list.map((b) => {
    const dates = new Set(b.dates);
    update(dates);
    const yearAgo = dayKey(addDays(home.at, -365));
    return saveTask(changed(b, { dates: [...dates].filter((d) => d >= yearAgo).sort().slice(0, 400) }));
  }));
  const addBin = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    void write(saveTask(newTask({ title: name.trim(), kind: 'trash', scheduleType: 'calendar', intervalDays: null, dates: [], color })));
    setName('');
    setColor((c) => { const k = Object.keys(COLORS) as (keyof typeof COLORS)[]; return k[(k.indexOf(c) + 1) % k.length]!; });
  };
  const toggleDay = (day: string) => {
    const all = selected.every((b) => b.dates?.includes(day));
    void setDates(selected, (d) => { if (all) d.delete(day); else d.add(day); });
  };

  // Monday first
  const first = addDays(month.getTime(), -((month.getDay() + 6) % 7));
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = Math.ceil((((month.getDay() + 6) % 7) + daysInMonth) / 7) * 7;
  const move = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));

  return (
    <Sheet title="Bins and pickup dates" onClose={close}>
      {bins.length > 0 && (
        <ul className="card divide-y divide-line px-4">
          {bins.map((b) => (
            <li key={b.id} className="flex min-h-12 items-center gap-3">
              <Dot color={colorOf(b)} /><span className="min-w-0 flex-1 truncate">{b.title}</span>
              <button aria-label={`Remove ${b.title}`} className="min-h-11 px-2 text-sm text-soft"
                onClick={() => { if (confirm(`Remove "${b.title}" and its dates?`)) void write(saveTask(removed(b))); }}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <form className="grid gap-3" onSubmit={addBin}>
        <Field label="Add a bin"><input className="field" required maxLength={100} placeholder="Residual waste" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="flex items-center gap-1">
          {(Object.keys(COLORS) as (keyof typeof COLORS)[]).map((c) => (
            <button key={c} type="button" aria-label={c} aria-pressed={color === c} onClick={() => setColor(c)} className="grid size-11 place-items-center">
              <span className={`size-6 rounded-full ${color === c ? 'ring-2 ring-ink ring-offset-2 ring-offset-bg' : ''}`} style={{ background: COLORS[c] }} />
            </button>
          ))}
          <button className="btn-quiet ml-auto">Add</button>
        </div>
      </form>

      {bins.length > 0 && (
        <section className="grid gap-3">
          <h3 className="font-semibold">Pickup days</h3>
          {bins.length > 1 && (
            <div role="group" aria-label="Bins to change" className="flex flex-wrap gap-2">
              {bins.map((b) => (
                <button key={b.id} className="chip flex items-center gap-2" aria-pressed={!off.has(b.id)}
                  onClick={() => { const next = new Set(off); if (off.has(b.id)) next.delete(b.id); else next.add(b.id); setOff(next); }}>
                  <Dot color={colorOf(b)} />{b.title}
                </button>
              ))}
            </div>
          )}
          <p className="text-sm text-soft">{selected.length === 0 ? 'Choose a bin first.' : `Tap a day to add or remove a pickup${bins.length > 1 ? ' for the chosen bins' : ''}.`}</p>
          <div className="card p-3">
            <div className="flex items-center justify-between">
              <button className="size-11" aria-label="Previous month" onClick={() => move(-1)}>‹</button>
              <span aria-live="polite" className="font-medium">{month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</span>
              <button className="size-11" aria-label="Next month" onClick={() => move(1)}>›</button>
            </div>
            <div className="grid grid-cols-7 text-center">
              {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => <span key={d} aria-hidden className="py-1 text-xs text-soft">{d}</span>)}
              {Array.from({ length: cells }, (_, i) => {
                const t = addDays(first, i);
                const day = dayKey(t);
                if (new Date(t).getMonth() !== month.getMonth()) return <span key={day} />;
                const here = bins.filter((b) => b.dates?.includes(day));
                return (
                  <button key={day} disabled={day < today || selected.length === 0} onClick={() => toggleDay(day)} aria-pressed={here.length > 0}
                    aria-label={`${new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}${here.length ? `: ${here.map((b) => b.title).join(', ')}` : ''}`}
                    className={`grid h-12 content-center justify-items-center gap-1 rounded-lg disabled:opacity-40 ${here.length ? 'bg-leaf/15 font-semibold' : ''} ${day === today ? 'ring-1 ring-leaf' : ''}`}>
                    {new Date(t).getDate()}
                    <span className="flex h-2 gap-0.5">{here.map((b) => <span key={b.id} className="size-2 rounded-full" style={{ background: colorOf(b) }} />)}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <form className="grid gap-3" onSubmit={(e) => {
            e.preventDefault();
            void setDates(selected, (d) => everyWeeks(from, Number(weeks)).forEach((x) => d.add(x)));
            setMonth(new Date(parseDay(from.slice(0, 8) + '01')));
          }}>
            <h4 className="font-medium">Or fill in a year at once</h4>
            <div className="grid grid-cols-2 gap-3">
              <Field label="First pickup"><input className="field" type="date" required min={dayKey(startOfDay(home.at))} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="Repeats">
                <select className="field" value={weeks} onChange={(e) => setWeeks(e.target.value)}>
                  {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n === 1 ? 'Every week' : `Every ${n} weeks`}</option>)}
                </select>
              </Field>
            </div>
            <button className="btn-quiet" disabled={selected.length === 0}>Fill in dates</button>
            {selected.some((b) => b.dates?.some((d) => d >= today)) && (
              <button type="button" className="min-h-11 text-amber" onClick={() => {
                if (confirm(`Clear all coming pickup dates for ${selected.map((b) => b.title).join(', ')}?`)) {
                  void setDates(selected, (d) => { for (const x of [...d]) if (x >= today) d.delete(x); });
                }
              }}>Clear coming dates</button>
            )}
          </form>
        </section>
      )}
    </Sheet>
  );
}
