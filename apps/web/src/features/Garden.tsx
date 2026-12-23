import { isWatering } from '@tend/core';
import { healthOf, useApp } from '../home.ts';
import { FlowerIcon } from './Shed.tsx';

type Bloom = 'in bloom' | 'fine' | 'a little overgrown';
const bloom = (health: number | null): Bloom =>
  health === null || health >= 0.7 ? 'in bloom' : health >= 0.4 ? 'fine' : 'a little overgrown';

const X = [16, 33, 50, 67, 84];

/** One garden bed. Never worse than a little overgrown. */
function Bed({ state, seed }: { state: Bloom; seed: number }) {
  const petal = (i: number) => `var(--petal${(seed + (i % 2) * 2) % 5})`;
  return (
    <svg viewBox="0 0 100 60" className="w-full" aria-hidden>
      <ellipse cx="50" cy="51" rx="46" ry="8" fill="var(--soil)" />
      {X.map((x, i) => {
        const top = 24 - ((i + seed) % 3) * 6;
        if (state === 'a little overgrown') {
          const lean = i % 2 ? 7 : -7;
          return (
            <g key={i} fill="none" stroke="var(--weed)" strokeWidth="2" strokeLinecap="round">
              <path d={`M${x} 50Q${x} ${top + 14} ${x + lean} ${top + 12}M${x} 50Q${x + 2} ${top + 24} ${x - lean} ${top + 21}M${x} 50V${top + 17}`} />
            </g>
          );
        }
        return (
          <g key={i}>
            <path d={`M${x} 50V${top + 6}`} stroke="var(--stem)" strokeWidth="2" strokeLinecap="round" />
            <path d={`M${x} 42q-8-1-9-7 8 0 9 7m0-6q8-1 9-7-8 0-9 7`} fill="var(--stem)" />
            {state === 'in bloom' && [0, 72, 144, 216, 288].map((a) => (
              <circle key={a} cx={x + 4 * Math.sin((a * Math.PI) / 180)} cy={top + 4 - 4 * Math.cos((a * Math.PI) / 180)} r="3.1" fill={petal(i)} />
            ))}
            {state === 'in bloom' && <circle cx={x} cy={top + 4} r="2.3" fill="var(--glass)" />}
            {state === 'fine' && i % 2 === 1 && <ellipse cx={x} cy={top + 5} rx="2.6" ry="3.8" fill={petal(i)} />}
          </g>
        );
      })}
      {state === 'a little overgrown' && (
        <g fill="var(--amber)" opacity=".65"><ellipse cx="26" cy="53" rx="3.5" ry="1.8" /><ellipse cx="60" cy="55" rx="3.5" ry="1.8" /></g>
      )}
    </svg>
  );
}

function Pot({ thirsty }: { thirsty: boolean }) {
  return (
    <svg viewBox="0 0 24 34" className="h-9" aria-hidden>
      <path d={thirsty ? 'M12 24V13' : 'M12 24V9'} stroke="var(--stem)" strokeWidth="1.8" strokeLinecap="round" />
      <path fill={thirsty ? 'var(--weed)' : 'var(--stem)'} d={thirsty
        ? 'M12 13q-8-1-9 8 7 0 9-8m0 0q8-1 9 8-7 0-9-8'
        : 'M12 20Q3 19 2 10q9 0 10 10m0 0q9-1 10-10-9 0-10 10m0-9Q7 6 12 0q5 6 0 11'} />
      <path d="M6 23h12l-2 10H8z" fill="var(--pot)" />
    </svg>
  );
}

export function Garden() {
  const { home, open, showRoom } = useApp();
  const { flowers } = home.game;
  const planted = flowers.length > 0 && (
    <button aria-label={`Your flowers: ${flowers.length}`} onClick={() => open({ kind: 'shed' })} className="flex min-h-11 flex-wrap items-end justify-center gap-x-1">
      {flowers.slice(-24).map((f) => <FlowerIcon key={f.id} flower={f.flower} stage={f.stage} className="h-9" />)}
    </button>
  );
  if (home.rooms.length === 0 && home.plants.length === 0) {
    return (
      <section className="grid gap-3 rounded-3xl bg-grass p-5">
        <div className="mx-auto w-40"><Bed state="fine" seed={0} /></div>
        {planted}
        <p className="text-center">Your garden starts with a room. Each room becomes a bed that blooms while you look after it.</p>
        <button className="btn" onClick={() => open({ kind: 'room', id: null })}>Add a room</button>
        <button className="btn-quiet" onClick={() => open({ kind: 'plant', id: null })}>Add a plant</button>
      </section>
    );
  }
  const thirsty = new Set(home.tasks.filter((x) => isWatering(x.t.kind) && x.s.isDue).map((x) => x.t.plantId));
  return (
    <section aria-label="Garden" className="grid gap-2 rounded-3xl bg-grass p-3">
      <div className="flex flex-wrap justify-center gap-y-1">
        {home.rooms.map((r, i) => {
          const state = bloom(healthOf(home.tasks.filter((x) => x.room?.id === r.id && !x.plant)));
          return (
            <button key={r.id} aria-label={`${r.name}, ${state}`} onClick={() => showRoom(r.id)} className="grid w-1/3 gap-0.5 rounded-xl px-1 pb-1 text-sm">
              <Bed state={state} seed={i} />
              <span className="truncate">{r.name}</span>
            </button>
          );
        })}
      </div>
      {planted}
      {home.plants.length > 0 && (
        <div role="img" aria-label={`Greenhouse: ${home.plants.length} plants, ${thirsty.size} thirsty`}
          className="flex flex-wrap items-end justify-center gap-x-3 gap-y-1 rounded-t-[2rem] rounded-b-lg border-2 border-card bg-[var(--glass)] px-4 pt-3 pb-1">
          {home.plants.slice(0, 16).map((p) => <Pot key={p.id} thirsty={thirsty.has(p.id)} />)}
        </div>
      )}
    </section>
  );
}
