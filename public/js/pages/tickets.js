// My tickets: the logged-in attendee's own bookings, their QR tickets and their
// waitlist entries.
// This page only talks to api.js, session.js and ui.js. It never calls fetch.
//
// The server only ever returns the caller's own data. Even if someone typed
// another person's reference into the API, the server answers NOT_FOUND or
// FORBIDDEN.

import {
  listMyBookings, previewRefund, cancelBooking, getTicket, listMyWaitlist, acceptOffer,
} from '../api.js';
import {
  el, clear, formatDate, formatMoney, formatCountdown, artClass, icon, friendlyError,
} from '../ui.js';
import { qrSvg } from '../qrImage.js';
import { currentUser, loginUrl } from '../session.js';
import { renderNav } from '../nav.js';

renderNav('tickets');

const page = document.getElementById('page');
const PAGE_SIZE = 10;
const STATUS = {
  pending: { text: 'Awaiting payment', tone: 'low' },
  paid: { text: 'Paid', tone: 'good' },
  checked_in: { text: 'Checked in', tone: 'good' },
  cancelled: { text: 'Cancelled', tone: 'sold' },
  refunded: { text: 'Refunded', tone: 'sold' },
};
const WAIT_STATUS = {
  waiting: { text: 'In line', tone: 'ok' },
  offered: { text: 'Seats offered', tone: 'low' },
  accepted: { text: 'Accepted', tone: 'good' },
  expired: { text: 'Offer ended', tone: 'sold' },
};

let bookings = [];
let total = 0;
let entries = [];
let entriesTotal = 0;
let waitlistProblem = null;
let bookingListEl = null;
let bookingSummaryEl = null;
let bookingMore = null;
let waitListEl = null;
let waitSummaryEl = null;
let waitMore = null;

// ---- Countdowns ------------------------------------------------------------
// One timer updates every countdown on the page. They follow the clock, so a
// sleeping tab does not cheat. The server decides what is really expired.
const countdowns = new Set();
let ticking = null;

function watch(node, until, render) {
  const item = { node, until, render };
  countdowns.add(item);
  render(item.node, secondsLeft(until));
  if (!ticking) ticking = setInterval(tickAll, 1000);
}

function secondsLeft(until) {
  return Math.ceil((Date.parse(until) - Date.now()) / 1000);
}

function tickAll() {
  for (const item of countdowns) {
    if (!item.node.isConnected) {
      countdowns.delete(item);
      continue;
    }
    item.render(item.node, secondsLeft(item.until));
  }
}

function stopTicking() {
  if (ticking) clearInterval(ticking);
  ticking = null;
  countdowns.clear();
}

function message(title, text, actions = []) {
  stopTicking();
  clear(page);
  page.append(el('div', { class: 'empty' }, [el('h2', { text: title }), el('p', { text }), ...actions]));
}

// ---- One booking card ---------------------------------------------------
function bookingCard(booking) {
  const status = STATUS[booking.status] ?? { text: booking.status, tone: 'ok' };
  const event = booking.event ?? {};
  const actions = el('div', { class: 'booking-actions' });
  const note = el('p', { class: 'alert', role: 'alert', hidden: true });
  const holdEl = booking.status === 'pending' ? el('p', { class: 'hold-note' }) : null;
  const ticketBox = el('div', { class: 'ticket-box', hidden: true });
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
      booking.status === 'checked_in' && booking.checkedInAt
        ? el('p', { class: 'meta' }, [icon('check', 16), el('span', { text: `Checked in at ${formatDate(booking.checkedInAt)}` })])
        : null,
      holdEl,
      note,
      actions,
      ticketBox,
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
        el('button', { type: 'button', class: 'btn btn-primary', 'data-role': 'ticket', text: ticketBox.hidden ? 'Show ticket' : 'Hide ticket', onclick: (clicked) => toggleTicket(clicked.currentTarget) }),
        el('button', { type: 'button', class: 'btn', text: 'Cancel and refund', onclick: askRefund }),
      );
    }
  }

  // The QR ticket. The server signs the code, we only draw it.
  async function toggleTicket(button) {
    note.hidden = true;
    if (!ticketBox.hidden) {
      ticketBox.hidden = true;
      button.textContent = 'Show ticket';
      return;
    }
    if (ticketBox.childElementCount === 0) {
      button.disabled = true;
      button.textContent = 'Loading…';
      try {
        const ticket = await getTicket(booking.reference);
        ticketBox.append(buildTicket(ticket));
      } catch (error) {
        button.disabled = false;
        button.textContent = 'Show ticket';
        showNote(friendlyError(error));
        return;
      }
      button.disabled = false;
    }
    ticketBox.hidden = false;
    button.textContent = 'Hide ticket';
  }

  async function askRefund() {
    note.hidden = true;
    const button = [...actions.querySelectorAll('button')].find((item) => item.textContent === 'Cancel and refund');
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
      fresh.querySelector('.booking-title').focus();
    } catch (error) {
      for (const button of buttons) button.disabled = false;
      showNote(friendlyError(error));
      showActions();
    }
  }

  showActions();
  if (holdEl) {
    watch(holdEl, booking.holdExpiresAt, (node, left) => {
      node.textContent = left > 0
        ? `Seats held for ${formatCountdown(left)}. Pay before the time runs out.`
        : 'The time to pay has run out. This booking will be cancelled.';
    });
  }
  return card;
}

// The QR picture, the code as text (so it can be pasted at the door if a camera
// is not handy) and a copy button.
function buildTicket({ reference, token }) {
  const copyNote = el('span', { class: 'copy-note', role: 'status' });
  return el('div', { class: 'ticket' }, [
    qrSvg(token, `QR code for ticket ${reference}`),
    el('div', { class: 'ticket-info' }, [
      el('p', { class: 'ticket-help', text: 'Show this at the door. Staff scan it once, and a second scan is refused.' }),
      el('code', { class: 'token', text: token }),
      el('div', { class: 'ticket-actions' }, [
        el('button', {
          type: 'button', class: 'btn btn-small', text: 'Copy code',
          onclick: async () => {
            try {
              await navigator.clipboard.writeText(token);
              copyNote.textContent = 'Copied.';
            } catch {
              copyNote.textContent = 'Could not copy. Select the code and copy it.';
            }
          },
        }),
        copyNote,
      ]),
    ]),
  ]);
}

// ---- One waitlist card ----------------------------------------------------
function waitCard(entry) {
  const status = WAIT_STATUS[entry.status] ?? { text: entry.status, tone: 'ok' };
  const event = entry.event ?? {};
  const note = el('p', { class: 'alert', role: 'alert', hidden: true });
  const infoEl = el('p', { class: entry.status === 'offered' ? 'hold-note' : 'panel-hint' });
  const actions = el('div', { class: 'booking-actions' });

  const card = el('li', { class: 'booking' }, [
    el('div', { class: `booking-art ${artClass(entry.tierId)}`, 'aria-hidden': 'true' }),
    el('div', { class: 'booking-body' }, [
      el('div', { class: 'booking-top' }, [
        el('h3', { class: 'booking-title', tabindex: '-1', text: event.title ?? 'Event' }),
        el('span', { class: `badge badge-${status.tone}`, text: status.text }),
      ]),
      el('p', { class: 'meta' }, [icon('calendar', 16), el('span', { text: event.startsAt ? formatDate(event.startsAt) : '' })]),
      el('p', { class: 'meta' }, [icon('pin', 16), el('span', { text: [event.venue, event.city].filter(Boolean).join(', ') })]),
      el('p', { class: 'booking-line' }, [el('span', { text: `${entry.quantity} × ${entry.tierName ?? 'Ticket'}` })]),
      infoEl,
      note,
      actions,
    ]),
  ]);

  const showNote = (text) => { note.textContent = text; note.hidden = false; };

  if (entry.status === 'waiting') {
    infoEl.textContent = 'You are in line. If seats come free, you will be offered them here.';
  } else if (entry.status === 'accepted') {
    infoEl.textContent = 'You accepted this offer. Pay for the booking in your bookings above.';
  } else if (entry.status === 'expired') {
    infoEl.textContent = 'The offer ran out and the seats went to the next person.';
  } else if (entry.status === 'offered') {
    const accept = el('button', { type: 'button', class: 'btn btn-primary', text: 'Accept offer' });
    accept.addEventListener('click', async () => {
      note.hidden = true;
      accept.disabled = true;
      accept.textContent = 'Accepting…';
      try {
        // Accepting makes an ordinary unpaid booking. Nobody is charged yet.
        const booking = await acceptOffer(entry.id);
        location.href = `/event.html?id=${encodeURIComponent(booking.eventId)}&pay=${encodeURIComponent(booking.reference)}`;
      } catch (error) {
        if (error.code === 'OFFER_EXPIRED') {
          entry.status = 'expired';
          const fresh = waitCard(entry);
          card.replaceWith(fresh);
          fresh.querySelector('.alert').textContent = 'This offer ran out before you accepted it.';
          fresh.querySelector('.alert').hidden = false;
          return;
        }
        accept.disabled = false;
        accept.textContent = 'Accept offer';
        showNote(friendlyError(error));
      }
    });
    actions.append(accept);
    watch(infoEl, entry.offerExpiresAt, (node, left) => {
      node.textContent = left > 0
        ? `Seats are held for you for ${formatCountdown(left)}. Accept, then pay, before time runs out.`
        : 'This offer has ended. The seats pass to the next person.';
      accept.disabled = left <= 0;
    });
  }
  return card;
}

// ---- The page -------------------------------------------------------------
function bookingSection() {
  bookingSummaryEl = el('p', { class: 'status', role: 'status' });
  bookingListEl = el('ul', { class: 'booking-list' });
  bookingMore = el('button', { type: 'button', class: 'btn', text: 'Load more', onclick: loadMoreBookings });
  for (const booking of bookings) bookingListEl.append(bookingCard(booking));
  return el('section', { 'aria-labelledby': 'bookings-title' }, [
    el('div', { class: 'results-head' }, [el('h2', { id: 'bookings-title', class: 'section-title', text: 'Bookings' }), bookingSummaryEl]),
    bookings.length === 0
      ? el('p', { class: 'panel-hint', text: 'No bookings yet. When you book an event it shows up here.' })
      : bookingListEl,
    el('div', { class: 'more-row' }, [bookingMore]),
  ]);
}

function waitlistSection() {
  waitSummaryEl = el('p', { class: 'status', role: 'status' });
  waitListEl = el('ul', { class: 'booking-list' });
  waitMore = el('button', { type: 'button', class: 'btn', text: 'Load more', onclick: loadMoreEntries });
  for (const entry of entries) waitListEl.append(waitCard(entry));
  return el('section', { id: 'waitlist', 'aria-labelledby': 'waitlist-title' }, [
    el('div', { class: 'results-head' }, [el('h2', { id: 'waitlist-title', class: 'section-title', text: 'Waitlist' }), waitSummaryEl]),
    waitlistProblem ? el('p', { class: 'alert', role: 'alert' }, [icon('alert'), el('span', { text: waitlistProblem })]) : null,
    waitListEl,
    el('div', { class: 'more-row' }, [waitMore]),
  ]);
}

function renderPage() {
  stopTicking();
  clear(page);
  const hasOffer = entries.some((entry) => entry.status === 'offered');
  const bookingsPart = bookingSection();
  const waitPart = entries.length > 0 || waitlistProblem ? waitlistSection() : null;
  page.append(
    el('h1', { class: 'page-title', text: 'My tickets' }),
    // An offer runs out, so it goes first.
    ...(hasOffer ? [waitPart, bookingsPart] : [bookingsPart, waitPart]).filter(Boolean),
  );
  updateSummaries();
  if (location.hash === '#waitlist') document.getElementById('waitlist')?.scrollIntoView();
}

function updateSummaries() {
  bookingSummaryEl.textContent = total === 0 ? '' : `Showing ${bookings.length} of ${total}`;
  bookingMore.hidden = bookings.length >= total;
  if (waitSummaryEl) {
    waitSummaryEl.textContent = entriesTotal === 0 ? '' : `Showing ${entries.length} of ${entriesTotal}`;
    waitMore.hidden = entries.length >= entriesTotal;
  }
}

async function loadMoreBookings() {
  bookingMore.disabled = true;
  bookingMore.textContent = 'Loading…';
  try {
    const data = await listMyBookings({ limit: PAGE_SIZE, offset: bookings.length });
    total = data.total;
    for (const booking of data.bookings) {
      bookings.push(booking);
      bookingListEl.append(bookingCard(booking));
    }
    updateSummaries();
  } catch (error) {
    bookingSummaryEl.textContent = friendlyError(error);
  } finally {
    bookingMore.disabled = false;
    bookingMore.textContent = 'Load more';
  }
}

async function loadMoreEntries() {
  waitMore.disabled = true;
  waitMore.textContent = 'Loading…';
  try {
    const data = await listMyWaitlist({ limit: PAGE_SIZE, offset: entries.length });
    entriesTotal = data.total;
    for (const entry of data.entries) {
      entries.push(entry);
      waitListEl.append(waitCard(entry));
    }
    updateSummaries();
  } catch (error) {
    waitSummaryEl.textContent = friendlyError(error);
  } finally {
    waitMore.disabled = false;
    waitMore.textContent = 'Load more';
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
    const where = user.role === 'organizer' ? ['/organizer.html', 'Go to My events'] : user.role === 'staff' ? ['/checkin.html', 'Go to check-in'] : ['/', 'Browse events'];
    message('Tickets are for attendee accounts', `You are logged in as ${user.role === 'organizer' ? 'an organizer' : 'a staff member'}.`, [
      el('a', { class: 'btn btn-primary', href: where[0], text: where[1] }),
    ]);
    return;
  }

  // The bookings and the waitlist load together. A problem with the waitlist
  // should not hide the bookings.
  const [bookingResult, waitResult] = await Promise.allSettled([
    listMyBookings({ limit: PAGE_SIZE, offset: 0 }),
    listMyWaitlist({ limit: PAGE_SIZE, offset: 0 }),
  ]);

  if (bookingResult.status === 'rejected') {
    const error = bookingResult.reason;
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
  bookings = bookingResult.value.bookings;
  total = bookingResult.value.total;
  waitlistProblem = null;
  if (waitResult.status === 'fulfilled') {
    entries = waitResult.value.entries;
    entriesTotal = waitResult.value.total;
  } else {
    entries = [];
    entriesTotal = 0;
    waitlistProblem = `We could not load your waitlist. ${friendlyError(waitResult.reason)}`;
  }

  if (bookings.length === 0 && entries.length === 0 && !waitlistProblem) {
    message('No bookings yet', 'When you book an event it will show up here.', [
      el('a', { class: 'btn btn-primary', href: '/', text: 'Browse events' }),
    ]);
    return;
  }
  renderPage();
}

start();
