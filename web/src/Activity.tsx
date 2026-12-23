import { useState, type FormEvent } from 'react';
import { api, errorText, type Account, type Category, type Direction, type Status, type Transaction } from './api';
import { formatDate, money } from './format';
import { Alert, Empty, Icon, Pagination, StateMessage, StatusPill, useResource } from './ui';

const transactionLabels: Record<Direction, string> = { IN: 'Money in', OUT: 'Money out', INTERNAL: 'Between accounts' };

export function TransactionTable({ items, categories, accounts, onUpdate }: {
  items: Transaction[]; categories: Category[]; accounts: Account[]; onUpdate?: (notice: string) => void;
}) {
  const [action, setAction] = useState<{ id: string; error?: string }>();
  const pending = action && !action.error;
  const labels = new Map(categories.map(({ id, name }) => [id, name]));
  const owned = new Set(accounts.map(({ id }) => id));
  async function simulate(item: Transaction, status: 'COMPLETED' | 'FAILED') {
    setAction({ id: item.id });
    try {
      const result = await api.simulate(item.id, status);
      setAction(undefined);
      onUpdate?.(result.status === 'COMPLETED' ? 'Demo payment completed and balance updated.' : 'Demo payment marked failed.');
    } catch (error) {
      setAction({ id: item.id, error: errorText(error) });
    }
  }

  if (!items.length) return <Empty text="No transactions found." />;
  return <>
    {action?.error && <Alert text={action.error} />}
    <div className="table-scroll" tabIndex={0} aria-label="Transactions">
      <table>
        <thead><tr><th scope="col">Transaction</th><th scope="col">Date</th><th scope="col">Category</th><th scope="col">Status</th><th scope="col" className="number">Amount</th></tr></thead>
        <tbody>{items.map((item) => {
          const title = item.description || (item.type === 'TOPUP' ? 'Demo deposit' : 'Account transfer');
          const maySimulate = onUpdate && item.status === 'PENDING' && item.type === 'TOPUP' && item.targetAccountId && owned.has(item.targetAccountId);
          return <tr key={item.id}>
            <td><div className="transaction-name">
              <span className={'transaction-icon ' + (item.direction === 'IN' ? 'in' : item.direction === 'OUT' ? 'out' : '')}><Icon name={item.direction === 'IN' ? 'downLeft' : item.direction === 'OUT' ? 'upRight' : 'transfers'} size={17} /></span>
              <span><strong>{title}</strong><small>{item.direction ? transactionLabels[item.direction] : item.type === 'TOPUP' ? 'Deposit' : 'Transfer'}</small></span>
            </div></td>
            <td className="muted nowrap">{formatDate(item.createdAt)}</td>
            <td className="muted">{item.categoryId ? labels.get(item.categoryId) ?? 'Categorized' : '—'}</td>
            <td><StatusPill status={item.status} />
              {maySimulate && <div className="inline-buttons">
                <button className="text-button" type="button" disabled={Boolean(pending)} onClick={() => void simulate(item, 'COMPLETED')}>Approve</button>
                <button className="text-button danger" type="button" disabled={Boolean(pending)} onClick={() => void simulate(item, 'FAILED')}>Decline</button>
              </div>}
            </td>
            <td className={'number nowrap ' + (item.direction === 'IN' ? 'amount-in' : '')}>{item.direction === 'IN' ? '+' : item.direction === 'OUT' ? '−' : ''}{money(item.amountMinor)}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </>;
}

export function Activity({ accounts, categories, revision, changed }: {
  accounts: Account[]; categories: Category[]; revision: number; changed: (notice: string) => void;
}) {
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<Status | ''>('');
  const [direction, setDirection] = useState<Direction | ''>('');
  const [categoryId, setCategoryId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [page, setPage] = useState(1);
  const filter = { query, status, direction, categoryId, accountId, page, limit: 10 };
  const result = useResource((signal) => api.transactions(filter, signal), JSON.stringify([revision, filter]));

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setQuery(draft.trim());
  }

  return <section className="panel">
    <form className="filters" onSubmit={search}>
      <label className="search-input"><span className="sr-only">Search transactions</span><Icon name="search" size={17} /><input value={draft} onChange={(event) => { setDraft(event.target.value); if (!event.target.value) { setQuery(''); setPage(1); } }} placeholder="Search transactions" maxLength={100} /></label>
      <button className="button secondary" type="submit">Search</button>
      <label><span className="sr-only">Status</span><select value={status} onChange={(event) => { setPage(1); setStatus(event.target.value as Status | ''); }}><option value="">All statuses</option><option value="COMPLETED">Completed</option><option value="PENDING">Pending</option><option value="FAILED">Failed</option></select></label>
      <label><span className="sr-only">Direction</span><select value={direction} onChange={(event) => { setPage(1); setDirection(event.target.value as Direction | ''); }}><option value="">All directions</option><option value="IN">Money in</option><option value="OUT">Money out</option><option value="INTERNAL">Between accounts</option></select></label>
      <label><span className="sr-only">Category</span><select value={categoryId} onChange={(event) => { setPage(1); setCategoryId(event.target.value); }}><option value="">All categories</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
      <label><span className="sr-only">Account</span><select value={accountId} onChange={(event) => { setPage(1); setAccountId(event.target.value); }}><option value="">All accounts</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
    </form>
    <StateMessage result={result}>{(data) => <>
      <TransactionTable items={data.items} categories={categories} accounts={accounts} onUpdate={changed} />
      <Pagination page={data} change={setPage} />
    </>}</StateMessage>
  </section>;
}
