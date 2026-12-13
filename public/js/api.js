// The API seam. Pages call ONLY these functions and never call fetch.
//
// Build 6 returned mock data from here. Build 7 swaps the inside of this one
// file for real fetch('/api/...') calls. The pages keep the same function names.
//
// Every failure becomes an Error with { status, code, message }, the same shape
// the server uses: { "error": { "code": "SOLD_OUT", "message": "..." } }.
// A network failure has status 0 and code NETWORK.

import { getToken, clearSession } from './session.js';

function apiError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

async function request(method, path, { body, auth = true } = {}) {
  const headers = {};
  const token = auth ? getToken() : null;
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';

  let response;
  try {
    response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw apiError(0, 'NETWORK', 'We could not reach the server. Check your connection and try again.');
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    // An empty or non-JSON body: handled below by status.
  }

  if (!response.ok) {
    const problem = data?.error ?? {};
    const error = apiError(response.status, problem.code ?? 'ERROR', problem.message ?? 'Something went wrong. Try again.');
    const wait = Number(response.headers.get('retry-after'));
    if (Number.isFinite(wait) && wait > 0) error.retryAfter = wait;
    // The server did not accept our token (edited, expired). Forget it, so the
    // page asks the person to log in again instead of failing in a loop.
    if (error.code === 'UNAUTHENTICATED' && token) clearSession();
    throw error;
  }
  return data;
}

const get = (path, options) => request('GET', path, options);
const post = (path, body, options) => request('POST', path, { body, ...options });

function query(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '' || value === false) continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

// ---- Accounts ---------------------------------------------------------------
// POST /api/auth/signup and /api/auth/login -> { token, user }
export const signup = ({ name, email, password, role }) => post('/api/auth/signup', { name, email, password, role }, { auth: false });
export const login = ({ email, password }) => post('/api/auth/login', { email, password }, { auth: false });
export const me = () => get('/api/auth/me');

// ---- Events (public) --------------------------------------------------------
// GET /api/events -> { events, total, limit, offset }. The list items carry
// minPriceCents and seatsLeft, but not the tiers.
export function listEvents({ q = '', city = '', maxPriceCents, onlyAvailable = false, sort = 'date' } = {}) {
  return get(`/api/events${query({ q: q.trim(), city, maxPriceCents, onlyAvailable, sort, limit: 100 })}`, { auth: false });
}

// GET /api/events/:id -> the event with its tiers. An organizer also gets their
// own drafts. If our token is no longer valid the server refuses the call, so
// we forget the token and ask again as a visitor: this page is public.
export async function getEvent(id) {
  try {
    return await get(`/api/events/${encodeURIComponent(id)}`);
  } catch (error) {
    if (error.code === 'UNAUTHENTICATED') return get(`/api/events/${encodeURIComponent(id)}`);
    throw error;
  }
}

// ---- Bookings (attendee) ----------------------------------------------------
export const createBooking = ({ tierId, quantity }) => post('/api/bookings', { tierId, quantity });
export const getBooking = (reference) => get(`/api/bookings/${encodeURIComponent(reference)}`);
export const listMyBookings = ({ limit = 20, offset = 0 } = {}) => get(`/api/bookings${query({ limit, offset })}`);
export const pay = (reference, paymentToken) => post(`/api/bookings/${encodeURIComponent(reference)}/pay`, { paymentToken });
export const previewRefund = (reference) => get(`/api/bookings/${encodeURIComponent(reference)}/refund`);
export const cancelBooking = (reference) => post(`/api/bookings/${encodeURIComponent(reference)}/cancel`);

// The signed code to show as a QR picture. Only for a paid booking of the caller.
export const getTicket = (reference) => get(`/api/bookings/${encodeURIComponent(reference)}/ticket`);

// ---- Waitlist (attendee) ------------------------------------------------------
// A sold-out tier: join the line. When seats free up, the first person in line is
// offered them for a limited time (offerExpiresAt). Accepting an offer makes an
// ordinary unpaid booking, which is then paid for as usual.
export const joinWaitlist = ({ tierId, quantity }) => post('/api/waitlist', { tierId, quantity });
export const listMyWaitlist = ({ limit = 20, offset = 0 } = {}) => get(`/api/waitlist${query({ limit, offset })}`);
export const acceptOffer = (entryId) => post(`/api/waitlist/${encodeURIComponent(entryId)}/accept`);

// ---- Staff and check-in ------------------------------------------------------
export const listMyAssignments = () => get('/api/my/assignments');
export const checkIn = ({ token, eventId }) => post('/api/checkin', { token, eventId });

// ---- Organizer --------------------------------------------------------------
export const createEvent = ({ title, city, venue, startsAt }) => post('/api/events', { title, city, venue, startsAt });
export const addTier = (eventId, { name, priceCents, capacity }) => post(`/api/events/${encodeURIComponent(eventId)}/tiers`, { name, priceCents, capacity });
export const publishEvent = (eventId) => post(`/api/events/${encodeURIComponent(eventId)}/publish`);
export const unpublishEvent = (eventId) => post(`/api/events/${encodeURIComponent(eventId)}/unpublish`);
export const listMyEvents = ({ limit = 50, offset = 0 } = {}) => get(`/api/my/events${query({ limit, offset })}`);
export const listEventStaff = (eventId) => get(`/api/events/${encodeURIComponent(eventId)}/staff`);
export const assignStaff = (eventId, email) => post(`/api/events/${encodeURIComponent(eventId)}/staff`, { email });

// ---- Mock card -> payment token ---------------------------------------------
// The real gateway is a mock too: it takes a token, never a card number.
// 4000 0000 0000 0002 is the declined test card, any other well formed card pays.
const TEST_CARD_PAYS = '4242424242424242';
const TEST_CARD_DECLINED = '4000000000000002';

export function cardToToken({ number, name, expiry, cvc }) {
  const digits = String(number).replace(/\s+/g, '');
  if (!/^\d{13,19}$/.test(digits)) throw apiError(400, 'VALIDATION', 'Enter the card number, digits only');
  if (!String(name).trim()) throw apiError(400, 'VALIDATION', 'Enter the name on the card');
  if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(String(expiry).trim())) throw apiError(400, 'VALIDATION', 'Enter the expiry as MM/YY');
  if (!/^\d{3,4}$/.test(String(cvc).trim())) throw apiError(400, 'VALIDATION', 'Enter the 3 or 4 digit CVC');
  return digits === TEST_CARD_DECLINED ? 'tok_declined' : 'tok_success';
}

export const testCards = { pays: TEST_CARD_PAYS, declined: TEST_CARD_DECLINED };
