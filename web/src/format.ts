const integer = new Intl.NumberFormat('en-US');
const date = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const dateTime = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export function money(minor: string | bigint) {
  const cents = BigInt(minor);
  const absolute = cents < 0n ? -cents : cents;
  return (cents < 0n ? '−' : '') + '$' + integer.format(absolute / 100n) + '.' + (absolute % 100n).toString().padStart(2, '0');
}

export function parseMoney(value: string) {
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value.trim())) throw new Error('Enter up to 10 dollar digits and 2 decimal digits.');
  const [whole = '', fractional = ''] = value.trim().split('.');
  const minor = BigInt(whole) * 100n + BigInt(fractional.padEnd(2, '0'));
  if (minor <= 0n) throw new Error('Enter an amount greater than $0.00.');
  return minor.toString();
}

export function formatDate(value: string) { return date.format(new Date(value)); }
export function formatDateTime(value: string) { return dateTime.format(new Date(value)); }
export function monthName(value: string) {
  return new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' }).format(new Date(value.length === 7 ? value + '-01T00:00:00Z' : value));
}
