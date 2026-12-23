import { dryLoad, finishLoad, loadPhase, startLoad, type LoadPhase } from '@tend/core';
import type { LaundryLoad, LaundryType, Op, TendEvent, Trackable } from '@tend/schema';
import { changed, newEvent, newRow, now, saveLoad, saveType } from './db/db.ts';
import type { AppContext, Home } from './home.ts';

export type Load = { l: LaundryLoad; type: LaundryType | undefined; name: string; phase: LoadPhase };
export const loadsOf = (home: Home): Load[] => home.loads.map((l) => {
  const type = home.laundryTypes.find((t) => t.id === l.typeId);
  return { l, type, name: type?.name ?? 'Laundry', phase: loadPhase(l, home.at) };
});

export const newLoad = (typeId: string): LaundryLoad =>
  ({ ...newRow(), typeId, state: 'waiting', startedAt: null, washEndsAt: null, dryStartedAt: null, dryEndsAt: null, doneAt: null });

/** Finishing "Change sheets" puts sheets in the hamper, unless some are waiting already. */
export function hamperOps(home: Home, events: readonly TendEvent[]): Op[] {
  const types = new Set(events.filter((e) => e.type === 'completed').flatMap((e) => home.tasks.find((x) => x.t.id === e.subjectId)?.t.laundryTypeId ?? []));
  return [...types].filter((id) => home.laundryTypes.some((t) => t.id === id) && !home.loads.some((l) => l.typeId === id && l.state === 'waiting'))
    .map((id) => saveLoad(newLoad(id)));
}

/** The laundry type that belongs to a chore, by its name. */
export const typeForChore = (title: string, types: readonly LaundryType[]): string | null => {
  const word = /\b(?:change|byta?) (?:the )?(?:sheets|lakan)\b/i.test(title) ? /sheet|lakan/i : /\b(?:change|byta?) (?:the )?(?:towels|handdukar)\b/i.test(title) ? /towel|handduk/i : null;
  return (word && types.find((t) => word.test(t.name))?.id) ?? null;
};
export const linkChores = (tasks: readonly { t: Trackable }[], types: readonly LaundryType[]): Trackable[] =>
  tasks.flatMap(({ t }) => { const id = t.laundryTypeId ? null : typeForChore(t.title, types); return id ? [changed(t, { laundryTypeId: id })] : []; });

function step(app: AppContext, x: Load, { patch, event }: ReturnType<typeof finishLoad>, text: string, ops: Op[] = []) {
  app.log([newEvent(x.l.id, event.type, event.payload, undefined, 'laundry')], text, [saveLoad(changed(x.l, patch)), ...ops]);
  app.close(); // an open sheet would cover the Undo button
}

export function start(app: AppContext, x: Load, washMin: number) {
  // Next time this type starts with the same time
  const ops = x.type && x.type.washMin !== washMin ? [saveType(changed(x.type, { washMin }))] : [];
  step(app, x, startLoad(x.l, washMin, now()), `${x.name}: washing`, ops);
}
export const dry = (app: AppContext, x: Load) =>
  step(app, x, dryLoad(x.l, { dryMin: x.type?.dryMin ?? 24 * 60 }, now()), `${x.name}: ${x.type?.drying === 'dryer' ? 'in the dryer' : 'hung up'}`);
export const putAway = (app: AppContext, x: Load) => step(app, x, finishLoad(x.l, now()), `${x.name}: put away`);
