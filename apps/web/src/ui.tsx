import { useEffect, useRef, type ReactNode } from 'react';

/** A panel from the bottom of the screen. Escape, the backdrop and Close all close it. */
export function Sheet({ title, onClose, confirmClose, children }: {
  title: string; onClose: () => void; /** Asked before closing, to protect typed text */ confirmClose?: string | false; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  const tryClose = () => { if (!confirmClose || confirm(confirmClose)) ref.current?.close(); };
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose}
      onCancel={(e) => { if (e.target === ref.current && confirmClose && !confirm(confirmClose)) e.preventDefault(); }}
      onClick={(e) => { if (e.target === ref.current) tryClose(); }}
      className="mx-auto mt-auto mb-0 max-h-[88dvh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-3xl bg-bg text-ink backdrop:bg-black/40 sm:mb-auto sm:rounded-3xl">
      <div className="grid gap-4 p-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">{title}</h2>
          <button type="button" className="min-h-11 shrink-0 px-2 text-soft" onClick={tryClose}>Close</button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function FreshnessBar({ value }: { value: number | null }) {
  if (value === null) return null;
  return (
    <div aria-hidden className="h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-line">
      <div className={`h-full rounded-full transition-[width] duration-300 ${value < 0.4 ? 'bg-amber' : 'bg-leaf'}`}
        style={{ width: `${Math.max(8, value * 100)}%` }} />
    </div>
  );
}

export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="grid gap-1">{label}{children}{hint && <span className="text-sm text-soft">{hint}</span>}</label>
);
export const Check = ({ label, checked, onChange }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void }) => (
  <label className="flex min-h-11 cursor-pointer items-center gap-3">
    <input type="checkbox" className="size-5 shrink-0 accent-leaf" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    <span className="flex-1">{label}</span>
  </label>
);
export const RoomSelect = ({ rooms, value, onChange }: {
  rooms: { id: string; name: string }[]; value: string | null; onChange: (id: string | null) => void;
}) => (
  <select className="field" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
    <option value="">No room</option>
    {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
  </select>
);

/** Keeps the screen on while the component is shown. */
export function useWakeLock(active = true) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let ended = false;
    const take = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock.request('screen').then((l) => { if (ended) void l.release(); else lock = l; }).catch(() => {}); // e.g. low battery
    };
    take();
    document.addEventListener('visibilitychange', take); // the system drops the lock when the app is hidden
    return () => { ended = true; document.removeEventListener('visibilitychange', take); void lock?.release(); };
  }, [active]);
}
