import { keyId } from '@tend/core';
import { LaundrySheet } from './features/Laundry.tsx';
import { LabelsSheet } from './features/Labels.tsx';
import { QuickCleanSheet } from './features/QuickClean.tsx';
import { ShedSheet } from './features/Shed.tsx';
import { hamperOps } from './laundry.ts';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Op, TendEvent } from '@tend/schema';
import { api, errorText } from './api.ts';
import { logEvents, newEvent, reverter, write } from './db/db.ts';
import { startSync, syncStore } from './db/sync.ts';
import { BinsSheet } from './features/Bins.tsx';
import { ChoreSheet, RoomSheet, TaskSheet } from './features/ChoreSheets.tsx';
import { CookMode, CookedSheet } from './features/Cook.tsx';
import { Food } from './features/Food.tsx';
import { HomePage } from './features/HomePage.tsx';
import { PlantSheet, Plants, RoundSheet } from './features/Plants.tsx';
import { IngredientSheet, SweepSheet } from './features/Pantry.tsx';
import { RecipeEditor, RecipeSheet } from './features/Recipes.tsx';
import { Settings } from './features/Settings.tsx';
import { SignIn } from './features/SignIn.tsx';
import { Today } from './features/Today.tsx';
import { Context, useHomeData, type AppContext, type FoodTab, type SheetState } from './home.ts';

type Status = { needsSetup: boolean; signedIn: boolean };
type View = 'loading' | 'setup' | 'signIn' | 'app' | 'unreachable';
/** Remembers the last known state, so the app opens without a connection. */
const FLAG = 'tend.signedIn';

export function App() {
  const [view, setView] = useState<View>(localStorage.getItem(FLAG) ? 'app' : 'loading');
  const [problem, setProblem] = useState('');
  const sync = useSyncExternalStore(syncStore.subscribe, syncStore.get);

  const check = useCallback(async () => {
    try {
      const s = await api<Status>('/auth/status');
      if (s.signedIn) localStorage.setItem(FLAG, '1');
      setView(s.needsSetup ? 'setup' : s.signedIn ? 'app' : 'signIn');
    } catch (e) {
      setProblem(errorText(e));
      setView('unreachable');
    }
  }, []);

  useEffect(() => { if (view === 'loading') void check(); }, [view, check]);
  useEffect(() => (view === 'app' ? startSync() : undefined), [view]);
  // The session ended. Local data stays, and waiting changes are sent after the next sign-in.
  useEffect(() => { if (view === 'app' && sync === 'signedOut') void check(); }, [view, sync, check]);

  if (view === 'loading') return null;
  if (view === 'unreachable') {
    return (
      <main className="mx-auto grid min-h-dvh max-w-sm content-center gap-4 p-6 text-center">
        <p>{problem}. You need a connection to sign in the first time.</p>
        <button className="btn" onClick={() => setView('loading')}>Try again</button>
      </main>
    );
  }
  if (view === 'setup' || view === 'signIn') {
    return <SignIn setup={view === 'setup'} onDone={() => { localStorage.setItem(FLAG, '1'); setView('app'); }} />;
  }
  return <Main onSignedOut={() => { localStorage.removeItem(FLAG); setView('signIn'); }} />;
}

const PAGES = ['today', 'home', 'plants', 'food', 'settings'] as const;

function Main({ onSignedOut }: { onSignedOut: () => void }) {
  const [page, setPage] = useState<(typeof PAGES)[number]>('today');
  const [roomId, setRoomId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [foodTab, setFoodTab] = useState<FoodTab>('recipes');
  const [toast, setToast] = useState<{ events: TendEvent[]; text: string; revert: () => Op[] } | null>(null);
  const { home, refresh } = useHomeData();
  const sync = useSyncExternalStore(syncStore.subscribe, syncStore.get);

  useEffect(() => { window.scrollTo(0, 0); }, [page, roomId, foodTab]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);
  // Scanned codes, NFC tags and notifications open /q/<id>
  useEffect(() => {
    const show = (path: string) => {
      const id = /^\/q\/([\w-]+)$/.exec(path)?.[1];
      if (id) setSheet(id === 'laundry' ? { kind: 'laundry' } : { kind: 'task', id, scanned: true });
    };
    show(location.pathname);
    if (location.pathname !== '/') history.replaceState(null, '', '/');
    const onMessage = (e: MessageEvent) => { if (typeof e.data?.open === 'string') show(e.data.open); };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, []);
  // Writes down earned rewards. Waits for the sync, so a new device doesn't judge half a history.
  const pending = home?.game.pending;
  useEffect(() => {
    if (!pending?.length || sync === 'syncing') return;
    const t = setTimeout(() => void logEvents(pending.map((p) => ({
      ...newEvent(keyId('garden'), 'earned', { ...p }, undefined, 'garden'), id: keyId(p.key),
    }))), 1500);
    return () => clearTimeout(t);
  }, [pending, sync]);
  const dueCount = home?.tasks.filter((x) => x.s.isDue).length;
  useEffect(() => {
    if (dueCount !== undefined && 'setAppBadge' in navigator) void navigator.setAppBadge(dueCount).catch(() => {});
  }, [dueCount]);

  const app = useMemo<AppContext | null>(() => home ? {
    home, refresh, open: setSheet, close: () => setSheet(null),
    showRoom: (id) => { setRoomId(id); setPage('home'); },
    showFood: (tab) => { setFoodTab(tab); setPage('food'); },
    log: (events, text, ops = []) => {
      ops = [...ops, ...hamperOps(home, events)];
      void (async () => {
        const revert = await reverter(ops);
        await write(...ops, ...events.map((data) => ({ op: 'event' as const, data })));
        setToast({ events, text, revert });
      })();
    },
  } : null, [home, refresh]);
  if (!app || !home) return null;
  const xp = toast ? home.xpOf(toast.events.map((e) => e.id)) : 0;

  return (
    <Context value={app}>
      <div className="mx-auto max-w-xl px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[calc(9rem+env(safe-area-inset-bottom))]">
        {page === 'today' && <Today />}
        {page === 'home' && <HomePage roomId={roomId} />}
        {page === 'plants' && <Plants />}
        {page === 'food' && <Food tab={foodTab} />}
        {page === 'settings' && <Settings onSignedOut={onSignedOut} />}
      </div>
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] px-4">
        {toast && (
          <div className="pointer-events-auto mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl bg-ink py-1 pr-1 pl-4 text-bg">
            <span className="min-w-0 truncate">{toast.text}{xp > 0 && `, +${xp} XP`}</span>
            {toast.events.every((e) => e.type !== 'created') && (
              <button className="min-h-11 shrink-0 px-3 font-semibold" onClick={() => {
                void write(...toast.revert(), ...toast.events.map((e) => ({
                  op: 'event' as const, data: newEvent(e.subjectId, 'undone', { eventId: e.id }, undefined, e.subjectType) })));
                setToast(null);
              }}>Undo</button>
            )}
          </div>
        )}
      </div>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 border-t border-line bg-card pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto flex max-w-xl">
          {PAGES.map((p) => (
            <button key={p} onClick={() => { setPage(p); setRoomId(null); }} aria-current={page === p ? 'page' : undefined}
              className={`min-h-14 flex-1 capitalize ${page === p ? 'font-semibold text-leaf' : 'text-soft'}`}>{p}</button>
          ))}
        </div>
      </nav>
      {sheet?.kind === 'task' && <TaskSheet key={sheet.id} id={sheet.id} scanned={sheet.scanned} />}
      {sheet?.kind === 'chore' && <ChoreSheet id={sheet.id} roomId={sheet.roomId} />}
      {sheet?.kind === 'room' && <RoomSheet id={sheet.id} />}
      {sheet?.kind === 'plant' && <PlantSheet id={sheet.id} />}
      {sheet?.kind === 'bins' && <BinsSheet />}
      {sheet?.kind === 'recipe' && <RecipeSheet key={sheet.id} id={sheet.id} />}
      {sheet?.kind === 'recipeEdit' && <RecipeEditor id={sheet.id} />}
      {sheet?.kind === 'cook' && <CookMode id={sheet.id} servings={sheet.servings} />}
      {sheet?.kind === 'cooked' && <CookedSheet id={sheet.id} />}
      {sheet?.kind === 'ingredient' && <IngredientSheet key={sheet.id} id={sheet.id} />}
      {sheet?.kind === 'sweep' && <SweepSheet />}
      {sheet?.kind === 'laundry' && <LaundrySheet />}
      {sheet?.kind === 'shed' && <ShedSheet />}
      {sheet?.kind === 'quick' && <QuickCleanSheet />}
      {sheet?.kind === 'labels' && <LabelsSheet id={sheet.id} />}
      {sheet?.kind === 'round' && <RoundSheet />}
    </Context>
  );
}
