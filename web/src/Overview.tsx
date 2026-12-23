import { useState } from 'react';
import { api, type Account, type Analytics, type Category, type User } from './api';
import { money, monthName } from './format';
import { Empty, Icon, StateMessage, useResource } from './ui';
import { TransactionTable } from './Activity';

function MonthlyChart({ data }: { data: Analytics }) {
  const values = data.monthly.flatMap((month) => [BigInt(month.incomeMinor), BigInt(month.expenseMinor)]);
  const maximum = values.reduce((largest, value) => value > largest ? value : largest, 0n);
  if (!maximum) return <Empty text="Your chart will update after an incoming or outgoing transaction completes." icon="analytics" />;
  const height = (value: string) => (Number(BigInt(value) * 10000n / maximum) / 100) + '%';
  return <div className="chart">
    <div className="chart-scale" aria-hidden="true">{[maximum, maximum * 3n / 4n, maximum / 2n, maximum / 4n, 0n].map((value, index) => <span key={index}>{money(value).split('.')[0]}</span>)}</div>
    <div className="chart-columns" role="group" aria-label="Monthly income and expenses">
      <span className="chart-grid" aria-hidden="true" />
      {data.monthly.map((month) => {
        const label = monthName(month.month);
        const description = label + ', income ' + money(month.incomeMinor) + ', expenses ' + money(month.expenseMinor);
        return <div className="month" key={month.month} aria-label={description} title={description} tabIndex={0}>
          <div className="month-bars" aria-hidden="true"><span className="bar income" style={{ height: height(month.incomeMinor) }} /><span className="bar expense" style={{ height: height(month.expenseMinor) }} /></div>
          <span className="month-label" aria-hidden="true">{label}</span>
        </div>;
      })}
    </div>
  </div>;
}

function CategoryChart({ data }: { data: Analytics }) {
  const sum = data.categories.reduce((total, category) => total + BigInt(category.amountMinor), 0n);
  if (!sum) return <Empty text="No categorized spending in this period." icon="analytics" />;
  return <div className="category-list">
    {data.categories.slice(0, 6).map((category, index) => <div className="category" key={category.id}>
      <div><span>{category.name}</span><strong>{money(category.amountMinor)}</strong></div>
      <span className="distribution"><span className={'fill color-' + (index % 4)} style={{ width: (Number(BigInt(category.amountMinor) * 10000n / sum) / 100) + '%' }} /></span>
    </div>)}
  </div>;
}

export function Analyze({ revision, full = false }: { revision: number; full?: boolean }) {
  const [months, setMonths] = useState(6);
  const result = useResource((signal) => api.analytics(months, signal), revision + ':' + months);
  return <div className="analytics-grid">
    <section className="panel cashflow">
      <div className="panel-heading"><div><h2>Cash flow</h2><p>Completed incoming and outgoing activity</p></div>
        {full ? <label><span className="sr-only">Period</span><select value={months} onChange={(event) => setMonths(Number(event.target.value))}><option value={3}>3 months</option><option value={6}>6 months</option><option value={12}>12 months</option></select></label> : <span className="outline-label">Last 6 months</span>}
      </div>
      <StateMessage result={result}>{(data) => <>
        <div className="legend"><span><i />Income <strong>{money(data.incomeMinor)}</strong></span><span><i />Expenses <strong>{money(data.expenseMinor)}</strong></span></div>
        <MonthlyChart data={data} />
      </>}</StateMessage>
    </section>
    <section className="panel spending">
      <div className="panel-heading"><div><h2>Spending by category</h2><p>Largest categories in this period</p></div><span className="panel-icon"><Icon name="analytics" size={19} /></span></div>
      <StateMessage result={result}>{(data) => <CategoryChart data={data} />}</StateMessage>
    </section>
  </div>;
}

export function Overview({ user, accounts, categories, revision, topUp, transfer, viewAccounts, viewTransactions }: {
  user: User; accounts: Account[]; categories: Category[]; revision: number;
  topUp: () => void; transfer: () => void; viewAccounts: () => void; viewTransactions: () => void;
}) {
  const recent = useResource((signal) => api.transactions({ page: 1, limit: 5 }, signal), revision);
  const total = accounts.reduce((sum, account) => sum + BigInt(account.balanceMinor), 0n);

  return <>
    <div className="page-heading">
      <div><p className="overline">WORKSPACE</p><h1>Overview</h1><p>Welcome back, {user.name.split(' ')[0]}.</p></div>
      <button className="button primary" type="button" onClick={transfer}><Icon name="send" size={18} /> New transfer</button>
    </div>
    <div className="overview-grid">
      <section className="balance-card">
        <div className="balance-top"><span><Icon name="wallet" size={18} /> Total balance</span><span className="currency-chip">USD</span></div>
        <strong className="balance-number">{money(total)}</strong>
        <div className="balance-bottom"><span>Across {accounts.length} {accounts.length === 1 ? 'account' : 'accounts'}</span><button className="button balance-action" type="button" onClick={topUp}><Icon name="plus" size={17} />Add funds</button></div>
      </section>
      <section className="panel account-summary">
        <div className="panel-heading"><div><h2>Your accounts</h2><p>Virtual USD balances</p></div><button className="text-button" type="button" onClick={viewAccounts}>View accounts <Icon name="right" size={17} /></button></div>
        {accounts.length ? <ul className="mini-accounts">{accounts.slice(0, 3).map((account, index) => <li key={account.id}>
          <span className={'account-icon color-' + (index % 4)}><Icon name="card" size={20} /></span><span><strong>{account.name}</strong><small>USD · {account.id.slice(-4).toUpperCase()}</small></span><strong>{money(account.balanceMinor)}</strong>
        </li>)}</ul> : <Empty text="Create your first account to add funds." icon="wallet" />}
      </section>
    </div>
    <Analyze revision={revision} />
    <section className="panel latest">
      <div className="panel-heading"><div><h2>Recent activity</h2><p>Your latest transactions</p></div><button className="text-button" type="button" onClick={viewTransactions}>View history <Icon name="right" size={17} /></button></div>
      <StateMessage result={recent}>{(data) => <TransactionTable items={data.items} accounts={accounts} categories={categories} />}</StateMessage>
    </section>
  </>;
}
