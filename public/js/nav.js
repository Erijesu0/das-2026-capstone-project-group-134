// The links in the page header. They depend on who is logged in.
// This only decides which links to SHOW. The server decides what is allowed.

import { el, clear } from './ui.js';
import { currentUser, clearSession } from './session.js';

// current: 'browse', 'tickets', 'organizer', 'checkin' or 'login'
export function renderNav(current) {
  const nav = document.getElementById('nav');
  if (!nav) return;
  const user = currentUser();
  clear(nav);

  const link = (key, href, text) => el('a', { href, text, 'aria-current': current === key ? 'page' : undefined });

  nav.append(link('browse', '/', 'Browse events'));
  if (user?.role === 'attendee') nav.append(link('tickets', '/tickets.html', 'My tickets'));
  if (user?.role === 'organizer') nav.append(link('organizer', '/organizer.html', 'My events'));
  if (user?.role === 'staff') nav.append(link('checkin', '/checkin.html', 'Check-in'));

  if (user) {
    nav.append(
      el('span', { class: 'nav-user' }, [
        el('span', { class: 'nav-name', text: user.name }),
        el('span', { class: 'role-tag', text: user.role }),
      ]),
      el('button', {
        type: 'button', class: 'nav-button', text: 'Log out',
        onclick: () => {
          clearSession();
          location.href = '/';
        },
      }),
    );
  } else {
    nav.append(link('login', '/login.html', 'Log in'));
  }
}
