// The event page: view an event, choose tickets, check out, pay.
// This page only talks to api.js and ui.js. It never calls fetch.
//
// Build 7: the data is real. Booking needs an attendee account, so a visitor is
// sent to log in first and brought back here afterwards.

import { getEvent, getBooking, createBooking, pay, cardToToken, testCards, joinWaitlist } from '../api.js';
import {
  el, clear, formatDate, formatMoney, priceLabel, formatCountdown, totalSeatsLeft, lowestPriceCents,
  seatsBadge, artClass, icon, friendlyError,
} from '../ui.js';
import { currentUser, loginUrl } from '../session.js';
import { renderNav } from '../nav.js';

renderNav('browse');

const MAX_PER_BOOKING = 10;
const page = document.getElementById('page');
const params = new URLSearchParams(location.search);
const eventId = params.get('id');
const payReference = params.get('pay');
const eventUrl = eventId ? `/event.html?id=${encodeURIComponent(eventId)}` : '/';
const user = currentUser();

let currentEvent = null;
let holdTimer = null;

function stopTimer() {
  if (holdTimer) clearInterval(holdTimer);
  holdTimer = null;
}

function goToLogin() {
  location.href = loginUrl(location.pathname + location.search);
}

function backLink() {
  return el('a', { class: 'back-link', href: '/' }, [icon('back'), 'All events']);
}

function showMessage(title, text) {
  stopTimer();
  clear(page);
  page.append(backLink(), el('div', { class: 'empty' }, [
    el('h2', { text: title }),
    el('p', { text }),
    el('a', { class: 'btn btn-primary', href: '/', text: 'Browse events' }),
  ]));
}

// Why this person cannot book right now, or null if they can.
function bookingBlock(event) {
  if (event.status !== 'published') return 'This event is a draft, so nobody can book it yet.';
  if (user && user.role !== 'attendee') return `You are logged in as ${user.role === 'organizer' ? 'an organizer' : 'a staff member'}. Only attendee accounts can book tickets.`;
  return null;
}

// ---- The page around the panel ----------------------------------------
function renderEvent(event, panel) {
  const left = totalSeatsLeft(event);
  const badge = event.status === 'published' ? seatsBadge(left) : { text: 'Draft', tone: 'low' };
  document.title = `${event.title} | Gatherly`;
  clear(page);
  page.append(
    backLink(),
    el('section', { class: `event-cover ${artClass(event.id)}` }, [
      el('div', { class: 'event-cover-text' }, [
        el('span', { class: `badge badge-${badge.tone}`, text: badge.text }),
        el('h1', { text: event.title }),
      ]),
    ]),
    el('div', { class: 'event-layout' }, [
      el('div', { class: 'event-main' }, [
        el('div', { class: 'info-grid' }, [
          info('calendar', 'When', formatDate(event.startsAt)),
          info('pin', 'Where', [event.venue, event.city].filter(Boolean).join(', ')),
          info('ticket', 'From', event.tiers.length ? priceLabel(lowestPriceCents(event)) : 'No tickets yet'),
        ]),
        el('section', { class: 'note-box' }, [
          el('h2', { text: 'How booking works' }),
          el('ul', {}, [
            el('li', { text: 'You need an attendee account to book. It takes a minute to make one.' }),
            el('li', { text: 'Pick one ticket type and how many you want. You can book up to 10 at a time.' }),
            el('li', { text: 'Your seats are held while you pay, and a countdown shows how long you have.' }),
            el('li', { text: 'Payments are simulated, so no real money moves.' }),
          ]),
        ]),
      ]),
      panel,
    ]),
  );
}

function info(iconName, label, value) {
  return el('div', { class: 'info' }, [
    el('span', { class: 'info-label' }, [icon(iconName, 14), label]),
    el('span', { class: 'info-value', text: value }),
  ]);
}

function showPanel(panel) {
  const old = page.querySelector('.panel');
  old.replaceWith(panel);
  const heading = panel.querySelector('h2');
  if (heading) {
    heading.setAttribute('tabindex', '-1');
    heading.focus();
  }
}

function alertBox() {
  const text = el('span');
  const node = el('p', { class: 'alert', role: 'alert', hidden: true }, [icon('alert'), text]);
  return {
    node,
    show(message) { text.textContent = message; node.hidden = false; },
    hide() { node.hidden = true; text.textContent = ''; },
  };
}

// ---- Step 1: choose tickets --------------------------------------------
function buildTicketPanel(event) {
  const block = bookingBlock(event);
  // One booking is for one tier, so choosing seats in one tier clears the others.
  const rows = event.tiers.map((tier) => ({ tier, quantity: 0 }));
  const errorBox = alertBox();
  const totalEl = el('span', { class: 'summary-total', text: formatMoney(0) });
  const countEl = el('span', { class: 'summary-label', text: 'No tickets yet' });
  const idleLabel = block ? 'Booking unavailable' : 'Choose tickets';
  const bookButton = el('button', { type: 'button', class: 'btn btn-primary btn-block', text: idleLabel, disabled: true });

  for (const row of rows) buildTierRow(row);

  function maxFor(row) {
    return Math.min(MAX_PER_BOOKING, row.tier.seatsLeft);
  }

  function buildTierRow(row) {
    const soldOut = row.tier.seatsLeft <= 0;
    const badge = seatsBadge(row.tier.seatsLeft);
    row.qtyEl = el('span', { class: 'qty', 'aria-live': 'polite', text: '0' });
    row.minus = el('button', {
      type: 'button', 'aria-label': `Fewer ${row.tier.name} tickets`, text: '−', disabled: true,
      onclick: () => setQuantity(row, row.quantity - 1),
    });
    row.plus = el('button', {
      type: 'button', 'aria-label': `More ${row.tier.name} tickets`, text: '+', disabled: Boolean(block),
      onclick: () => setQuantity(row, row.quantity + 1),
    });
    row.node = el('div', { class: `tier${soldOut ? ' is-soldout' : ''}` }, [
      el('div', { class: 'tier-head' }, [
        el('h3', { class: 'tier-name', text: row.tier.name }),
        el('span', { class: 'tier-price', text: priceLabel(row.tier.priceCents) }),
      ]),
      el('div', { class: 'tier-foot' }, [
        el('span', { class: `tier-left is-${badge.tone}`, text: badge.text }),
        soldOut ? null : el('div', { class: 'stepper' }, [row.minus, row.qtyEl, row.plus]),
      ]),
      // A sold-out tier cannot be booked, but the person can join the line.
      soldOut ? waitlistBlock(row.tier) : null,
    ]);
  }

  // Join the waitlist for a sold-out tier. When seats free up, the first person
  // in line is offered them. The offer shows up on the My tickets page.
  function waitlistBlock(tier) {
    let quantity = 1;
    const most = Math.max(1, Math.min(MAX_PER_BOOKING, tier.capacity));
    const qtyEl = el('span', { class: 'qty', 'aria-live': 'polite', text: '1' });
    const minus = el('button', {
      type: 'button', 'aria-label': `Fewer ${tier.name} tickets for the waitlist`, text: '−', disabled: true,
      onclick: () => setWaitQuantity(quantity - 1),
    });
    const plus = el('button', {
      type: 'button', 'aria-label': `More ${tier.name} tickets for the waitlist`, text: '+', disabled: most <= 1,
      onclick: () => setWaitQuantity(quantity + 1),
    });
    const joinButton = el('button', { type: 'button', class: 'btn btn-small', text: 'Join waitlist', disabled: Boolean(block), onclick: join });
    const note = el('p', { class: 'waitlist-note', role: 'status', hidden: true });
    const controls = el('div', { class: 'waitlist' }, [
      el('span', { class: 'waitlist-label', text: 'Tickets' }),
      el('div', { class: 'stepper' }, [minus, qtyEl, plus]),
      joinButton,
    ]);

    function setWaitQuantity(next) {
      quantity = Math.max(1, Math.min(most, next));
      qtyEl.textContent = String(quantity);
      minus.disabled = quantity <= 1;
      plus.disabled = quantity >= most;
    }

    function showNote(text, withLink = false) {
      note.replaceChildren(text, ...(withLink ? [' ', el('a', { href: '/tickets.html#waitlist', text: 'See my waitlist' })] : []));
      note.hidden = false;
    }

    async function join() {
      if (!user) {
        goToLogin();
        return;
      }
      joinButton.disabled = true;
      joinButton.textContent = 'Joining…';
      note.hidden = true;
      try {
        await joinWaitlist({ tierId: tier.id, quantity });
        controls.hidden = true;
        showNote(`You are on the waitlist for ${quantity} × ${tier.name}. If seats free up, we will offer them to you for a limited time.`, true);
      } catch (error) {
        joinButton.disabled = false;
        joinButton.textContent = 'Join waitlist';
        if (error.code === 'UNAUTHENTICATED') {
          goToLogin();
        } else if (error.code === 'ALREADY_ON_WAITLIST') {
          controls.hidden = true;
          showNote('You are already on the waitlist for this tier.', true);
        } else if (error.code === 'NOT_SOLD_OUT') {
          // Seats appeared while we were looking. Show fresh numbers so they can book.
          try {
            currentEvent = await getEvent(event.id);
            const fresh = buildTicketPanel(currentEvent);
            showPanel(fresh);
            fresh.carryMessage('Seats just became available, so you can book them now.');
          } catch {
            showNote('Seats are available now. Reload the page to book them.');
          }
        } else {
          showNote(friendlyError(error));
        }
      }
    }

    return el('div', { class: 'waitlist-box' }, [
      el('p', { class: 'waitlist-help', text: 'Sold out. Join the waitlist and we will offer you seats if some come free.' }),
      controls,
      note,
    ]);
  }

  function setQuantity(row, quantity) {
    errorBox.hide();
    const next = Math.max(0, Math.min(maxFor(row), quantity));
    for (const other of rows) {
      if (other !== row) other.quantity = 0;
    }
    row.quantity = next;
    refresh();
  }

  function refresh() {
    let chosen = null;
    for (const row of rows) {
      if (row.tier.seatsLeft <= 0) continue;
      row.qtyEl.textContent = String(row.quantity);
      row.minus.disabled = row.quantity <= 0;
      row.plus.disabled = Boolean(block) || row.quantity >= maxFor(row);
      row.node.classList.toggle('is-selected', row.quantity > 0);
      if (row.quantity > 0) chosen = row;
    }
    if (!chosen) {
      totalEl.textContent = formatMoney(0);
      countEl.textContent = 'No tickets yet';
      bookButton.textContent = idleLabel;
      bookButton.disabled = true;
      return;
    }
    totalEl.textContent = formatMoney(chosen.tier.priceCents * chosen.quantity);
    countEl.textContent = `${chosen.quantity} × ${chosen.tier.name}`;
    // A visitor can pick seats and see the total. Booking asks them to log in.
    bookButton.textContent = user ? 'Book tickets' : 'Log in to book';
    bookButton.disabled = false;
  }

  bookButton.addEventListener('click', async () => {
    const chosen = rows.find((row) => row.quantity > 0);
    if (!chosen) return;
    if (!user) {
      goToLogin();
      return;
    }
    errorBox.hide();
    bookButton.disabled = true;
    bookButton.textContent = 'Booking…';
    try {
      const booking = await createBooking({ tierId: chosen.tier.id, quantity: chosen.quantity });
      showPanel(buildCheckoutPanel(event, chosen.tier, booking));
    } catch (error) {
      if (error.code === 'UNAUTHENTICATED') {
        goToLogin();
        return;
      }
      if (error.code === 'SOLD_OUT') {
        // Someone else took the seats first. Show fresh numbers and say why.
        const message = `${error.message}. The seat numbers are now up to date.`;
        try {
          currentEvent = await getEvent(event.id);
          const fresh = buildTicketPanel(currentEvent);
          showPanel(fresh);
          fresh.carryMessage(message);
          return;
        } catch {
          errorBox.show(message);
        }
      } else if (error.code === 'FORBIDDEN') {
        errorBox.show('Only attendee accounts can book tickets.');
      } else {
        errorBox.show(`We could not book those tickets: ${friendlyError(error)}`);
      }
      refresh();
    }
  });

  const panel = el('aside', { class: 'panel', 'aria-label': 'Tickets' }, [
    el('h2', { text: 'Choose tickets' }),
    block ? el('p', { class: 'notice', text: block }) : null,
    event.tiers.length === 0 ? el('p', { class: 'panel-hint', text: 'The organizer has not added tickets yet.' }) : null,
    ...rows.map((row) => row.node),
    el('div', { class: 'summary' }, [countEl, totalEl]),
    errorBox.node,
    bookButton,
    el('p', {
      class: 'panel-hint',
      text: user ? 'One ticket type per booking, up to 10 tickets.' : 'You can look around without an account. Log in to book.',
    }),
  ]);
  // When a sold-out answer rebuilds the panel it should still show the message.
  panel.carryMessage = (text) => errorBox.show(text);
  return panel;
}

// ---- Step 2: checkout with a countdown -------------------------------
function buildCheckoutPanel(event, tier, booking) {
  const errorBox = alertBox();
  const timeEl = el('span', { class: 'hold-time', role: 'timer', 'aria-live': 'off', text: '10:00' });
  const labelEl = el('span', { class: 'hold-label', text: 'Your seats are held for' });
  const helpEl = el('p', { class: 'hold-help', text: 'If the time runs out, the booking is cancelled and the seats go back on sale.' });
  const bar = el('progress', { max: '100', value: '100', 'aria-label': 'Time left to pay' });
  const holdBox = el('div', { class: 'hold' }, [el('div', { class: 'hold-row' }, [labelEl, timeEl]), bar, helpEl]);

  const fields = {
    number: field('card-number', 'Card number', { inputmode: 'numeric', autocomplete: 'cc-number', placeholder: '4242 4242 4242 4242' }, true),
    name: field('card-name', 'Name on card', { autocomplete: 'cc-name' }, true),
    expiry: field('card-expiry', 'Expiry (MM/YY)', { autocomplete: 'cc-exp', placeholder: 'MM/YY', maxlength: '5' }),
    cvc: field('card-cvc', 'CVC', { inputmode: 'numeric', autocomplete: 'cc-csc', maxlength: '4', placeholder: '123' }),
  };
  const payButton = el('button', { type: 'submit', class: 'btn btn-primary btn-block', text: `Pay ${formatMoney(booking.amountCents)}` });

  function field(id, label, attrs, wide = false) {
    const input = el('input', { id, name: id, type: 'text', required: true, ...attrs });
    return { input, node: el('div', { class: `field${wide ? ' field-full' : ''}` }, [el('label', { for: id, text: label }), input]) };
  }

  function fillTestCard(number) {
    fields.number.input.value = number.replace(/(\d{4})(?=\d)/g, '$1 ');
    fields.name.input.value ||= 'Test Attendee';
    fields.expiry.input.value ||= '12/30';
    fields.cvc.input.value ||= '123';
    errorBox.hide();
  }

  function lockForm(locked) {
    for (const { input } of Object.values(fields)) input.disabled = locked;
    payButton.disabled = locked;
  }

  function markOver(message) {
    stopTimer();
    holdBox.classList.add('is-over');
    timeEl.textContent = formatCountdown(0);
    bar.value = 0;
    labelEl.textContent = 'Time is up';
    helpEl.textContent = 'Your seats were released. Go back to the event to choose tickets again.';
    lockForm(true);
    errorBox.show(message);
    backButton.hidden = false;
  }

  // The countdown. It follows the clock, so a sleeping tab does not cheat.
  // The server sends when the hold ends (holdExpiresAt) and cancels the booking itself.
  const endsAt = Date.parse(booking.holdExpiresAt);
  const totalSeconds = Math.max(1, Math.round((endsAt - Date.now()) / 1000));
  function tick() {
    const remaining = Math.ceil((endsAt - Date.now()) / 1000);
    timeEl.textContent = formatCountdown(remaining);
    bar.value = Math.max(0, Math.min(100, (remaining / totalSeconds) * 100));
    if (remaining <= 0) markOver('The time to pay ran out, so this booking was cancelled.');
  }

  const backButton = el('a', { class: 'btn btn-block', href: eventUrl, text: 'Back to the event', hidden: true });

  const form = el('form', { novalidate: true, class: 'form-grid' }, [
    el('h3', { class: 'field-full order-title', text: 'Pay with card' }),
    fields.number.node,
    fields.name.node,
    fields.expiry.node,
    fields.cvc.node,
    el('div', { class: 'field-full test-cards' }, [
      el('button', { type: 'button', class: 'btn', text: 'Fill a card that works', onclick: () => fillTestCard(testCards.pays) }),
      el('button', { type: 'button', class: 'btn', text: 'Fill a card that is declined', onclick: () => fillTestCard(testCards.declined) }),
    ]),
    el('p', { class: 'field-full notice', text: 'This is a mock payment. Use the buttons above for test cards. No real money moves.' }),
    el('div', { class: 'field-full' }, [errorBox.node]),
    el('div', { class: 'field-full' }, [payButton]),
  ]);

  form.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    errorBox.hide();
    for (const { input } of Object.values(fields)) input.removeAttribute('aria-invalid');

    let token;
    try {
      token = cardToToken({
        number: fields.number.input.value,
        name: fields.name.input.value,
        expiry: fields.expiry.input.value,
        cvc: fields.cvc.input.value,
      });
    } catch (error) {
      errorBox.show(error.message);
      const wrong = /number/i.test(error.message) ? fields.number : /name/i.test(error.message) ? fields.name : /expiry/i.test(error.message) ? fields.expiry : fields.cvc;
      wrong.input.setAttribute('aria-invalid', 'true');
      wrong.input.focus();
      return;
    }

    payButton.disabled = true;
    payButton.textContent = 'Paying…';
    try {
      const paid = await pay(booking.reference, token);
      stopTimer();
      showPanel(buildPaidPanel(event, tier, paid));
    } catch (error) {
      if (error.code === 'UNAUTHENTICATED') {
        goToLogin();
        return;
      }
      if (error.code === 'BOOKING_EXPIRED') {
        markOver('The time to pay ran out, so this booking was cancelled.');
        return;
      }
      // A declined card keeps the booking pending, so the person can try again.
      payButton.disabled = false;
      payButton.textContent = `Pay ${formatMoney(booking.amountCents)}`;
      errorBox.show(error.code === 'PAYMENT_DECLINED'
        ? 'Your card was declined. You can try again with another card.'
        : `Payment failed: ${friendlyError(error)}`);
      fields.number.input.setAttribute('aria-invalid', 'true');
      fields.number.input.focus();
    }
  });

  const panel = el('section', { class: 'panel', 'aria-label': 'Checkout' }, [
    el('h2', { text: 'Checkout' }),
    holdBox,
    el('div', { class: 'order' }, [
      el('span', { class: 'order-title', text: event.title }),
      el('div', { class: 'order-line' }, [el('span', { text: `${booking.quantity} × ${tier.name}` }), el('span', { text: formatMoney(tier.priceCents) + ' each' })]),
      el('div', { class: 'order-line order-total' }, [el('span', { text: 'Total' }), el('span', { text: formatMoney(booking.amountCents) })]),
    ]),
    form,
    backButton,
  ]);

  stopTimer();
  tick();
  holdTimer = setInterval(tick, 1000);
  return panel;
}

// ---- Step 3: paid ------------------------------------------------------
function buildPaidPanel(event, tier, booking) {
  return el('section', { class: 'panel', 'aria-label': 'Booking confirmed' }, [
    el('div', { class: 'done' }, [
      el('span', { class: 'done-mark' }, [icon('check', 32)]),
      el('h2', { text: "You're booked" }),
      el('p', { text: 'Your payment went through. Keep this reference.' }),
      el('span', { class: 'reference', text: booking.reference }),
    ]),
    el('div', { class: 'order' }, [
      el('span', { class: 'order-title', text: event.title }),
      el('div', { class: 'order-line' }, [el('span', { text: formatDate(event.startsAt) })]),
      el('div', { class: 'order-line' }, [el('span', { text: `${booking.quantity} × ${tier.name}` }), el('span', { text: 'Paid' })]),
      el('div', { class: 'order-line order-total' }, [el('span', { text: 'Total' }), el('span', { text: formatMoney(booking.amountCents) })]),
    ]),
    el('a', { class: 'btn btn-primary btn-block', href: '/tickets.html', text: 'View my tickets' }),
    el('a', { class: 'btn btn-block', href: '/', text: 'Browse more events' }),
  ]);
}

// ---- Start ---------------------------------------------------------------
// ?pay=REFERENCE comes from "My tickets", to finish paying for a booking that
// is still held. It only works for the attendee who made the booking.
async function resumePanel(event) {
  if (!payReference || user?.role !== 'attendee') return null;
  try {
    const booking = await getBooking(payReference);
    const tier = event.tiers.find((item) => item.id === booking.tierId);
    if (booking.eventId !== event.id || !tier) return null;
    if (booking.status === 'pending') return buildCheckoutPanel(event, tier, booking);
    if (booking.status === 'paid') return buildPaidPanel(event, tier, booking);
  } catch {
    // Not ours, or gone: fall back to the normal ticket panel.
  }
  return null;
}

async function start() {
  if (!eventId) {
    showMessage('No event chosen', 'Pick an event from the list.');
    return;
  }
  try {
    currentEvent = await getEvent(eventId);
  } catch (error) {
    if (error.code === 'NOT_FOUND') showMessage('We could not find that event', 'It may have been unpublished.');
    else showMessage('We could not load the event', friendlyError(error));
    return;
  }
  const resumed = await resumePanel(currentEvent);
  renderEvent(currentEvent, resumed ?? buildTicketPanel(currentEvent));
  if (payReference && !resumed && user?.role === 'attendee') {
    page.querySelector('.panel')?.carryMessage?.('That booking is no longer waiting for payment.');
  }
}

start();
