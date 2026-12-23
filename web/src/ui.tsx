import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errorText, type Page, type Status } from './api';

const paths = {
  overview: 'M3 3h7v7H3zm11 0h7v5h-7zm0 9h7v9h-7zM3 14h7v7H3z',
  wallet: 'M20 8V6a2 2 0 0 0-2-2H6a3 3 0 0 0 0 6h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a3 3 0 0 1-3-3V7m19 6h-5a2 2 0 0 0 0 4h5',
  transfers: 'M4 8h15m-4-4 4 4-4 4m5 4H5m4-4-4 4 4 4',
  transactions: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 5h6m-6 4h6',
  analytics: 'M3 3v17h18M7 16v-4m5 4V8m5 8V5',
  shield: 'M12 22s7-3 7-10V5l-7-3-7 3v7c0 7 7 10 7 10m-3-9 2 2 4-5',
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v2',
  out: 'M12 9V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5a2 2 0 0 0 2-2v-4m3 1 4-4-4-4m-7 4h11',
  plus: 'M12 5v14M5 12h14',
  send: 'M4 11 21 3l-7 18-3-8-7-2Zm7 2L21 3',
  upRight: 'M6 18 18 6M8 6h10v10',
  downLeft: 'M18 6 6 18m10 0H6V8',
  right: 'M5 12h14m-5-5 5 5-5 5',
  chevronLeft: 'm14 6-6 6 6 6',
  chevronRight: 'm10 6 6 6-6 6',
  search: 'm20 20-4-4m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  copy: 'M8 8h12v12H8zm8-4H4v12',
  check: 'm5 12 4 4L19 6',
  close: 'm6 6 12 12M18 6 6 18',
  menu: 'M4 6h16M4 12h16M4 18h16',
  layers: 'm3 8 9-5 9 5-9 5-9-5Zm0 5 9 5 9-5m-18 5 9 5 9-5',
  dot: 'M12 12h.01',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-5v5l3 2',
  card: 'M3 6h18v12H3zM3 10h18m-14 4h4',
  info: 'M12 11v6m0-9h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z',
  eye: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  code: 'm8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18',
};
export type IconName = keyof typeof paths;
export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

export function Brand() {
  return <span className="brand"><img src="/mark.svg" alt="" width="36" height="36" /><span>FinCore</span></span>;
}

export function Alert({ text, good = false }: { text: string; good?: boolean }) {
  return <p className={good ? 'alert success' : 'alert'} role={good ? 'status' : 'alert'}><Icon name={good ? 'check' : 'info'} size={17} />{text}</p>;
}

export function Empty({ text, icon = 'transactions' }: { text: string; icon?: IconName }) {
  return <div className="empty"><Icon name={icon} size={25} /><p>{text}</p></div>;
}

export function StatusPill({ status }: { status: Status }) {
  const names: Record<Status, string> = { COMPLETED: 'Completed', PENDING: 'Pending', FAILED: 'Failed' };
  return <span className={'status ' + status.toLowerCase()}><span />{names[status]}</span>;
}

export function Pagination({ page, change }: { page: Page<unknown>; change: (page: number) => void }) {
  const from = (page.page - 1) * page.limit + 1;
  const to = Math.min(page.page * page.limit, page.total);
  if (!page.total) return null;
  return <div className="pagination"><span>{from}–{to} of {page.total}</span><div>
    <button type="button" className="icon-button" aria-label="Previous page" disabled={page.page <= 1} onClick={() => change(page.page - 1)}><Icon name="chevronLeft" size={17} /></button>
    <button type="button" className="icon-button" aria-label="Next page" disabled={to >= page.total} onClick={() => change(page.page + 1)}><Icon name="chevronRight" size={17} /></button>
  </div></div>;
}

export function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} onCancel={(event) => { event.preventDefault(); close(); }} aria-labelledby="dialog-title">
    <div className="dialog-inner">
      <div className="panel-heading"><h2 id="dialog-title">{title}</h2><button className="icon-button" type="button" onClick={close} aria-label="Close dialog"><Icon name="close" size={18} /></button></div>
      {children}
    </div>
  </dialog>;
}

export function StateMessage<T>({ result, children }: { result: Resource<T>; children: (value: T) => ReactNode }) {
  if (result.error) return <div className="state-message"><Alert text={result.error} /><button type="button" className="button secondary" onClick={result.retry}>Try again</button></div>;
  if (result.data === undefined) return <div className="state-message" role="status"><span className="loader" />Loading…</div>;
  return <>{children(result.data)}</>;
}

type Resource<T> = { data?: T; error?: string; retry: () => void };

export function useResource<T>(loader: (signal: AbortSignal) => Promise<T>, key: string | number, keepData = false): Resource<T> {
  const [retryCount, setRetryCount] = useState(0);
  const [result, setResult] = useState<{ data?: T; error?: string }>({});
  const latest = useRef(loader);
  latest.current = loader;
  useEffect(() => {
    const control = new AbortController();
    setResult((previous) => keepData ? { data: previous.data } : {});
    latest.current(control.signal).then((data) => {
      if (!control.signal.aborted) setResult({ data });
    }).catch((error: unknown) => {
      if (!control.signal.aborted) setResult({ error: errorText(error) });
    });
    return () => control.abort();
  }, [key, retryCount, keepData]);
  return { ...result, retry: () => setRetryCount((count) => count + 1) };
}
