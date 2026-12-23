import { useState, type FormEvent, type RefObject } from 'react';
import { api, errorText, type Account, type Category, type Transaction, type User } from './api';
import { formatDate, money, parseMoney } from './format';
import { Alert, Dialog, Empty, Icon, StatusPill } from './ui';

export type TransferAttempt = { signature: string; key: string } | null;

function stringField(values: FormData, field: string) {
  const value = values.get(field);
  return typeof value === 'string' ? value.trim() : '';
}

function AccountOptions({ accounts }: { accounts: Account[] }) {
  return accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {money(account.balanceMinor)}</option>);
}

export function TransferForm({ accounts, categories, attempt, changed, create }: {
  accounts: Account[]; categories: Category[]; attempt: RefObject<TransferAttempt>;
  changed: (notice: string) => void; create: () => void;
}) {
  const [source, setSource] = useState(accounts[0]?.id ?? '');
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<Transaction>();
  const sourceAccount = accounts.find((item) => item.id === source);
  const targetAccount = accounts.find((item) => item.id === target);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError('');
    setReceipt(undefined);
    try {
      const fields = new FormData(form);
      const input = {
        sourceAccountId: source,
        targetAccountId: targetAccount?.id ?? stringField(fields, 'recipient'),
        amountMinor: parseMoney(stringField(fields, 'amount')),
        categoryId: stringField(fields, 'category') || undefined,
        description: stringField(fields, 'memo') || undefined,
      };
      if (input.targetAccountId === input.sourceAccountId) throw new Error('Choose two different accounts.');
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.targetAccountId)) throw new Error('Enter a valid recipient account ID.');
      const signature = JSON.stringify(input);
      if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
      const result = await api.transfer(input, attempt.current.key);
      attempt.current = null;
      setReceipt(result);
      setTarget('');
      form.reset();
      changed('Transfer complete.');
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  if (!accounts.length) return <section className="panel form-card"><Empty text="Create an account to start a transfer." icon="wallet" /><button className="button primary" type="button" onClick={create}><Icon name="plus" size={18} /> Create account</button></section>;

  return <div className="form-layout">
    <section className="panel form-card">
      <h2>Transfer details</h2>
      <form className="stack" onSubmit={submit}>
        <label>From account<select aria-label="From account" name="source" value={source} onChange={(event) => { setSource(event.target.value); if (event.target.value === target) setTarget(''); }} required><AccountOptions accounts={accounts} /></select></label>
        <label>To account<select aria-label="To account" name="target" value={target} onChange={(event) => setTarget(event.target.value)}><option value="">Enter a recipient account ID</option><AccountOptions accounts={accounts.filter((item) => item.id !== source)} /></select></label>
        {!target && <label>Recipient account ID<input name="recipient" placeholder="e.g. 00112233-4455-4677-8899-aabbccddeeff" maxLength={36} required /></label>}
        <div className="split-fields">
          <label>Amount in USD<input name="amount" inputMode="decimal" placeholder="0.00" required maxLength={13} /></label>
          <label>Category<select aria-label="Category" name="category"><option value="">Uncategorized</option>{categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        </div>
        <label>Memo <span className="optional">Optional</span><input name="memo" maxLength={180} placeholder="What is this transfer for?" /></label>
        {error && <Alert text={error} />}
        {receipt && <div className="receipt"><StatusPill status={receipt.status} /><strong>{money(receipt.amountMinor)} transferred</strong><code>{receipt.id}</code></div>}
        <button className="button primary" type="submit" disabled={busy}><Icon name="send" size={18} />{busy ? 'Sending…' : 'Send transfer'}</button>
      </form>
    </section>
    <aside className="panel form-card transfer-aside">
      <span className="panel-icon"><Icon name="wallet" /></span><h2>Available to transfer</h2><strong className="side-amount">{money(sourceAccount?.balanceMinor ?? '0')}</strong><p>{sourceAccount?.name ?? 'Choose an account'}</p>
      <div className="side-note"><Icon name="info" size={17} /><p>Transfers use virtual USD. To receive funds from another user, share your account ID from Accounts.</p></div>
    </aside>
  </div>;
}

export function Accounts({ accounts, create, topUp }: { accounts: Account[]; create: () => void; topUp: (id: string) => void }) {
  const [feedback, setFeedback] = useState<{ id: string; text: string }>();
  async function copy(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      setFeedback({ id, text: 'Account ID copied.' });
    } catch {
      setFeedback({ id, text: 'Select and copy the account ID.' });
    }
  }

  if (!accounts.length) return <section className="panel form-card"><Empty text="No accounts yet." icon="wallet" /><button className="button primary" type="button" onClick={create}><Icon name="plus" size={18} /> Create account</button></section>;

  return <div className="accounts-grid">{accounts.map((account, index) => <section className="panel full-account" key={account.id}>
    <div className="panel-heading"><span className={'account-icon color-' + (index % 4)}><Icon name="card" size={21} /></span><span className="outline-label">USD</span></div>
    <h2>{account.name}</h2><strong className="account-balance">{money(account.balanceMinor)}</strong><p className="muted">Opened {formatDate(account.createdAt)}</p>
    <div className="account-id"><span>Account ID</span><div><code>{account.id}</code><button className="icon-button" type="button" aria-label={'Copy account ID for ' + account.name} onClick={() => void copy(account.id)}><Icon name="copy" size={17} /></button></div></div>
    {feedback?.id === account.id && <small role="status" className="muted">{feedback.text}</small>}
    <button className="button secondary" type="button" onClick={() => topUp(account.id)}><Icon name="plus" size={18} /> Add funds</button>
  </section>)}</div>;
}

export function NewAccount({ close, change }: { close: () => void; change: (notice: string) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api.createAccount(stringField(data, 'name'));
      change('Account created.');
      close();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }
  return <Dialog title="Create account" close={close}>
    <p className="muted">Open a virtual account in USD.</p>
    <form className="stack" onSubmit={submit}>
      <label>Account name<input name="name" placeholder="e.g. Savings" maxLength={80} minLength={2} required /></label>
      {error && <Alert text={error} />}
      <button className="button primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
    </form>
  </Dialog>;
}

export function TopUp({ accounts, selectedId, attempt, close, changed }: {
  accounts: Account[]; selectedId?: string; attempt: RefObject<TransferAttempt>; close: () => void; changed: (notice: string) => void;
}) {
  const [transaction, setTransaction] = useState<Transaction>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const accountId = stringField(data, 'account');
      const amountMinor = parseMoney(stringField(data, 'amount'));
      const signature = accountId + ':' + amountMinor;
      if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
      const result = await api.topUp(accountId, amountMinor, attempt.current.key);
      attempt.current = null;
      setTransaction(result);
      changed('Demo payment created. Waiting for provider confirmation.');
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  async function simulate(status: 'COMPLETED' | 'FAILED') {
    if (!transaction) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.simulate(transaction.id, status);
      setTransaction(result);
      changed(result.status === 'COMPLETED' ? 'Demo payment completed and balance updated.' : 'Demo payment marked failed.');
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return <Dialog title="Add demo funds" close={close}>
    <p className="muted">Send a virtual deposit through the simulated payment provider.</p>
    {!accounts.length ? <Empty text="Create an account before adding demo funds." icon="wallet" /> : transaction ? <div className="stack">
      <div className="receipt"><StatusPill status={transaction.status} /><strong>{money(transaction.amountMinor)}</strong><code>{transaction.id}</code></div>
      {error && <Alert text={error} />}
      {transaction.status === 'PENDING' ? <>
        <p className="muted">Choose the provider response. You can also resolve the payment later in Transactions.</p>
        <div className="inline-buttons">
          <button className="button primary" type="button" disabled={busy} onClick={() => void simulate('COMPLETED')}>Simulate approval</button>
          <button className="button secondary" type="button" disabled={busy} onClick={() => void simulate('FAILED')}>Simulate decline</button>
        </div>
      </> : <button className="button primary" type="button" onClick={close}>Done</button>}
    </div> : <form className="stack" onSubmit={create}>
      <label>Deposit to<select aria-label="Deposit to" name="account" defaultValue={selectedId} required><AccountOptions accounts={accounts} /></select></label>
      <label>Amount in USD<input name="amount" inputMode="decimal" placeholder="0.00" maxLength={13} required /></label>
      {error && <Alert text={error} />}
      <button className="button primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create demo deposit'}</button>
    </form>}
  </Dialog>;
}

export function Profile({ user, changed }: { user: User; changed: (user: User) => void }) {
  const [name, setName] = useState(user.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setSuccess(false);
    setError('');
    try {
      changed(await api.updateProfile(name.trim()));
      setSuccess(true);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }
  return <section className="panel form-card profile">
    <h2>Personal details</h2>
    <form className="stack" onSubmit={save}>
      <label>Display name<input value={name} onChange={(event) => { setName(event.target.value); setSuccess(false); }} autoComplete="name" required minLength={2} maxLength={100} /></label>
      <label>Email<input value={user.email} type="email" readOnly /></label>
      <p className="muted">Access role <strong>{user.role === 'ADMIN' ? 'Administrator' : 'User'}</strong></p>
      {error && <Alert text={error} />}
      {success && <Alert text="Profile saved." good />}
      <button className="button primary" type="submit" disabled={busy || name.trim() === user.name}>{busy ? 'Saving…' : 'Save changes'}</button>
    </form>
  </section>;
}
