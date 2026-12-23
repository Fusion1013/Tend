import { useEffect, useState } from 'react';
import { keyId, planQuickClean } from '@tend/core';
import { newEvent } from '../db/db.ts';
import { useApp, type Task } from '../home.ts';
import { Check, Sheet, useWakeLock } from '../ui.tsx';

/** "I have 15 minutes": the due chores that matter most and fit in the time. */
export function QuickCleanSheet() {
  const { home, close, log } = useApp();
  const [minutes, setMinutes] = useState(15);
  const [run, setRun] = useState<{ tasks: Task[]; endsAt: number } | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [time, setTime] = useState(Date.now);
  useWakeLock(run !== null);
  useEffect(() => {
    if (!run) return;
    const t = setInterval(() => setTime(Date.now()), 1000);
    return () => clearInterval(t);
  }, [run]);

  if (!run) {
    const plan = planQuickClean(home.tasks, minutes);
    return (
      <Sheet title="Quick clean" onClose={close}>
        <div role="group" aria-label="How much time?" className="flex gap-2">
          {[15, 30, 60].map((m) => <button key={m} className="chip flex-1" aria-pressed={minutes === m} onClick={() => setMinutes(m)}>{m} min</button>)}
        </div>
        {plan.length > 0 ? <ul className="card divide-y divide-line px-4">{plan.map((x) => <li key={x.t.id} className="py-3">{x.title}{x.room && <span className="text-soft">, {x.room.name}</span>}</li>)}</ul>
          : <p className="text-soft">Nothing that is due fits in {minutes} minutes.</p>}
        <button className="btn" disabled={plan.length === 0} onClick={() => { const at = Date.now(); setTime(at); setRun({ tasks: plan, endsAt: at + minutes * 60_000 }); }}>Start</button>
      </Sheet>
    );
  }
  const left = Math.max(0, Math.ceil((run.endsAt - time) / 1000));
  const all = run.tasks.every((x) => ticked.has(x.t.id));
  const finish = () => {
    log([
      ...run.tasks.filter((x) => ticked.has(x.t.id)).map((x) => newEvent(x.t.id, 'completed')),
      ...(all ? [newEvent(keyId('home'), 'powered', { minutes }, undefined, 'home')] : []),
    ], 'Quick clean done');
    close();
  };
  return (
    <Sheet title="Quick clean" onClose={close} confirmClose={ticked.size > 0 && 'Close without saving what you ticked?'}>
      <p className="text-center text-4xl font-semibold tabular-nums" role="timer">{left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Time is up'}</p>
      <div>
        {run.tasks.map((x) => (
          <Check key={x.t.id} label={x.title} checked={ticked.has(x.t.id)}
            onChange={(v) => { const next = new Set(ticked); if (v) next.add(x.t.id); else next.delete(x.t.id); setTicked(next); }} />
        ))}
      </div>
      <button className="btn" disabled={ticked.size === 0} onClick={finish}>Finish</button>
      {!all && <p className="text-sm text-soft">Finish everything for a small bonus. Stopping early is fine too.</p>}
    </Sheet>
  );
}
