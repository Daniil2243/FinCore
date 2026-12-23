import { useState, type FormEvent } from 'react';
import { api, type Category } from './api';
import { formatDateTime } from './format';
import { Empty, Icon, Pagination, StateMessage, useResource } from './ui';
import { TransactionTable } from './Activity';

type Tab = 'users' | 'transactions' | 'audit';
const tabs: Array<{ id: Tab; name: string }> = [
  { id: 'users', name: 'Users' }, { id: 'transactions', name: 'Transactions' }, { id: 'audit', name: 'Audit log' },
];

export function Admin({ categories }: { categories: Category[] }) {
  const [tab, setTab] = useState<Tab>('users');
  return <section className="panel">
    <div className="admin-tabs" aria-label="Admin views">{tabs.map(({ id, name }) => <button key={id} className={'text-button ' + (id === tab ? 'active' : '')} aria-pressed={id === tab} type="button" onClick={() => setTab(id)}>{name}</button>)}</div>
    <AdminResults key={tab} tab={tab} categories={categories} />
  </section>;
}

function AdminResults({ tab, categories }: { tab: Tab; categories: Category[] }) {
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState('');
  const result = useResource(async (signal) => {
    if (tab === 'users') return { tab, page: await api.adminUsers(page, query, signal) };
    if (tab === 'transactions') return { tab, page: await api.adminTransactions(page, query, signal) };
    return { tab, page: await api.adminAudit(page, query, signal) };
  }, JSON.stringify([tab, page, query]));

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setQuery(draft.trim());
  }

  return <>
    <form className="filters" onSubmit={search}>
      <label className="search-input"><span className="sr-only">Search {tab}</span><Icon name="search" size={17} /><input value={draft} onChange={(event) => { setDraft(event.target.value); if (!event.target.value) { setPage(1); setQuery(''); } }} placeholder={tab === 'audit' ? 'Search audit events' : 'Search ' + tab} maxLength={100} /></label>
      <button className="button secondary" type="submit">Search</button>
    </form>
    <StateMessage result={result}>{(data) => <>
      {!data.page.items.length ? <Empty text="No results." /> :
        data.tab === 'transactions' ? <TransactionTable items={data.page.items} accounts={[]} categories={categories} /> :
        data.tab === 'users' ? <div className="table-scroll" aria-label="Users" tabIndex={0}><table>
          <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Created</th></tr></thead>
          <tbody>{data.page.items.map((user) => <tr key={user.id}><td><strong>{user.name}</strong></td><td>{user.email}</td><td>{user.role}</td><td className="nowrap">{formatDateTime(user.createdAt)}</td></tr>)}</tbody>
        </table></div> : <div className="table-scroll" aria-label="Audit events" tabIndex={0}><table>
          <thead><tr><th scope="col">Event</th><th scope="col">Actor ID</th><th scope="col">Entity ID</th><th scope="col">Time</th></tr></thead>
          <tbody>{data.page.items.map((event) => <tr key={event.id}>
            <td><strong>{event.action}</strong>{event.metadata && <details><summary>Details</summary><pre>{JSON.stringify(event.metadata, null, 2)}</pre></details>}</td>
            <td><code>{event.actorId ?? 'System'}</code></td><td><code>{event.entityId ?? '—'}</code></td><td className="nowrap">{formatDateTime(event.createdAt)}</td>
          </tr>)}</tbody>
        </table></div>}
      <Pagination page={data.page} change={setPage} />
    </>}</StateMessage>
  </>;
}
