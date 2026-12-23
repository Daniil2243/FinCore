import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, api, errorText, type User } from './api';
import { Activity } from './Activity';
import { Admin } from './Admin';
import { Accounts, NewAccount, Profile, TopUp, TransferForm, type TransferAttempt } from './Operations';
import { Analyze, Overview } from './Overview';
import { Alert, Brand, Icon, StateMessage, useResource, type IconName } from './ui';

type View = 'overview' | 'accounts' | 'transfer' | 'transactions' | 'analytics' | 'profile' | 'admin';
const navigation: Array<{ id: View; text: string; icon: IconName }> = [
  { id: 'overview', text: 'Overview', icon: 'overview' },
  { id: 'accounts', text: 'Accounts', icon: 'wallet' },
  { id: 'transfer', text: 'Transfers', icon: 'transfers' },
  { id: 'transactions', text: 'Transactions', icon: 'transactions' },
  { id: 'analytics', text: 'Analytics', icon: 'analytics' },
];
const viewTitles: Record<Exclude<View, 'overview'>, [string, string]> = {
  accounts: ['Accounts', 'Manage your virtual USD accounts.'],
  transfer: ['New transfer', 'Move virtual funds between FinCore accounts.'],
  transactions: ['Transactions', 'Search, filter, and review financial activity.'],
  analytics: ['Analytics', 'Explore income, spending, and cash flow.'],
  profile: ['Profile settings', 'Manage your FinCore display name.'],
  admin: ['Administration', 'Review users, operations, and their audit trail.'],
};

function readView(): View {
  const hash = window.location.hash.slice(1);
  return hash === 'profile' || hash === 'admin' || navigation.some((item) => item.id === hash) ? hash as View : 'overview';
}

function SignIn({ signedIn, initialError }: { signedIn: (user: User) => void; initialError: string }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get('password') ?? '');
    setBusy(true);
    setError('');
    try {
      const user = mode === 'login' ? await api.login(email.trim(), password) : await api.register(email.trim(), password, String(fields.get('name') ?? '').trim());
      signedIn(user);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return <main className="auth-screen">
    <section className="auth-art">
      <Brand />
      <div className="auth-geometry" aria-hidden="true"><div /><div /><div /></div>
      <div className="auth-intro"><p className="overline">DEMO WORKSPACE</p><h1>Finance<br />in focus.</h1><p>Manage virtual accounts, move funds, and see how each operation affects your balance.</p></div>
      <span className="auth-footer"><span className="live-dot" /> Virtual money only</span>
    </section>
    <section className="auth-content">
      <div className="auth-mobile-brand"><Brand /></div>
      <div className="auth-card">
        <p className="overline">FINCORE WORKSPACE</p>
        <h2>{mode === 'login' ? 'Sign in' : 'Create an account'}</h2>
        <p className="muted">{mode === 'login' ? 'Enter your credentials to open your workspace.' : 'Create a user for the virtual finance workspace.'}</p>
        <form className="stack" onSubmit={submit}>
          {mode === 'register' && <label>Name<input name="name" autoComplete="name" minLength={2} maxLength={100} placeholder="Alex Morgan" required /></label>}
          <label>Email<input value={email} onChange={(event) => setEmail(event.target.value)} type="email" name="email" autoComplete="username" maxLength={254} placeholder="you@example.com" required /></label>
          <label>Password<input type="password" name="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={12} maxLength={128} placeholder={mode === 'login' ? 'Your password' : 'At least 12 characters'} required /></label>
          {error && <Alert text={error} />}
          <button type="submit" className="button primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}<Icon name="right" size={18} /></button>
        </form>
        <div className="auth-switch">{mode === 'login' ? 'New to FinCore?' : 'Already registered?'} <button type="button" className="text-button" disabled={busy} onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>{mode === 'login' ? 'Create an account' : 'Sign in'}</button></div>
        {mode === 'login' && <div className="demo-logins"><p>Using a locally seeded account?</p><div><button className="text-button" type="button" disabled={busy} onClick={() => setEmail('demo@fincore.test')}>Fill demo email</button><button className="text-button" type="button" disabled={busy} onClick={() => setEmail('admin@fincore.test')}>Fill admin email</button></div><small>Use the password from your demo configuration.</small></div>}
      </div>
    </section>
  </main>;
}

function Workspace({ user, updateUser, signedOut }: { user: User; updateUser: (user: User) => void; signedOut: () => void }) {
  const [view, setView] = useState(readView);
  const active = view === 'admin' && user.role !== 'ADMIN' ? 'overview' : view;
  const [mobileMenu, setMobileMenu] = useState(false);
  const [dialog, setDialog] = useState<{ type: 'account' } | { type: 'topup'; id?: string }>();
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const attempt = useRef<TransferAttempt>(null);
  const paymentAttempt = useRef<TransferAttempt>(null);
  const reference = useResource(async (signal) => {
    const [accounts, categories] = await Promise.all([api.accounts(signal), api.categories(signal)]);
    return { accounts, categories };
  }, revision, true);
  const initials = user.name.trim().split(/\s+/).slice(0, 2).map((name) => name[0]).join('').toUpperCase();

  useEffect(() => {
    function onHash() { setView(readView()); setMobileMenu(false); setNotice(''); }
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  function navigate(next: View) {
    window.location.hash = next;
    setView(next);
    setMobileMenu(false);
    setNotice('');
    window.scrollTo(0, 0);
  }

  function changed(message: string) {
    setNotice(message);
    setRevision((value) => value + 1);
  }

  async function signOut() {
    setLogoutBusy(true);
    setLogoutError('');
    try {
      await api.logout();
      signedOut();
    } catch (error) {
      setLogoutError(errorText(error));
    } finally {
      setLogoutBusy(false);
    }
  }

  function nav(id: View, text: string, icon: IconName) {
    return <a className={active === id ? 'nav-link active' : 'nav-link'} aria-current={active === id ? 'page' : undefined} key={id} href={'#' + id} onClick={(event) => { event.preventDefault(); navigate(id); }}><Icon name={icon} /><span>{text}</span></a>;
  }

  const newAccount = () => setDialog({ type: 'account' });
  const topUp = (id?: string) => setDialog({ type: 'topup', id });

  return <div className="workspace">
    <a href="#main-content" className="skip-link" onClick={(event) => { event.preventDefault(); document.getElementById('main-content')?.focus(); }}>Skip to content</a>
    <aside className={'sidebar' + (mobileMenu ? ' is-open' : '')} id="sidebar">
      <div className="sidebar-brand"><Brand /><button type="button" className="icon-button close-menu" aria-label="Close navigation" onClick={() => setMobileMenu(false)}><Icon name="close" /></button></div>
      <nav aria-label="Workspace navigation">
        <p className="nav-caption">WORKSPACE</p>
        {navigation.map((item) => nav(item.id, item.text, item.icon))}
        <p className="nav-caption">PREFERENCES</p>
        {nav('profile', 'Profile', 'user')}
        {user.role === 'ADMIN' && nav('admin', 'Administration', 'shield')}
      </nav>
      <div className="sidebar-footer"><a className="nav-link api-link" href="/api/docs" target="_blank" rel="noreferrer"><Icon name="code" /><span>API documentation</span><Icon name="upRight" size={15} /></a><button className="nav-link" type="button" disabled={logoutBusy} onClick={() => void signOut()}><Icon name="out" />{logoutBusy ? 'Signing out…' : 'Sign out'}</button></div>
    </aside>
    {mobileMenu && <button type="button" className="mobile-overlay" aria-label="Close navigation" onClick={() => setMobileMenu(false)} />}
    <div className="workspace-body">
      <header className="topbar">
        <div className="topbar-left"><button className="icon-button open-menu" type="button" aria-label="Open navigation" aria-expanded={mobileMenu} aria-controls="sidebar" onClick={() => setMobileMenu(!mobileMenu)}><Icon name="menu" /></button><span className="topbar-title">Personal workspace</span><span className="mobile-wordmark">FinCore</span></div>
        <div className="topbar-right"><span className="sandbox-badge"><span className="live-dot" /> Demo mode</span><button type="button" className="profile-shortcut" aria-label="Open profile" onClick={() => navigate('profile')}><span className="avatar">{initials}</span><span className="profile-name">{user.name}</span></button></div>
      </header>
      <main className="workspace-main" id="main-content" tabIndex={-1}>
        {logoutError && <Alert text={logoutError} />}
        {active !== 'overview' && <div className="page-heading"><div><p className="overline">{active === 'admin' ? 'ADMIN WORKSPACE' : 'WORKSPACE'}</p><h1>{viewTitles[active][0]}</h1><p>{viewTitles[active][1]}</p></div>{active === 'accounts' && <button className="button primary" type="button" onClick={newAccount}><Icon name="plus" size={18} /> New account</button>}</div>}
        {notice && <Alert text={notice} good />}
        <StateMessage result={reference}>{({ accounts, categories }) => <>
          {active === 'overview' && <Overview user={user} accounts={accounts} categories={categories} revision={revision} topUp={() => topUp()} transfer={() => navigate('transfer')} viewAccounts={() => navigate('accounts')} viewTransactions={() => navigate('transactions')} />}
          {active === 'accounts' && <Accounts accounts={accounts} create={newAccount} topUp={topUp} />}
          {active === 'transfer' && <TransferForm accounts={accounts} categories={categories} attempt={attempt} changed={changed} create={newAccount} />}
          {active === 'transactions' && <Activity accounts={accounts} categories={categories} revision={revision} changed={changed} />}
          {active === 'analytics' && <Analyze revision={revision} full />}
          {active === 'profile' && <Profile user={user} changed={updateUser} />}
          {active === 'admin' && <Admin categories={categories} />}
          {dialog?.type === 'topup' && <TopUp accounts={accounts} selectedId={dialog.id} attempt={paymentAttempt} close={() => setDialog(undefined)} changed={changed} />}
        </>}</StateMessage>
        {dialog?.type === 'account' && <NewAccount close={() => setDialog(undefined)} change={changed} />}
      </main>
      <footer className="workspace-footer">FinCore <span>·</span> All balances and payments use virtual money.</footer>
    </div>
  </div>;
}

export function App() {
  const [user, setUser] = useState<User>();
  const [restoring, setRestoring] = useState(true);
  const [initialError, setInitialError] = useState('');

  useEffect(() => {
    let mounted = true;
    api.restore().then((restored) => {
      if (mounted) setUser(restored);
    }).catch((error: unknown) => {
      if (mounted && !(error instanceof ApiError && error.status === 401)) setInitialError(errorText(error));
    }).finally(() => { if (mounted) setRestoring(false); });

    function expired() {
      setInitialError('Your session has expired. Sign in again.');
      setUser(undefined);
    }
    window.addEventListener('fincore:expired', expired);
    return () => { mounted = false; window.removeEventListener('fincore:expired', expired); };
  }, []);

  if (restoring) return <main className="boot" role="status"><Brand /><span className="loader" />Opening FinCore…</main>;
  if (!user) return <SignIn signedIn={setUser} initialError={initialError} />;
  return <Workspace user={user} updateUser={setUser} signedOut={() => { setInitialError(''); setUser(undefined); }} />;
}
