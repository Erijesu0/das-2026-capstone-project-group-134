// Organizer dashboard: create events, add ticket tiers, publish and unpublish.
// This page only talks to api.js, session.js and ui.js. It never calls fetch.
//
// Hiding this page from other roles is politeness. The real checks are on the
// server: only an organizer can create, and only the owner can change an event.

import {
  createEvent, addTier, publishEvent, unpublishEvent, listMyEvents, listEventStaff, assignStaff,
} from '../api.js';
import {
  el, clear, formatDate, formatMoney, priceLabel, artClass, icon, friendlyError, nairaToCents,
} from '../ui.js';
import { currentUser, loginUrl } from '../session.js';
import { renderNav } from '../nav.js';

renderNav('organizer');

const page = document.getElementById('page');
const PAGE_SIZE = 20;

let events = [];
let total = 0;
let listEl = null;
let countEl = null;
let moreButton = null;

function message(title, text, actions = []) {
  clear(page);
  page.append(el('div', { class: 'empty' }, [el('h2', { text: title }), el('p', { text }), ...actions]));
}

// A small helper: a labelled input, with its own error line.
function field(id, label, attrs = {}) {
  const { hint, ...inputAttrs } = attrs;
  const input = el('input', { id, name: id, ...inputAttrs });
  const hintNode = hint ? el('span', { class: 'hint', text: hint }) : null;
  return { input, node: el('div', { class: 'field' }, [el('label', { for: id, text: label }), input, hintNode]) };
}

function errorBox() {
  const text = el('span');
  const node = el('p', { class: 'alert', role: 'alert', hidden: true }, [icon('alert'), text]);
  return {
    node,
    show(message_) { text.textContent = message_; node.hidden = false; },
    hide() { node.hidden = true; text.textContent = ''; },
  };
}

// ---- Create an event ---------------------------------------------------
function createForm() {
  const title = field('ev-title', 'Event title', { type: 'text', autocomplete: 'off' });
  const city = field('ev-city', 'City', { type: 'text', autocomplete: 'off' });
  const venue = field('ev-venue', 'Venue', { type: 'text', autocomplete: 'off' });
  const starts = field('ev-starts', 'Date and time', { type: 'datetime-local' });
  const error = errorBox();
  const submit = el('button', { type: 'submit', class: 'btn btn-primary', text: 'Create draft event' });

  const form = el('form', { class: 'stack', novalidate: true }, [
    title.node, city.node, venue.node, starts.node, error.node, submit,
  ]);

  form.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    error.hide();
    for (const { input } of [title, city, venue, starts]) input.removeAttribute('aria-invalid');

    const fail = (text, input) => {
      error.show(text);
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    };
    if (!title.input.value.trim()) return fail('Enter the event title.', title.input);
    if (!city.input.value.trim()) return fail('Enter the city.', city.input);
    if (!venue.input.value.trim()) return fail('Enter the venue.', venue.input);
    const when = new Date(starts.input.value);
    if (!starts.input.value || Number.isNaN(when.getTime())) return fail('Pick a date and time.', starts.input);

    submit.disabled = true;
    submit.textContent = 'Creating…';
    try {
      const created = await createEvent({
        title: title.input.value.trim(),
        city: city.input.value.trim(),
        venue: venue.input.value.trim(),
        startsAt: when.toISOString(),
      });
      events.unshift(created);
      total += 1;
      form.reset();
      renderEvents();
      listEl.querySelector('.org-event')?.querySelector('h3')?.focus();
    } catch (caught) {
      if (caught.code === 'UNAUTHENTICATED') {
        location.href = loginUrl('/organizer.html');
        return;
      }
      error.show(friendlyError(caught));
    } finally {
      submit.disabled = false;
      submit.textContent = 'Create draft event';
    }
  });

  return el('section', { class: 'card-panel create-card', 'aria-labelledby': 'create-title' }, [
    el('h2', { id: 'create-title', text: 'Create an event' }),
    el('p', { class: 'panel-hint', text: 'It starts as a draft. Add ticket tiers, then publish it so people can find it.' }),
    form,
  ]);
}

// ---- One event card -----------------------------------------------------
function eventCard(event) {
  const isPublished = event.status === 'published';
  const note = errorBox();
  const tiersEl = el('ul', { class: 'tier-list' });
  const actionRow = el('div', { class: 'booking-actions' });

  function renderTiers() {
    clear(tiersEl);
    if (event.tiers.length === 0) {
      tiersEl.append(el('li', { class: 'tier-empty', text: 'No ticket tiers yet. Add one below.' }));
    }
    for (const tier of event.tiers) {
      tiersEl.append(el('li', { class: 'tier-item' }, [
        el('span', { class: 'tier-item-name', text: tier.name }),
        el('span', { text: priceLabel(tier.priceCents) }),
        el('span', { class: 'tier-item-sold', text: `${tier.sold} of ${tier.capacity} sold` }),
      ]));
    }
  }

  const publishButton = el('button', { type: 'button', class: isPublished ? 'btn' : 'btn btn-primary', onclick: togglePublish });
  function renderActions() {
    clear(actionRow);
    publishButton.textContent = isPublished ? 'Unpublish' : 'Publish event';
    publishButton.disabled = !isPublished && event.tiers.length === 0;
    actionRow.append(publishButton);
    if (isPublished) {
      actionRow.append(el('a', { class: 'btn', href: `/event.html?id=${encodeURIComponent(event.id)}`, text: 'View public page' }));
    } else if (event.tiers.length === 0) {
      actionRow.append(el('span', { class: 'panel-hint', text: 'Add a ticket tier to publish.' }));
    }
    actionRow.append(staffToggle);
  }

  async function togglePublish() {
    note.hide();
    publishButton.disabled = true;
    publishButton.textContent = isPublished ? 'Unpublishing…' : 'Publishing…';
    try {
      const updated = await (isPublished ? unpublishEvent(event.id) : publishEvent(event.id));
      replaceEvent(updated);
    } catch (error) {
      if (error.code === 'UNAUTHENTICATED') {
        location.href = loginUrl('/organizer.html');
        return;
      }
      note.show(friendlyError(error));
      renderActions();
    }
  }

  // Add a tier. The price is typed in naira and sent as whole cents.
  const tierName = field(`tier-name-${event.id}`, 'Tier name', { type: 'text', placeholder: 'General', autocomplete: 'off' });
  const tierPrice = field(`tier-price-${event.id}`, 'Price (₦, 0 is free)', { type: 'text', inputmode: 'decimal', placeholder: '5000' });
  const tierCapacity = field(`tier-cap-${event.id}`, 'Seats', { type: 'text', inputmode: 'numeric', placeholder: '100' });
  const tierSubmit = el('button', { type: 'submit', class: 'btn', text: 'Add tier' }, []);
  const tierForm = el('form', { class: 'tier-form', novalidate: true }, [tierName.node, tierPrice.node, tierCapacity.node, tierSubmit]);

  tierForm.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    note.hide();
    for (const { input } of [tierName, tierPrice, tierCapacity]) input.removeAttribute('aria-invalid');
    const fail = (text, input) => {
      note.show(text);
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    };
    const name = tierName.input.value.trim();
    const priceCents = nairaToCents(tierPrice.input.value);
    const capacityText = tierCapacity.input.value.trim();
    const capacity = Number(capacityText);
    if (!name) return fail('Enter a name for the tier, for example General or VIP.', tierName.input);
    if (Number.isNaN(priceCents)) return fail('Enter a price of 0 or more, in naira.', tierPrice.input);
    if (capacityText === '' || !Number.isInteger(capacity) || capacity < 1) return fail('Enter a whole number of seats, 1 or more.', tierCapacity.input);

    tierSubmit.disabled = true;
    tierSubmit.textContent = 'Adding…';
    try {
      const tier = await addTier(event.id, { name, priceCents, capacity });
      event.tiers.push(tier);
      tierForm.reset();
      renderTiers();
      renderActions();
      updateSummary();
    } catch (error) {
      if (error.code === 'UNAUTHENTICATED') {
        location.href = loginUrl('/organizer.html');
        return;
      }
      note.show(friendlyError(error));
    } finally {
      tierSubmit.disabled = false;
      tierSubmit.textContent = 'Add tier';
    }
  });

  // Door staff. Loaded only when the organizer opens this section, so a long
  // list of events does not send a request per event.
  const staffList = el('ul', { class: 'staff-list' });
  const staffNote = errorBox();
  const staffEmail = field(`staff-email-${event.id}`, 'Staff email', { type: 'email', autocomplete: 'off', placeholder: 'sam@example.com' });
  const assignButton = el('button', { type: 'submit', class: 'btn', text: 'Assign' });
  const staffForm = el('form', { class: 'staff-form', novalidate: true }, [staffEmail.node, assignButton]);
  const staffBox = el('div', { class: 'staff-box', hidden: true }, [
    el('h4', { class: 'staff-title', text: 'Door staff' }),
    el('p', { class: 'panel-hint', text: 'Staff sign up with a Staff account first. They can check people in only at events you assign them to.' }),
    staffList,
    staffForm,
    staffNote.node,
  ]);
  let staffLoaded = false;

  function renderStaff(people) {
    clear(staffList);
    if (people.length === 0) staffList.append(el('li', { class: 'tier-empty', text: 'No staff assigned yet.' }));
    for (const person of people) {
      staffList.append(el('li', { class: 'tier-item' }, [
        el('span', { class: 'tier-item-name', text: person.name }),
        el('span', { class: 'tier-item-sold', text: person.email }),
      ]));
    }
  }

  const staffToggle = el('button', { type: 'button', class: 'btn', text: 'Door staff', onclick: toggleStaff });
  async function toggleStaff() {
    staffNote.hide();
    if (!staffBox.hidden) {
      staffBox.hidden = true;
      return;
    }
    staffBox.hidden = false;
    if (staffLoaded) return;
    staffToggle.disabled = true;
    try {
      const { staff } = await listEventStaff(event.id);
      renderStaff(staff);
      staffLoaded = true;
    } catch (error) {
      staffBox.hidden = true;
      note.show(friendlyError(error));
    } finally {
      staffToggle.disabled = false;
    }
  }

  staffForm.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    staffNote.hide();
    staffEmail.input.removeAttribute('aria-invalid');
    const email = staffEmail.input.value.trim();
    if (!email.includes('@')) {
      staffNote.show('Enter the email the staff member signed up with.');
      staffEmail.input.setAttribute('aria-invalid', 'true');
      staffEmail.input.focus();
      return;
    }
    assignButton.disabled = true;
    assignButton.textContent = 'Assigning…';
    try {
      await assignStaff(event.id, email);
      const { staff } = await listEventStaff(event.id);
      renderStaff(staff);
      staffLoaded = true;
      staffForm.reset();
    } catch (error) {
      staffNote.show(error.code === 'NOT_FOUND'
        ? 'No staff account has that email. They need to sign up as Staff first.'
        : friendlyError(error));
    } finally {
      assignButton.disabled = false;
      assignButton.textContent = 'Assign';
    }
  });

  const sold = el('span');
  function updateSummary() {
    const capacity = event.tiers.reduce((sum, tier) => sum + tier.capacity, 0);
    const soldCount = event.tiers.reduce((sum, tier) => sum + tier.sold, 0);
    sold.textContent = capacity === 0 ? 'No tickets yet' : `${soldCount} of ${capacity} tickets sold`;
  }

  const card = el('li', { class: 'org-event' }, [
    el('div', { class: `org-art ${artClass(event.id)}`, 'aria-hidden': 'true' }),
    el('div', { class: 'org-body' }, [
      el('div', { class: 'booking-top' }, [
        el('h3', { class: 'booking-title', tabindex: '-1', text: event.title }),
        el('span', { class: `badge badge-${isPublished ? 'good' : 'low'}`, text: isPublished ? 'Published' : 'Draft' }),
      ]),
      el('p', { class: 'meta' }, [icon('calendar', 16), el('span', { text: formatDate(event.startsAt) })]),
      el('p', { class: 'meta' }, [icon('pin', 16), el('span', { text: [event.venue, event.city].filter(Boolean).join(', ') })]),
      el('p', { class: 'meta' }, [icon('ticket', 16), sold]),
      tiersEl,
      tierForm,
      note.node,
      actionRow,
      staffBox,
    ]),
  ]);

  renderTiers();
  renderActions();
  updateSummary();
  return card;
}

function replaceEvent(updated) {
  const index = events.findIndex((event) => event.id === updated.id);
  if (index === -1) return;
  events[index] = updated;
  const old = listEl.children[index];
  const fresh = eventCard(updated);
  old.replaceWith(fresh);
  fresh.querySelector('h3').focus();
}

function renderEvents() {
  clear(listEl);
  if (events.length === 0) {
    listEl.append(el('li', { class: 'empty' }, [
      el('h3', { text: 'No events yet' }),
      el('p', { text: 'Create your first event on the left. It stays a draft until you publish it.' }),
    ]));
  }
  for (const event of events) listEl.append(eventCard(event));
  countEl.textContent = total === 0 ? '' : `Showing ${events.length} of ${total}`;
  moreButton.hidden = events.length >= total;
}

async function loadMore() {
  moreButton.disabled = true;
  moreButton.textContent = 'Loading…';
  try {
    const data = await listMyEvents({ limit: PAGE_SIZE, offset: events.length });
    total = data.total;
    events.push(...data.events);
    renderEvents();
  } catch (error) {
    countEl.textContent = friendlyError(error);
  } finally {
    moreButton.disabled = false;
    moreButton.textContent = 'Load more';
  }
}

function renderPage() {
  clear(page);
  countEl = el('p', { class: 'status', role: 'status' });
  listEl = el('ul', { class: 'org-list' });
  moreButton = el('button', { type: 'button', class: 'btn', text: 'Load more', onclick: loadMore });
  page.append(
    el('h1', { class: 'page-title', text: 'My events' }),
    el('div', { class: 'org-layout' }, [
      createForm(),
      el('section', { class: 'org-events', 'aria-labelledby': 'list-title' }, [
        el('div', { class: 'results-head' }, [el('h2', { id: 'list-title', text: 'Your events' }), countEl]),
        listEl,
        el('div', { class: 'more-row' }, [moreButton]),
      ]),
    ]),
  );
  renderEvents();
}

// ---- Start ---------------------------------------------------------------
async function start() {
  const user = currentUser();
  if (!user) {
    message('Log in as an organizer', 'Create and publish events with an organizer account.', [
      el('a', { class: 'btn btn-primary', href: loginUrl('/organizer.html'), text: 'Log in or sign up' }),
    ]);
    return;
  }
  if (user.role !== 'organizer') {
    message('This page is for organizers', `You are logged in as ${user.role === 'attendee' ? 'an attendee' : 'a staff member'}. Sign up with an organizer account to create events.`, [
      el('a', { class: 'btn btn-primary', href: '/', text: 'Browse events' }),
    ]);
    return;
  }
  try {
    const data = await listMyEvents({ limit: PAGE_SIZE, offset: 0 });
    events = data.events;
    total = data.total;
  } catch (error) {
    if (error.code === 'UNAUTHENTICATED') {
      renderNav('organizer');
      message('Your session ended', 'Log in again to manage your events.', [
        el('a', { class: 'btn btn-primary', href: loginUrl('/organizer.html'), text: 'Log in' }),
      ]);
      return;
    }
    message('We could not load your events', friendlyError(error), [
      el('button', { type: 'button', class: 'btn btn-primary', text: 'Try again', onclick: start }),
    ]);
    return;
  }
  renderPage();
}

start();
