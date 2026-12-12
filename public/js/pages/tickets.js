// My tickets: the logged-in attendee's own bookings.
// This page only talks to api.js, session.js and ui.js. It never calls fetch.
//
// The server only ever returns the caller's own bookings. Even if someone
// typed another person's reference into the address bar of the API, the
// server answers NOT_FOUND or FORBIDDEN.

import { listMyBookings, previewRefund, cancelBooking } from '../api.js';
import {
  el, clear, formatDate, formatMoney, formatCountdown, artClass, icon, friendlyError,
} from '../ui.js';
import { currentUser, loginUrl } from '../session.js';
import { renderNav } from '../nav.js';

renderNav('tickets');

const page = document.getElementById('page');
const PAGE_SIZE = 10;
const STATUS = {
  pending: { text: 'Awaiting payment', tone: 'low' },
  paid: { text: 'Paid', tone: 'good' },
  cancelled: { text: 'Cancelled', tone: 'sold' },
  refunded: { text: 'Refunded', tone: 'sold' },
};

let bookings = [];
let total = 0;
let listEl = null;
let moreButton = null;
let summaryEl = null;
let ticking = null;

function stopTicking() {
  if (ticking) clearInterval(ticking);
  ticking = null;
}

function message(title, text, actions = []) {
  stopTicking();
  clear(page);
  page.append(el('div', { class: 'empty' }, [el('h2', { text: title }), el('p', { text }), ...actions]));
}

function holdLeft(booking) {
  return Math.ceil((Date.parse(booking.holdExpiresAt) - Date.now()) / 1000);
}

// ---- One booking card ---------------------------------------------------
function bookingCard(booking) {
  const status = STATUS[booking.status] ?? { text: booking.status, tone: 'ok' };
  const event = booking.event ?? {};
  const actions = el('div', { class: 'booking-actions' });
  const note = el('p', { class: 'alert', role: 'alert', hidden: true });
  const holdEl = booking.status === 'pending' ? el('p', { class: 'hold-note' }) : null;
  const badge = el('span', { class: `badge badge-${status.tone}`, text: status.text });

  const card = el('li', { class: 'booking' }, [
    el('div', { class: `booking-art ${artClass(booking.eventId)}`, 'aria-hidden': 'true' }),
    el('div', { class: 'booking-body' }, [
      el('div', { class: 'booking-top' }, [
        el('h3', { class: 'booking-title', tabindex: '-1', text: event.title ?? 'Event' }),
        badge,
      ]),
      el('p', { class: 'meta' }, [icon('calendar', 16), el('span', { text: event.startsAt ? formatDate(event.startsAt) : '' })]),
      el('p', { class: 'meta' }, [icon('pin', 16), el('span', { text: [event.venue, event.city].filter(Boolean).join(', ') })]),
      el('p', { class: 'booking-line' }, [
        el('span', { text: `${booking.quantity} × ${booking.tierName ?? 'Ticket'}` }),
        el('strong', { text: formatMoney(booking.amountCents) }),
      ]),
      el('p', { class: 'booking-ref' }, ['Reference ', el('span', { class: 'reference', text: booking.reference })]),
      booking.refundCents > 0 ? el('p', { class: 'meta', text: `Refunded ${formatMoney(booking.refundCents)}` }) : null,
      holdEl,
      note,
      actions,
    ]),
  ]);

  const showNote = (text) => { note.textContent = text; note.hidden = false; };

  function showActions() {
    clear(actions);
    if (booking.status === 'pending') {
      actions.append(
        el('a', { class: 'btn btn-primary', href: `/event.html?id=${encodeURIComponent(booking.eventId)}&pay=${encodeURIComponent(booking.reference)}`, text: 'Pay now' }),
        el('button', { type: 'button', class: 'btn', text: 'Cancel booking', onclick: () => askToCancel('Cancel this booking? Your seats go back on sale.') }),
      );
    } else if (booking.status === 'paid') {
      actions.append(
        el('button', { type: 'button', class: 'btn', text: 'Cancel and refund', onclick: askRefund }),
      );
    }
  }

  async function askRefund() {
    note.hidden = true;
    const button = actions.querySelector('button');
    button.disabled = true;
    try {
      // Ask first. Nothing changes until the person confirms.
      const { percent, refundCents } = await previewRefund(booking.reference);
      askToCancel(refundCents > 0
        ? `Cancelling now refunds ${percent}% (${formatMoney(refundCents)}). Cancel this booking?`
        : 'This event is too close for a refund. You will get nothing back, but your seats are released. Cancel this booking?');
    } catch (error) {
      button.disabled = false;
      showNote(friendlyError(error));
    }
  }

  function askToCancel(question) {
    note.hidden = true;
    clear(actions);
    actions.append(
      el('p', { class: 'confirm-text', text: question }),
      el('button', { type: 'button', class: 'btn btn-danger', text: 'Yes, cancel it', onclick: doCancel }),
      el('button', { type: 'button', class: 'btn', text: 'Keep it', onclick: showActions }),
    );
    actions.querySelector('.btn-danger').focus();
  }

  async function doCancel() {
    const buttons = actions.querySelectorAll('button');
    for (const button of buttons) button.disabled = true;
    try {
      const updated = await cancelBooking(booking.reference);
      Object.assign(booking, updated);
      const fresh = bookingCard(booking);
      card.replaceWith(fresh);
      fresh.querySelector('.booking-title').focus?.();
    } catch (error) {
      for (const button of buttons) button.disabled = false;
      showNote(friendlyError(error));
      showActions();
    }
  }

  showActions();
  if (holdEl) updateHold(booking, holdEl);
  return card;
}

function updateHold(booking, holdEl) {
  const left = holdLeft(booking);
  holdEl.textContent = left > 0
    ? `Seats held for ${formatCountdown(left)}. Pay before the time runs out.`
    : 'The time to pay has run out. This booking will be cancelled.';
}

function refreshHolds() {
  const pending = [...listEl.querySelectorAll('.hold-note')];
  if (pending.length === 0) return;
  const cards = bookings.filter((booking) => booking.status === 'pending');
  pending.forEach((node, index) => cards[index] && updateHold(cards[index], node));
}

// ---- The list -------------------------------------------------------------
function renderList() {
  stopTicking();
  clear(page);
  summaryEl = el('p', { class: 'status', role: 'status' });
  listEl = el('ul', { class: 'booking-list' });
  moreButton = el('button', { type: 'button', class: 'btn', text: 'Load more', onclick: loadMore });
  page.append(
    el('div', { class: 'results-head' }, [el('h1', { class: 'page-title', text: 'My tickets' }), summaryEl]),
    listEl,
    el('div', { class: 'more-row' }, [moreButton]),
  );
  for (const booking of bookings) listEl.append(bookingCard(booking));
  updateSummary();
  ticking = setInterval(refreshHolds, 1000);
}

function updateSummary() {
  summaryEl.textContent = total === 0 ? '' : `Showing ${bookings.length} of ${total}`;
  moreButton.hidden = bookings.length >= total;
}

async function loadMore() {
  moreButton.disabled = true;
  moreButton.textContent = 'Loading…';
  try {
    const data = await listMyBookings({ limit: PAGE_SIZE, offset: bookings.length });
    total = data.total;
    for (const booking of data.bookings) {
      bookings.push(booking);
      listEl.append(bookingCard(booking));
    }
    updateSummary();
  } catch (error) {
    summaryEl.textContent = friendlyError(error);
  } finally {
    moreButton.disabled = false;
    moreButton.textContent = 'Load more';
  }
}

// ---- Start ---------------------------------------------------------------
async function start() {
  const user = currentUser();
  if (!user) {
    message('Log in to see your tickets', 'Your bookings are private, so we need to know who you are.', [
      el('a', { class: 'btn btn-primary', href: loginUrl('/tickets.html'), text: 'Log in' }),
    ]);
    return;
  }
  if (user.role !== 'attendee') {
    message('Tickets are for attendee accounts', `You are logged in as ${user.role === 'organizer' ? 'an organizer' : 'a staff member'}. Your events are on the My events page.`, [
      el('a', { class: 'btn btn-primary', href: user.role === 'organizer' ? '/organizer.html' : '/', text: user.role === 'organizer' ? 'Go to My events' : 'Browse events' }),
    ]);
    return;
  }
  try {
    const data = await listMyBookings({ limit: PAGE_SIZE, offset: 0 });
    bookings = data.bookings;
    total = data.total;
  } catch (error) {
    if (error.code === 'UNAUTHENTICATED') {
      renderNav('tickets');
      message('Your session ended', 'Log in again to see your tickets.', [
        el('a', { class: 'btn btn-primary', href: loginUrl('/tickets.html'), text: 'Log in' }),
      ]);
      return;
    }
    message('We could not load your tickets', friendlyError(error), [
      el('button', { type: 'button', class: 'btn btn-primary', text: 'Try again', onclick: start }),
    ]);
    return;
  }
  if (bookings.length === 0) {
    message('No bookings yet', 'When you book an event it will show up here.', [
      el('a', { class: 'btn btn-primary', href: '/', text: 'Browse events' }),
    ]);
    return;
  }
  renderList();
}

start();
