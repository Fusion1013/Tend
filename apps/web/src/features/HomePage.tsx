import { loadsOf } from '../laundry.ts';
import { LoadRow } from './Laundry.tsx';
import { QUICK_CLEAN_LEVEL } from './Shed.tsx';
import { healthOf, useApp, type Task } from '../home.ts';
import { FreshnessBar } from '../ui.tsx';
import { TaskList } from './TaskRow.tsx';

export function HomePage({ roomId }: { roomId: string | null }) {
  const { home, open, showRoom } = useApp();
  const chores = home.tasks.filter((x) => !x.plant && x.t.scheduleType !== 'calendar');
  const bins = home.tasks.filter((x) => x.t.scheduleType === 'calendar');
  const room = home.rooms.find((r) => r.id === roomId);

  if (room) {
    const own = chores.filter((x) => x.room?.id === room.id);
    const plants = home.plants.filter((p) => p.roomId === room.id);
    return (
      <main className="grid gap-4">
        <button className="-ml-2 min-h-11 justify-self-start px-2 text-soft" onClick={() => showRoom(null)}>← All rooms</button>
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">{room.icon} {room.name}</h1>
          <button className="min-h-11 px-2 text-soft" onClick={() => open({ kind: 'room', id: room.id })}>Edit</button>
        </div>
        {own.length > 0 ? <TaskList tasks={own} /> : <p className="text-soft">No chores in this room yet.</p>}
        <button className="btn-quiet" onClick={() => open({ kind: 'chore', id: null, roomId: room.id })}>Add a chore</button>
        {plants.length > 0 && <p className="text-soft">Plants here: {plants.map((p) => p.name).join(', ')}</p>}
      </main>
    );
  }

  const loads = loadsOf(home).filter((x) => x.phase !== 'done');
  const loose = chores.filter((x) => !x.room);
  const dueText = (list: Task[]) => {
    const n = list.filter((x) => x.s.isDue).length;
    return list.length === 0 ? 'No chores yet' : n === 0 ? 'All good' : `${n} due`;
  };
  return (
    <main className="grid gap-6">
      <section className="grid gap-3">
        <h1 className="text-2xl font-semibold">Home</h1>
        {home.rooms.length > 0 && (
          <ul className="card divide-y divide-line overflow-hidden">
            {home.rooms.map((r) => {
              const own = chores.filter((x) => x.room?.id === r.id);
              return (
                <li key={r.id}>
                  <button className="flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left" onClick={() => showRoom(r.id)}>
                    <span aria-hidden className="text-2xl">{r.icon}</span>
                    <span className="min-w-0 flex-1"><span className="block truncate">{r.name}</span><span className="block text-sm text-soft">{dueText(own)}</span></span>
                    <FreshnessBar value={healthOf(own)} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {home.game.level.level >= QUICK_CLEAN_LEVEL && <button className="btn-quiet" onClick={() => open({ kind: 'quick' })}>Quick clean</button>}
        <button className="btn" onClick={() => open({ kind: 'room', id: null })}>Add a room</button>
      </section>
      <section className="grid gap-3">
        <h2 className="font-semibold">Chores without a room</h2>
        {loose.length > 0 && <TaskList tasks={loose} />}
        <button className="btn-quiet" onClick={() => open({ kind: 'chore', id: null, roomId: null })}>Add a chore</button>
      </section>
      <section className="grid gap-3">
        <h2 className="font-semibold">Laundry</h2>
        {loads.length > 0 ? <ul className="card divide-y divide-line">{loads.map((x) => <LoadRow key={x.l.id} load={x} />)}</ul>
          : <p className="text-soft">{home.laundryTypes.length === 0 ? 'Get a reminder when the wash is done, so nothing is forgotten in the machine.' : 'The hamper is empty.'}</p>}
        <button className="btn-quiet" onClick={() => open({ kind: 'laundry' })}>{home.laundryTypes.length === 0 ? 'Set up laundry' : 'Laundry and hamper'}</button>
      </section>
      <section className="grid gap-3">
        <h2 className="font-semibold">Bins</h2>
        {bins.length > 0 ? <TaskList tasks={bins} /> : <p className="text-soft">Add your bins and pickup days to get a reminder the evening before.</p>}
        <button className="btn-quiet" onClick={() => open({ kind: 'bins' })}>{bins.length > 0 ? 'Bins and pickup dates' : 'Add bins'}</button>
      </section>
    </main>
  );
}
