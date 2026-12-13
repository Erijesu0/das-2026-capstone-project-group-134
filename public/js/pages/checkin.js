// Staff check-in: admit people at the door by their ticket code.
// This page only talks to api.js, session.js and ui.js. It never calls fetch.
//
// The server does all the checking: is this staff member assigned to this
// event, is the code genuine, is it for this event, has it been used. This page
// only shows what the server says. Staff can paste a code, and where the browser
// can read QR codes (BarcodeDetector) they can also scan with the camera or from
// a photo.

import { listMyAssignments, checkIn } from '../api.js';
import { el, clear, formatDate, icon, friendlyError } from '../ui.js';
import { currentUser, loginUrl } from '../session.js';
import { renderNav } from '../nav.js';

renderNav('checkin');

const page = document.getElementById('page');
const ISO_TIME = /\d{4}-\d{2}-\d{2}T[\d:.]+Z/;

// What staff should do, for each answer the server can give.
const REFUSALS = {
  INVALID_TICKET: 'This is not a valid ticket. The code may have been edited or made up.',
  WRONG_EVENT: 'This ticket is for a different event.',
  TICKET_CANCELLED: 'This booking was cancelled or refunded, so the ticket is no longer valid.',
  FORBIDDEN: 'You are not assigned to this event. Ask the organizer to assign you.',
};

function message(title, text, actions = []) {
  clear(page);
  page.append(el('div', { class: 'empty' }, [el('h2', { text: title }), el('p', { text }), ...actions]));
}

function render(events) {
  const resultBox = el('div', { class: 'scan-result', role: 'status', 'aria-live': 'polite', hidden: true });
  const recentList = el('ul', { class: 'recent-list' });
  const recentBox = el('section', { class: 'recent', hidden: true, 'aria-labelledby': 'recent-title' }, [
    el('h2', { id: 'recent-title', class: 'section-title', text: 'This session' }),
    recentList,
  ]);

  const select = el('select', { id: 'scan-event', name: 'event' }, [
    events.length === 1 ? null : el('option', { value: '', text: 'Choose the event…' }),
    ...events.map((event) => el('option', { value: event.id, text: `${event.title}, ${formatDate(event.startsAt)}` })),
  ]);
  const codeInput = el('input', {
    id: 'scan-code', name: 'code', type: 'text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off',
    placeholder: 'Paste the ticket code, then Check in',
  });
  const submit = el('button', { type: 'submit', class: 'btn btn-primary btn-block', text: 'Check in' });
  const form = el('form', { class: 'stack', novalidate: true }, [
    el('div', { class: 'field' }, [el('label', { for: 'scan-event', text: 'Event' }), select]),
    el('div', { class: 'field' }, [el('label', { for: 'scan-code', text: 'Ticket code' }), codeInput]),
    submit,
  ]);

  // ---- Camera and photo scanning, only where the browser can read QR codes ----
  const video = el('video', { class: 'scan-video', playsinline: true, muted: true, hidden: true, 'aria-label': 'Camera view' });
  const scanTools = el('div', { class: 'scan-tools', hidden: true });
  let stream = null;
  let timer = null;
  let detector = null;

  function stopCamera() {
    if (timer) clearInterval(timer);
    timer = null;
    if (stream) for (const track of stream.getTracks()) track.stop();
    stream = null;
    video.srcObject = null;
    video.hidden = true;
    cameraButton.textContent = 'Scan with camera';
  }

  async function toggleCamera() {
    if (stream) {
      stopCamera();
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    } catch {
      show('warn', 'The camera is not available', 'Allow camera access in the browser, or paste the code instead.');
      return;
    }
    video.srcObject = stream;
    video.hidden = false;
    await video.play().catch(() => {});
    cameraButton.textContent = 'Stop camera';
    timer = setInterval(async () => {
      try {
        const [code] = await detector.detect(video);
        if (code?.rawValue) {
          stopCamera();
          await run(code.rawValue);
        }
      } catch {
        // No code in this frame. Try again on the next one.
      }
    }, 300);
  }

  async function scanPhoto(inputEvent) {
    const [file] = inputEvent.target.files;
    inputEvent.target.value = '';
    if (!file) return;
    try {
      const [code] = await detector.detect(await createImageBitmap(file));
      if (code?.rawValue) await run(code.rawValue);
      else show('warn', 'No QR code found', 'Try a clearer, closer photo, or paste the code.');
    } catch {
      show('warn', 'Could not read that photo', 'Try another photo, or paste the code.');
    }
  }

  const cameraButton = el('button', { type: 'button', class: 'btn', text: 'Scan with camera', onclick: toggleCamera });
  const photoInput = el('input', { id: 'scan-photo', type: 'file', accept: 'image/*', class: 'visually-hidden', onchange: scanPhoto });
  const photoLabel = el('label', { class: 'btn', for: 'scan-photo', text: 'Scan a photo' });
  scanTools.append(cameraButton, photoLabel, photoInput);

  if ('BarcodeDetector' in window) {
    Promise.resolve(window.BarcodeDetector.getSupportedFormats?.())
      .then((formats) => {
        if (formats && !formats.includes('qr_code')) return;
        detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        scanTools.hidden = false;
      })
      .catch(() => {});
  }

  // ---- Showing results ----------------------------------------------------
  function show(tone, title, text, detail) {
    clear(resultBox);
    resultBox.className = `scan-result is-${tone}`;
    resultBox.hidden = false;
    resultBox.append(
      el('span', { class: 'scan-mark' }, [icon(tone === 'ok' ? 'check' : 'alert', 28)]),
      el('div', {}, [
        el('h2', { class: 'scan-title', text: title }),
        el('p', { class: 'scan-text', text }),
        detail ? el('p', { class: 'scan-detail', text: detail }) : null,
      ]),
    );
  }

  function remember(tone, label) {
    recentBox.hidden = false;
    recentList.prepend(el('li', { class: `recent-item is-${tone}` }, [
      el('span', { class: 'recent-time', text: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) }),
      el('span', { text: label }),
    ]));
    while (recentList.children.length > 8) recentList.lastElementChild.remove();
  }

  let busy = false;
  async function run(raw) {
    const token = String(raw).trim();
    if (busy) return;
    if (!select.value) {
      show('warn', 'Choose the event first', 'Pick the event you are checking people in at.');
      select.focus();
      return;
    }
    if (!token) {
      show('warn', 'No code yet', 'Paste or scan the ticket code.');
      codeInput.focus();
      return;
    }
    busy = true;
    submit.disabled = true;
    submit.textContent = 'Checking…';
    try {
      const admitted = await checkIn({ token, eventId: select.value });
      const people = admitted.quantity === 1 ? '1 person' : `${admitted.quantity} people`;
      show('ok', `Admit ${people}`, `${admitted.quantity} × ${admitted.tierName ?? 'Ticket'}`, `Reference ${admitted.reference}, checked in at ${formatDate(admitted.checkedInAt)}.`);
      remember('ok', `${admitted.reference}: admitted ${people}`);
    } catch (error) {
      if (error.code === 'UNAUTHENTICATED') {
        location.href = loginUrl('/checkin.html');
        return;
      }
      if (error.code === 'ALREADY_CHECKED_IN') {
        // The server says when it was first used. Show that in a readable way.
        const text = error.message.replace(ISO_TIME, (iso) => formatDate(iso));
        show('bad', 'Do not admit: already used', text);
        remember('bad', 'Refused: already used');
      } else if (REFUSALS[error.code]) {
        show('bad', 'Do not admit', REFUSALS[error.code]);
        remember('bad', `Refused: ${error.code.toLowerCase().replaceAll('_', ' ')}`);
      } else {
        // Not about the ticket (no connection, too many attempts): try again.
        show('warn', 'Could not check this ticket', friendlyError(error));
      }
    } finally {
      busy = false;
      submit.disabled = false;
      submit.textContent = 'Check in';
      codeInput.value = '';
      codeInput.focus();
    }
  }

  form.addEventListener('submit', (submitEvent) => {
    submitEvent.preventDefault();
    run(codeInput.value);
  });

  clear(page);
  page.append(
    el('h1', { class: 'page-title', text: 'Check-in' }),
    el('div', { class: 'checkin-layout' }, [
      el('section', { class: 'card-panel', 'aria-label': 'Check a ticket' }, [
        form,
        scanTools,
        video,
      ]),
      el('div', { class: 'checkin-side' }, [resultBox, recentBox]),
    ]),
  );
  codeInput.focus();
}

// ---- Start ---------------------------------------------------------------
async function start() {
  const user = currentUser();
  if (!user) {
    message('Log in as staff', 'Check-in is for staff accounts that an organizer has assigned to an event.', [
      el('a', { class: 'btn btn-primary', href: loginUrl('/checkin.html'), text: 'Log in' }),
    ]);
    return;
  }
  if (user.role !== 'staff') {
    message('This page is for staff', `You are logged in as ${user.role === 'organizer' ? 'an organizer' : 'an attendee'}. Staff accounts check people in at the door.`, [
      el('a', { class: 'btn btn-primary', href: '/', text: 'Browse events' }),
    ]);
    return;
  }
  try {
    const { events } = await listMyAssignments();
    if (events.length === 0) {
      message('No events assigned yet', `Ask the organizer to assign you to an event using your email, ${user.email}.`, [
        el('button', { type: 'button', class: 'btn', text: 'Check again', onclick: start }),
      ]);
      return;
    }
    render(events);
  } catch (error) {
    if (error.code === 'UNAUTHENTICATED') {
      renderNav('checkin');
      message('Your session ended', 'Log in again to check people in.', [
        el('a', { class: 'btn btn-primary', href: loginUrl('/checkin.html'), text: 'Log in' }),
      ]);
      return;
    }
    message('We could not load your events', friendlyError(error), [
      el('button', { type: 'button', class: 'btn btn-primary', text: 'Try again', onclick: start }),
    ]);
  }
}

start();
