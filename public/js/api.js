// The API seam. Pages call ONLY these functions and never call fetch.
// For now they read from mockData.js and return the same shapes as the real
// API (docs/api-examples.md). In Build 7 this ONE file switches to
// fetch('/api/...') and nothing else has to change.

import { mockEvents } from './mockData.js';

const DELAY_MS = 300;          // pretend network time, so pages need a loading state
const HOLD_SECONDS = 10 * 60;  // how long a pending booking holds its seats (mock only)

// Test cards. The real mock gateway takes a token, so the card form is turned
// into one here. 4242... pays, 4000...0002 is declined.
const TEST_CARD_PAYS = '4242424242424242';
const TEST_CARD_DECLINED = '4000000000000002';

// A working copy, so bookings change what the pages see.
const events = structuredClone(mockEvents);
const bookings = new Map();
let bookingCounter = 0;

function wait() {
  return new Promise((resolve) => setTimeout(resolve, DELAY_MS));
}

// Same shape as the real error body ({ code, message }), plus the HTTP status.
function apiError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function copy(value) {
  return structuredClone(value);
}

function lowestPrice(event) {
  return Math.min(...event.tiers.map((tier) => tier.priceCents));
}

function seatsLeft(event) {
  return event.tiers.reduce((sum, tier) => sum + tier.seatsLeft, 0);
}

// GET /api/events -> { events: [...] }
export async function listEvents({ q = '', city = '', maxPriceCents, onlyAvailable = false, sort = 'date' } = {}) {
  await wait();
  const needle = q.trim().toLowerCase();
  let result = events.filter((event) => event.status === 'published');
  if (needle) result = result.filter((event) => `${event.title} ${event.venue}`.toLowerCase().includes(needle));
  if (city) result = result.filter((event) => event.city.toLowerCase() === city.toLowerCase());
  if (Number.isFinite(maxPriceCents)) result = result.filter((event) => lowestPrice(event) <= maxPriceCents);
  if (onlyAvailable) result = result.filter((event) => seatsLeft(event) > 0);

  const sorters = {
    date: (a, b) => a.startsAt.localeCompare(b.startsAt),
    price: (a, b) => lowestPrice(a) - lowestPrice(b),
    availability: (a, b) => seatsLeft(b) - seatsLeft(a),
  };
  // Copy before sorting so the stored list is never reordered.
  result = [...result].sort(sorters[sort] ?? sorters.date);
  return { events: copy(result) };
}

// GET /api/events/:id -> the event with its tiers
export async function getEvent(id) {
  await wait();
  const event = events.find((item) => item.id === id && item.status === 'published');
  if (!event) throw apiError(404, 'NOT_FOUND', 'No such event');
  return copy(event);
}

// POST /api/bookings -> a pending booking
export async function createBooking({ tierId, quantity }) {
  await wait();
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
    throw apiError(400, 'VALIDATION', 'Quantity must be a whole number from 1 to 10');
  }
  const event = events.find((item) => item.tiers.some((t) => t.id === tierId));
  const tier = event?.tiers.find((t) => t.id === tierId);
  if (!tier) throw apiError(404, 'NOT_FOUND', 'No such ticket tier');
  if (quantity > tier.seatsLeft) {
    const message = tier.seatsLeft === 0 ? `${tier.name} is sold out` : `Only ${tier.seatsLeft} ticket(s) left in ${tier.name}`;
    throw apiError(409, 'SOLD_OUT', message);
  }
  tier.sold += quantity;
  tier.seatsLeft -= quantity;

  bookingCounter += 1;
  const booking = {
    reference: `BK-${String(bookingCounter).padStart(4, '0')}`,
    eventId: event.id,
    tierId,
    quantity,
    amountCents: tier.priceCents * quantity,
    status: 'pending',
    // The real API sends this from Build 8. The page needs it for the countdown.
    holdUntil: new Date(Date.now() + HOLD_SECONDS * 1000).toISOString(),
  };
  bookings.set(booking.reference, booking);
  return copy(booking);
}

// Turns what was typed into the card form into a payment token.
// Throws VALIDATION for a card that is not even well formed.
export function cardToToken({ number, name, expiry, cvc }) {
  const digits = String(number).replace(/\s+/g, '');
  if (!/^\d{13,19}$/.test(digits)) throw apiError(400, 'VALIDATION', 'Enter the card number, digits only');
  if (!String(name).trim()) throw apiError(400, 'VALIDATION', 'Enter the name on the card');
  if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(String(expiry).trim())) throw apiError(400, 'VALIDATION', 'Enter the expiry as MM/YY');
  if (!/^\d{3,4}$/.test(String(cvc).trim())) throw apiError(400, 'VALIDATION', 'Enter the 3 or 4 digit CVC');
  return digits === TEST_CARD_DECLINED ? 'tok_declined' : 'tok_success';
}

export const testCards = { pays: TEST_CARD_PAYS, declined: TEST_CARD_DECLINED };

// POST /api/bookings/:reference/pay. tok_success pays, anything else is declined.
export async function pay(reference, paymentToken) {
  await wait();
  const booking = bookings.get(reference);
  if (!booking) throw apiError(404, 'NOT_FOUND', 'No such booking');
  if (booking.status === 'paid') return copy(booking);
  if (paymentToken !== 'tok_success') {
    // The booking stays pending, so the user can try again.
    throw apiError(402, 'PAYMENT_DECLINED', 'Card declined');
  }
  booking.status = 'paid';
  return copy(booking);
}
