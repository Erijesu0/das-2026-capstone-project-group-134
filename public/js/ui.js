// Small helpers for building the page.
// Rule: data goes into the page as text (textContent), never as HTML.

// el('button', { class: 'btn', text: 'Book', onclick: fn, disabled: true }, [child, 'text'])
export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  const list = [].concat(children).filter((child) => child !== null && child !== undefined && child !== false);
  node.append(...list);
  return node;
}

export function clear(node) {
  node.replaceChildren();
}

// ---- Money --------------------------------------------------------------
// The only place money is formatted. Amounts are whole cents (kobo):
// 250000 -> "₦2,500". Never store or calculate money as a decimal.
export function formatMoney(cents) {
  const naira = cents / 100;
  return '₦' + naira.toLocaleString('en-NG', {
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export function priceLabel(cents) {
  return cents === 0 ? 'Free' : formatMoney(cents);
}

// ---- Dates and time -----------------------------------------------------
export function formatDate(iso) {
  return new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

// For the little calendar chip on a card: { month: 'DEC', day: '19' }
export function dateChip(iso) {
  const date = new Date(iso);
  return {
    month: date.toLocaleString('en-GB', { month: 'short' }).toUpperCase(),
    day: String(date.getDate()),
  };
}

// 600 seconds -> "10:00"
export function formatCountdown(totalSeconds) {
  const safe = Math.max(0, totalSeconds);
  const minutes = String(Math.floor(safe / 60)).padStart(2, '0');
  const seconds = String(safe % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

// ---- Seats ---------------------------------------------------------------
// The event list gives seatsLeft and minPriceCents directly. The single event
// gives its tiers. Both work here.
export function totalSeatsLeft(event) {
  if (Number.isFinite(event.seatsLeft)) return event.seatsLeft;
  return (event.tiers ?? []).reduce((sum, tier) => sum + tier.seatsLeft, 0);
}

export function lowestPriceCents(event) {
  if (Number.isFinite(event.minPriceCents)) return event.minPriceCents;
  return event.tiers?.length ? Math.min(...event.tiers.map((tier) => tier.priceCents)) : 0;
}

// Whole naira typed by a person -> whole cents for the API. Returns NaN if it
// is not a number of 0 or more. Money is never kept as a decimal.
export function nairaToCents(text) {
  const naira = Number(String(text).trim());
  if (String(text).trim() === '' || !Number.isFinite(naira) || naira < 0) return NaN;
  return Math.round(naira * 100);
}

// A calm sentence for each error the person can meet. Pages add their own
// wording where they know more.
export function friendlyError(error) {
  if (error.code === 'NETWORK') return error.message;
  if (error.code === 'RATE_LIMITED') {
    return error.retryAfter ? `Too many attempts. Wait ${error.retryAfter} seconds and try again.` : 'Too many attempts. Wait a little and try again.';
  }
  return error.message || 'Something went wrong. Try again.';
}

// { text: 'Only 9 left', tone: 'low' }  tone is a CSS class: ok, low or sold
export function seatsBadge(seatsLeft) {
  if (seatsLeft <= 0) return { text: 'Sold out', tone: 'sold' };
  if (seatsLeft <= 15) return { text: `Only ${seatsLeft} left`, tone: 'low' };
  return { text: `${seatsLeft} seats left`, tone: 'ok' };
}

// Pick one of six cover designs from the event id, so each event keeps its look.
export function artClass(id) {
  let sum = 0;
  for (const char of id) sum += char.charCodeAt(0);
  return `art-${(sum % 6) + 1}`;
}

// ---- Icons ---------------------------------------------------------------
// Drawn with createElementNS so they work under the strict content security policy.
const ICONS = {
  pin: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  calendar: 'M4 7h16v13H4zM4 11h16M8 3v4M16 3v4',
  back: 'M15 6l-6 6 6 6',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  check: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM7.5 12.5l3 3 6-7',
  alert: 'M12 3l10 18H2zM12 10v5M12 18v.5',
  ticket: 'M3 9a2 2 0 0 0 0 6v3h18v-3a2 2 0 0 1 0-6V6H3zM13 6v12',
  plus: 'M12 5v14M5 12h14',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
};

export function icon(name, size = 18) {
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(svgNs, 'path');
  path.setAttribute('d', ICONS[name] ?? ICONS.ticket);
  svg.append(path);
  return svg;
}
