// The home page: browse, search, filter and sort events.
// This page only talks to api.js and ui.js. It never calls fetch.

import { listEvents } from '../api.js';
import {
  el, clear, formatDate, dateChip, priceLabel, lowestPriceCents, totalSeatsLeft, seatsBadge, artClass, icon,
} from '../ui.js';
import { renderNav } from '../nav.js';

renderNav('browse');

const form = document.getElementById('filters');
const statusEl = document.getElementById('status');
const listEl = document.getElementById('events');
const citySelect = document.getElementById('city');

let latestRequest = 0;     // so a slow, older answer never overwrites a newer one
let citiesFilled = false;

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('is-error', isError);
}

function hasActiveFilters(filters) {
  return Boolean(filters.q || filters.city || Number.isFinite(filters.maxPriceCents) || filters.onlyAvailable);
}

// Reads the form. Returns { error } if the price is not a sensible number.
function readFilters() {
  const data = new FormData(form);
  const filters = {
    q: String(data.get('q') ?? '').trim(),
    city: String(data.get('city') ?? ''),
    sort: String(data.get('sort') ?? 'date'),
    onlyAvailable: form.elements.onlyAvailable.checked,
  };
  const rawPrice = String(data.get('maxPrice') ?? '').trim();
  if (rawPrice !== '') {
    const naira = Number(rawPrice);
    if (!Number.isFinite(naira) || naira < 0) return { error: 'Enter a maximum price of 0 or more.' };
    filters.maxPriceCents = Math.round(naira * 100);   // whole cents, never decimals
  }
  return { filters };
}

function fillCities(events) {
  const cities = [...new Set(events.map((event) => event.city))].sort();
  for (const city of cities) citySelect.append(el('option', { value: city, text: city }));
  citiesFilled = true;
}

function eventCard(event) {
  const left = totalSeatsLeft(event);
  const badge = seatsBadge(left);
  const chip = dateChip(event.startsAt);
  const href = `/event.html?id=${encodeURIComponent(event.id)}`;

  return el('li', { class: 'card' }, [
    el('div', { class: `cover ${artClass(event.id)}` }, [
      el('span', { class: `badge badge-${badge.tone}`, text: badge.text }),
      el('div', { class: 'chip', 'aria-hidden': 'true' }, [
        el('span', { class: 'chip-month', text: chip.month }),
        el('span', { class: 'chip-day', text: chip.day }),
      ]),
    ]),
    el('div', { class: 'card-body' }, [
      el('h3', { class: 'card-title' }, [el('a', { href, text: event.title })]),
      el('p', { class: 'meta' }, [icon('calendar', 16), el('span', { text: formatDate(event.startsAt) })]),
      el('p', { class: 'meta' }, [icon('pin', 16), el('span', { text: `${event.venue}, ${event.city}` })]),
      el('div', { class: 'card-foot' }, [
        el('div', {}, [
          el('span', { class: 'price-from', text: 'From' }),
          el('span', { class: 'price', text: priceLabel(lowestPriceCents(event)) }),
        ]),
        el('a', {
          class: left === 0 ? 'btn' : 'btn btn-primary',
          href,
          text: left === 0 ? 'View event' : 'Get tickets',
          'aria-label': `${left === 0 ? 'View' : 'Get tickets for'} ${event.title}`,
        }),
      ]),
    ]),
  ]);
}

function render(events, filters) {
  clear(listEl);
  if (events.length === 0) {
    listEl.append(el('li', { class: 'empty' }, [
      el('h3', { text: 'No events match that search' }),
      el('p', { text: 'Try a different word, city or price.' }),
      hasActiveFilters(filters)
        ? el('button', { type: 'button', class: 'btn', text: 'Clear filters', onclick: resetFilters })
        : null,
    ]));
    setStatus('No events found.');
    return;
  }
  for (const event of events) listEl.append(eventCard(event));
  setStatus(events.length === 1 ? '1 event' : `${events.length} events`);
}

async function load() {
  const parsed = readFilters();
  if (parsed.error) {
    setStatus(parsed.error, true);
    document.getElementById('maxPrice').setAttribute('aria-invalid', 'true');
    return;
  }
  document.getElementById('maxPrice').removeAttribute('aria-invalid');

  const request = ++latestRequest;
  listEl.setAttribute('aria-busy', 'true');
  setStatus('Loading events…');
  try {
    const { events } = await listEvents(parsed.filters);
    if (request !== latestRequest) return;
    if (!citiesFilled && !hasActiveFilters(parsed.filters)) fillCities(events);
    render(events, parsed.filters);
  } catch (error) {
    if (request !== latestRequest) return;
    clear(listEl);
    setStatus(error.code === 'NETWORK' ? error.message : 'We could not load the events. Try again.', true);
    listEl.append(el('li', { class: 'empty' }, [
      el('button', { type: 'button', class: 'btn btn-primary', text: 'Try again', onclick: load }),
    ]));
  } finally {
    if (request === latestRequest) listEl.removeAttribute('aria-busy');
  }
}

function resetFilters() {
  form.reset();
  load();
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  load();
});
// Selects and the checkbox apply straight away. Text and price wait for Search.
for (const name of ['city', 'sort', 'onlyAvailable']) {
  form.elements[name].addEventListener('change', load);
}

load();
