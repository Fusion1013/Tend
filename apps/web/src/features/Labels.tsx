import { useState } from 'react';
import { encode } from 'uqr';
import { useApp } from '../home.ts';
import { Check, Sheet } from '../ui.tsx';

function QrCode({ text }: { text: string }) {
  const { data, size } = encode(text, { ecc: 'M', border: 2 });
  const path = data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('');
  // Always dark on white, or scanners can't read it
  return <svg viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="w-full" aria-hidden><path d={`M0 0h${size}v${size}H0z`} fill="#fff" /><path d={path} fill="#000" /></svg>;
}

/** Stickers to print. Scanning one opens the item with its Done button. */
export function LabelsSheet({ id }: { id: string | null }) {
  const { home, close } = useApp();
  const options = [
    { id: 'laundry', title: 'Laundry', room: '' },
    ...home.tasks.map((x) => ({ id: x.t.id, title: x.title, room: x.room?.name ?? '' })).sort((a, b) => a.room.localeCompare(b.room) || a.title.localeCompare(b.title)),
  ];
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set(id ? [id] : []));
  const labels = options.filter((o) => chosen.has(o.id));
  const link = (x: string) => `${location.origin}/q/${x}`;
  return (
    <Sheet title="QR labels" onClose={close}>
      <p className="text-soft print:hidden">Stick one where the job is. Scan it with the camera, then tap Done.</p>
      {labels.length > 0 && (
        <ul aria-label="Labels" className="grid grid-cols-2 gap-3 sm:grid-cols-3 print:grid-cols-4">
          {labels.map((o) => (
            <li key={o.id} className="break-inside-avoid overflow-hidden rounded-xl border border-line bg-white text-center text-black">
              <QrCode text={link(o.id)} /><span className="line-clamp-2 px-2 pb-2 text-sm">{o.title}</span>
            </li>
          ))}
        </ul>
      )}
      {id && id !== 'laundry' && <p className="text-sm break-all text-soft print:hidden">For an NFC tag, use this link: {link(id)}</p>}
      <button className="btn print:hidden" disabled={labels.length === 0} onClick={() => window.print()}>Print</button>
      <details open={!id} className="print:hidden">
        <summary className="min-h-11 cursor-pointer py-2 font-semibold">{id ? 'Print more at once' : 'Choose labels'}</summary>
        {options.map((o) => (
          <Check key={o.id} checked={chosen.has(o.id)} label={<>{o.title}{o.room && <span className="text-soft">, {o.room}</span>}</>}
            onChange={(v) => { const next = new Set(chosen); if (v) next.add(o.id); else next.delete(o.id); setChosen(next); }} />
        ))}
      </details>
    </Sheet>
  );
}
