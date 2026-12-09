'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Link2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { Button } from './ui/button.js';

/** The clients in Biz, with what each is tied to in pm; create pm clients from them, or tie ones you already have. */
export default function BizClients({ biz, unlinked }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const waiting = biz.clients.filter((client) => !client.client);

  async function run(label, action) {
    setBusy(true);
    try {
      await action();
      toast.success(label);
      router.refresh();
    } catch (error) {
      toast.error('Could not do that', { description: error.message });
    } finally {
      setBusy(false);
    }
  }

  const importAll = (ids) => run('Done', async () => {
    const result = await apiFetch('/biz/import', { method: 'POST', body: ids ? { ids } : {} });
    toast.info(`${result.created.length} created, ${result.linked.length} tied to clients you already had`);
  });
  const link = (bizId, slug) => run('Tied', () => apiFetch(`/clients/${slug}`, { method: 'PATCH', body: { biz_client_id: bizId } }));

  return (
    <section className="grid gap-3">
      <div className="section-heading">
        <h2>Clients in Biz</h2>
        {waiting.length ? <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => importAll()}><Plus aria-hidden="true" /> Bring in all {waiting.length}</Button> : null}
      </div>
      <p className="section-note">Bringing one in creates a pm client with its name, or ties the pm client of the same name that you already have. Nothing is changed in Biz.</p>
      <ul className="task-list">
        {biz.clients.map((client) => (
          <li key={client.id} className="task-row">
            <div className="min-w-0 flex-1">
              <span className="task-title">{client.name}</span>
              <div className="task-meta">{client.email ? <span>{client.email}</span> : null}<span>Biz #{client.id}</span></div>
            </div>
            <div className="task-actions flex-wrap">
              {client.client ? (
                <span className="inline-flex items-center gap-1 text-sm text-muted-foreground"><Link2 className="size-3.5" aria-hidden="true" /> {client.client.name}</span>
              ) : (
                <>
                  {client.suggested ? (
                    <Button type="button" size="sm" disabled={busy} onClick={() => link(client.id, client.suggested.slug)}><Link2 aria-hidden="true" /> Tie to {client.suggested.name}</Button>
                  ) : (
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => importAll([client.id])}><Plus aria-hidden="true" /> Create client</Button>
                  )}
                  {unlinked.length ? (
                    <select className="form-select h-8 w-40" aria-label={`Tie ${client.name} to a client`} value=""
                      onChange={(event) => event.target.value && link(client.id, event.target.value)}>
                      <option value="">Tie to…</option>
                      {unlinked.map((own) => <option key={own.id} value={own.slug}>{own.name}</option>)}
                    </select>
                  ) : null}
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
