import { useRef, useState, type PointerEvent } from 'react';
import { dayDiff, parseDay } from '@tend/core';
import { newEvent } from '../db/db.ts';
import { useApp, type Task } from '../home.ts';
import { FreshnessBar } from '../ui.tsx';

export function agoText(t: number, at: number): string {
  const d = dayDiff(at, t);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
}
export function inText(t: number, at: number): string {
  const d = dayDiff(t, at);
  return d <= 0 ? 'today' : d === 1 ? 'tomorrow' : d < 60 ? `in ${d} days` : `in ${new Date(t).toLocaleDateString('en-GB', { month: 'long' })}`;
}
export function dueText({ t, s }: Task, at: number): string {
  if (s.pickup) return `${s.isDue ? 'Collected' : 'Next pickup'} ${pickupText(s.pickup, at)}`;
  const last = s.lastDoneAt === null ? 'Not done yet' : `Done ${agoText(s.lastDoneAt, at)}`;
  if (s.nextDueAt === null) return t.scheduleType === 'as_needed' ? last : 'No pickup dates';
  if (s.isDue) return s.lastDoneAt !== null && dayDiff(at, s.nextDueAt) > 0 ? `${last}, a bit overdue` : `${last}, due today`;
  return `${last}, due ${inText(s.nextDueAt, at)}`;
}
export function pickupText(day: string, at: number): string {
  const t = parseDay(day);
  const d = dayDiff(t, at);
  return d === 0 ? 'today' : d === 1 ? 'tomorrow'
    : new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

const SWIPE = 80;

/** Tap the circle or swipe right to finish. Swipe left or tap the text for everything else. */
export function TaskRow({ task }: { task: Task }) {
  const { home, open, log } = useApp();
  const [checked, setChecked] = useState(false);
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number; active: boolean } | null>(null);
  const swiped = useRef(false);

  const complete = () => {
    if (checked) return;
    setChecked(true);
    setTimeout(() => {
      log([newEvent(task.t.id, 'completed')], `${task.title}: done`);
      setChecked(false);
    }, 250);
  };
  const onPointerDown = (e: PointerEvent) => {
    swiped.current = false;
    if (e.pointerType === 'touch') start.current = { x: e.clientX, y: e.clientY, active: false };
  };
  const onPointerMove = (e: PointerEvent) => {
    const s = start.current;
    if (!s) return;
    const x = e.clientX - s.x;
    if (!s.active && Math.abs(x) > 12 && Math.abs(x) > Math.abs(e.clientY - s.y)) {
      s.active = true;
      swiped.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (s.active) setDx(Math.max(-120, Math.min(120, x)));
  };
  const onPointerEnd = (e: PointerEvent) => {
    if (start.current?.active && e.type === 'pointerup') {
      if (dx > SWIPE) complete();
      if (dx < -SWIPE) open({ kind: 'task', id: task.t.id });
    }
    start.current = null;
    setDx(0);
  };

  return (
    <li className="relative overflow-hidden">
      {dx !== 0 && (
        <span aria-hidden className={`absolute inset-0 flex items-center px-4 text-sm font-medium text-leaf ${dx > 0 ? '' : 'justify-end'}`}>
          {dx > 0 ? 'Done' : 'Later'}
        </span>
      )}
      <div className={`flex touch-pan-y items-center bg-card ${dx === 0 ? 'transition-transform' : ''}`}
        style={{ transform: `translateX(${dx}px)` }}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
        onClickCapture={(e) => { if (swiped.current) { e.stopPropagation(); swiped.current = false; } }}>
        {task.t.scheduleType !== 'calendar' || task.s.isDue ? (
          <button aria-label={`Mark ${task.title} done`} onClick={complete} className="grid h-16 w-14 shrink-0 place-items-center">
            <span className={`grid size-7 place-items-center rounded-full border-2 border-leaf transition-colors duration-200 ${checked ? 'bg-leaf' : 'hover:bg-leaf/20'}`}>
              <svg viewBox="0 0 16 16" className={`size-4 fill-none stroke-onleaf stroke-2 transition-opacity duration-200 ${checked ? '' : 'opacity-0'}`}><path d="m3 8.5 3.2 3L13 4.8" /></svg>
            </span>
          </button>
        ) : <span className="w-4" />}
        <button onClick={() => open({ kind: 'task', id: task.t.id })} className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-2 pr-4 text-left">
          <span className="min-w-0 flex-1">
            <span className="block truncate">{task.title}</span>
            <span className="block text-sm text-soft">{dueText(task, home.at)}</span>
          </span>
          <FreshnessBar value={task.s.freshness} />
        </button>
      </div>
    </li>
  );
}
export const TaskList = ({ tasks }: { tasks: Task[] }) => (
  <ul className="card divide-y divide-line overflow-hidden">{tasks.map((x) => <TaskRow key={x.t.id} task={x} />)}</ul>
);
