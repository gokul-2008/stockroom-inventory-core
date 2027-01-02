// Rc2 Kakui
// Client rules that act on the real API: units (demo, open box, sale), transfer shortfalls,
// model details and part counts with approval reasons. The server decides who may do each action.
import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api';

interface Unit {
  serialNumber: string; imei2: string | null; makerSerial: string | null; model: string; sku: string;
  status: string; condition: string; locationName: string | null;
}
interface Shortfall {
  id: string; shortfallReason: string; fromLocation: { name: string }; toLocation: { name: string };
  lines: Array<{ qtyDispatched: number; qtyReceived: number | null }>;
}
interface Product {
  id: string; name: string; brand: string | null; category: string | null; hsn: string | null;
  mrp: string | null; discontinued: boolean;
  variants: Array<{ id: string; sku: string; requiresSerial: boolean }>;
}
interface Count {
  id: string; location: { name: string };
  lines: Array<{ id: string; variance: number; varianceStatus: string; variant: { sku: string; product: { name: string } } }>;
}
interface Place { id: string; name: string }

const CATEGORIES = ['MOBILE', 'LAPTOP', 'TV', 'ACCESSORY'];
const REASONS = ['MISCOUNT', 'DAMAGED', 'THEFT_SUSPECTED', 'FOUND', 'WRONG_UNIT_RECEIVED', 'OTHER'];
const field = 'h-9 rounded-sm border border-[#DDDCD2] bg-white px-2 text-xs';
const button = 'h-9 rounded-sm bg-[#263B32] px-3 text-xs font-semibold text-[#FBFAF6] disabled:opacity-50';

type Run = (action: () => Promise<unknown>, done?: string) => Promise<void>;

const Panel: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="space-y-3 rounded-sm border border-[#DDDCD2] bg-[#FBFAF6] p-4">
    <h2 className="font-display text-sm font-bold">{title}</h2>
    {children}
  </section>
);

const UnitPanel: React.FC<{ run: Run }> = ({ run }) => {
  const [number, setNumber] = useState('');
  const [text, setText] = useState('');
  const [unit, setUnit] = useState<Unit | null>(null);
  const path = () => `/serials/${encodeURIComponent(unit?.serialNumber ?? number.trim())}`;
  const load = async () => setUnit((await api.get<Unit>(path())).data);
  const act = (action: string, body: object, done: string) =>
    run(async () => {
      await api.post(`${path()}/${action}`, body);
      await load();
    }, done);

  return (
    <Panel title="Unit by IMEI or serial">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => setUnit((await api.get<Unit>(`/serials/${encodeURIComponent(number.trim())}`)).data));
        }}
      >
        <input className={field} value={number} onChange={(e) => { setNumber(e.target.value); setUnit(null); }} placeholder="Scan or type" required />
        <button className={button}>Find</button>
      </form>
      {unit && (
        <div className="space-y-2 text-xs">
          <p>
            {unit.model} ({unit.sku}) · {unit.serialNumber} · {unit.condition} · {unit.status}
            {unit.locationName && ` · ${unit.locationName}`}
          </p>
          {unit.status === 'IN_STOCK' && (
            <div className="flex flex-wrap gap-2">
              <input className={field} value={text} onChange={(e) => setText(e.target.value)} placeholder="Bill number or reason" />
              {unit.condition === 'SEALED' && <button type="button" className={button} onClick={() => act('demo', {}, 'Marked as demo')}>Mark as demo</button>}
              {unit.condition === 'DEMO' && <button type="button" className={button} disabled={!text.trim()} onClick={() => act('open-box', { reason: text }, 'Converted to open box')}>Convert to open box</button>}
              {unit.condition !== 'DEMO' && <button type="button" className={button} disabled={!text.trim()} onClick={() => act('sell', { billNumber: text }, 'Marked as sold')}>Mark as sold</button>}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
};

const ShortfallPanel: React.FC<{ run: Run }> = ({ run }) => {
  const [rows, setRows] = useState<Shortfall[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const load = useCallback(async () => setRows((await api.get<Shortfall[]>('/transfers?shortfall=open')).data), []);
  useEffect(() => void run(load), [load, run]);

  return (
    <Panel title="Open transfer shortfalls">
      {!rows.length && <p className="text-xs text-[#69716B]">Nothing open.</p>}
      {rows.map((t) => (
        <div key={t.id} className="flex flex-wrap items-center gap-2 text-xs">
          <span>
            {t.fromLocation.name} to {t.toLocation.name}:{' '}
            {t.lines.reduce((n, l) => n + l.qtyDispatched - (l.qtyReceived ?? 0), 0)} missing. {t.shortfallReason}
          </span>
          <input className={field} value={notes[t.id] ?? ''} onChange={(e) => setNotes({ ...notes, [t.id]: e.target.value })} placeholder="Closing note" />
          <button
            type="button"
            className={button}
            disabled={!notes[t.id]?.trim()}
            onClick={() => run(async () => { await api.post(`/transfers/${t.id}/close-shortfall`, { note: notes[t.id] }); await load(); }, 'Shortfall closed')}
          >
            Close
          </button>
        </div>
      ))}
    </Panel>
  );
};

const ModelPanel: React.FC<{ run: Run }> = ({ run }) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [draft, setDraft] = useState<Product | null>(null);
  const load = useCallback(async () => setProducts((await api.get<Product[]>('/items/products')).data), []);
  useEffect(() => void run(load), [load, run]);
  const set = (change: Partial<Product>) => draft && setDraft({ ...draft, ...change });

  const save = () =>
    run(async () => {
      if (!draft) return;
      await api.patch(`/items/products/${draft.id}`, {
        brand: draft.brand || undefined,
        category: draft.category || undefined,
        hsn: draft.hsn || undefined,
        mrp: draft.mrp ? Number(draft.mrp) : undefined,
        discontinued: draft.discontinued,
      });
      for (const v of draft.variants) {
        await api.patch(`/items/variants/${v.id}`, { requiresSerial: v.requiresSerial });
      }
      await load();
    }, 'Model saved');

  return (
    <Panel title="Model details">
      <select className={field} value={draft?.id ?? ''} onChange={(e) => setDraft(products.find((p) => p.id === e.target.value) ?? null)}>
        <option value="">Choose a model</option>
        {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {draft && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input className={field} value={draft.brand ?? ''} onChange={(e) => set({ brand: e.target.value })} placeholder="Brand" />
          <select className={field} value={draft.category ?? ''} onChange={(e) => set({ category: e.target.value })}>
            <option value="">Category</option>
            {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
          <input className={field} value={draft.hsn ?? ''} onChange={(e) => set({ hsn: e.target.value })} placeholder="HSN code" />
          <input className={field} type="number" step="0.01" value={draft.mrp ?? ''} onChange={(e) => set({ mrp: e.target.value })} placeholder="MRP" />
          {draft.variants.map((v) => (
            <label key={v.id}>
              <input type="checkbox" checked={v.requiresSerial} onChange={(e) => set({ variants: draft.variants.map((x) => (x.id === v.id ? { ...x, requiresSerial: e.target.checked } : x)) })} /> {v.sku} serial tracked
            </label>
          ))}
          <label><input type="checkbox" checked={draft.discontinued} onChange={(e) => set({ discontinued: e.target.checked })} /> Discontinued</label>
          <button type="button" className={button} onClick={save}>Save</button>
        </div>
      )}
    </Panel>
  );
};

const CountPanel: React.FC<{ run: Run }> = ({ run }) => {
  const [places, setPlaces] = useState<Place[]>([]);
  const [scope, setScope] = useState({ locationId: '', category: '', brand: '' });
  const [countId, setCountId] = useState('');
  const [line, setLine] = useState({ barcode: '', qty: '' });
  useEffect(() => void run(async () => setPlaces((await api.get<Place[]>('/organisation/locations')).data)), [run]);

  const start = () =>
    run(async () => {
      const body = { locationId: scope.locationId, category: scope.category || undefined, brand: scope.brand.trim() || undefined };
      setCountId((await api.post<{ id: string }>('/counts', body)).data.id);
    }, 'Count started');
  const add = () =>
    run(async () => {
      const variant = (await api.get<{ id: string }>(`/items/variants/by-barcode/${encodeURIComponent(line.barcode.trim())}`)).data;
      await api.post(`/counts/${countId}/lines`, { variantId: variant.id, countedQty: Number(line.qty) });
      setLine({ barcode: '', qty: '' });
    }, 'Item counted');

  return (
    <Panel title="Count part of a site">
      {!countId ? (
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void start(); }}>
          <select className={field} value={scope.locationId} onChange={(e) => setScope({ ...scope, locationId: e.target.value })} required>
            <option value="">Site or rack</option>
            {places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <select className={field} value={scope.category} onChange={(e) => setScope({ ...scope, category: e.target.value })}>
            <option value="">All categories</option>
            {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
          <input className={field} value={scope.brand} onChange={(e) => setScope({ ...scope, brand: e.target.value })} placeholder="Brand (optional)" />
          <button className={button}>Start count</button>
        </form>
      ) : (
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <input className={field} value={line.barcode} onChange={(e) => setLine({ ...line, barcode: e.target.value })} placeholder="Barcode" required />
          <input className={field} type="number" min="0" value={line.qty} onChange={(e) => setLine({ ...line, qty: e.target.value })} placeholder="Counted" required />
          <button className={button}>Add</button>
          <button type="button" className={button} onClick={() => run(async () => { await api.post(`/counts/${countId}/submit`); setCountId(''); }, 'Count submitted')}>Submit count</button>
        </form>
      )}
    </Panel>
  );
};

const ApprovalPanel: React.FC<{ run: Run }> = ({ run }) => {
  const [counts, setCounts] = useState<Count[]>([]);
  const [reason, setReason] = useState(REASONS[0]);
  const [note, setNote] = useState('');
  const load = useCallback(async () => setCounts((await api.get<Count[]>('/counts')).data), []);
  useEffect(() => void run(load), [load, run]);

  return (
    <Panel title="Differences waiting for approval">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => run(load)}>Refresh</button>
        <select className={field} value={reason} onChange={(e) => setReason(e.target.value)}>
          {REASONS.map((r) => <option key={r}>{r}</option>)}
        </select>
        <input className={field} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (required for OTHER)" />
      </div>
      {counts.map((c) =>
        c.lines.filter((l) => l.varianceStatus === 'PENDING').map((l) => (
          <div key={l.id} className="flex flex-wrap items-center gap-2 text-xs">
            <span>{c.location.name}: {l.variant.product.name} ({l.variant.sku}) {l.variance > 0 ? '+' : ''}{l.variance}</span>
            {(['APPROVED', 'REJECTED'] as const).map((decision) => (
              <button
                key={decision}
                type="button"
                className={button}
                onClick={() => run(async () => {
                  const why = decision === 'APPROVED' ? { reason, note: note.trim() || undefined } : {};
                  await api.post(`/counts/${c.id}/lines/${l.id}/decision`, { decision, ...why });
                  await load();
                }, decision === 'APPROVED' ? 'Approved' : 'Rejected')}
              >
                {decision === 'APPROVED' ? 'Approve' : 'Reject'}
              </button>
            ))}
          </div>
        )),
      )}
    </Panel>
  );
};

export const StockControlsPage: React.FC = () => {
  const [message, setMessage] = useState('');
  const run = useCallback<Run>(async (action, done = '') => {
    try {
      await action();
      if (done) setMessage(done);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The request failed');
    }
  }, []);

  return (
    <div className="space-y-4 p-4">
      <h1 className="font-display text-lg font-bold">Stock controls</h1>
      {message && <p role="status" className="rounded-sm border border-[#DDDCD2] bg-white p-2 text-xs">{message}</p>}
      <UnitPanel run={run} />
      <CountPanel run={run} />
      <ApprovalPanel run={run} />
      <ShortfallPanel run={run} />
      <ModelPanel run={run} />
    </div>
  );
};
