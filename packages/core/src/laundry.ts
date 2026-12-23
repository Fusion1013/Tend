import type { LaundryLoad, LaundryType, TendEvent } from '@tend/schema';

export const FORGOTTEN_MS = 45 * 60_000;
/** `wet` and `dry` follow from the clock: the timer ended, but nobody has moved the load yet. */
export type LoadPhase = 'waiting' | 'washing' | 'wet' | 'drying' | 'dry' | 'done';
export function loadPhase(l: LaundryLoad, now: number): LoadPhase {
  if (l.state === 'washing' && (l.washEndsAt ?? 0) <= now) return 'wet';
  if (l.state === 'drying' && (l.dryEndsAt ?? 0) <= now) return 'dry';
  return l.state;
}
type Step = { patch: Partial<LaundryLoad>; event: Pick<TendEvent, 'type' | 'payload'> };

export const startLoad = (l: LaundryLoad, washMin: number, now: number): Step => ({
  patch: { state: 'washing', startedAt: now, washEndsAt: now + washMin * 60_000 },
  event: { type: 'load_started', payload: { typeId: l.typeId } },
});
export const dryLoad = (l: LaundryLoad, type: Pick<LaundryType, 'dryMin'>, now: number): Step => ({
  patch: { state: 'drying', washEndsAt: Math.min(l.washEndsAt ?? now, now), dryStartedAt: now, dryEndsAt: now + type.dryMin * 60_000 },
  event: { type: 'load_moved', payload: { typeId: l.typeId } },
});
export const finishLoad = (l: LaundryLoad, now: number): Step => ({
  patch: { state: 'done', doneAt: now },
  event: {
    type: 'load_done',
    // Every step logged, and it never sat wet for long
    payload: { typeId: l.typeId, full: l.washEndsAt !== null && l.dryStartedAt !== null && l.dryStartedAt - l.washEndsAt <= FORGOTTEN_MS },
  },
});
