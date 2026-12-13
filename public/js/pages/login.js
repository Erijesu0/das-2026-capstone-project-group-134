// Log in and sign up on one page.
// This page only talks to api.js, session.js and ui.js. It never calls fetch.
//
// After a successful answer we store the token (session.js) and go on to the
// page the person came from, or to the right home for their role.

import { login, signup } from '../api.js';
import { el, clear, icon, friendlyError } from '../ui.js';
import { currentUser, saveSession, clearSession, safeNext, homeFor } from '../session.js';
import { renderNav } from '../nav.js';

renderNav('login');

const page = document.getElementById('page');
const next = safeNext(new URLSearchParams(location.search).get('next'));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ROLES = [
  { value: 'attendee', title: 'Attendee', text: 'Browse events, book and pay.' },
  { value: 'organizer', title: 'Organizer', text: 'Create events and sell tickets.' },
  { value: 'staff', title: 'Staff', text: 'Check people in at the door. An organizer assigns you to an event.' },
];

let mode = 'login';   // 'login' or 'signup'

function alreadyLoggedIn(user) {
  clear(page);
  page.append(el('section', { class: 'card-panel auth-card' }, [
    el('h1', { text: `You are logged in` }),
    el('p', { class: 'lead-dark' }, [`Signed in as `, el('strong', { text: user.name }), ` (${user.role}).`]),
    el('a', { class: 'btn btn-primary btn-block', href: next ?? homeFor(user), text: 'Continue' }),
    el('button', {
      type: 'button', class: 'btn btn-block', text: 'Log out',
      onclick: () => {
        clearSession();
        renderNav('login');
        render();
      },
    }),
  ]));
}

function render() {
  const user = currentUser();
  if (user) {
    alreadyLoggedIn(user);
    return;
  }
  const isSignup = mode === 'signup';
  document.title = `${isSignup ? 'Create an account' : 'Log in'} | Gatherly`;
  clear(page);

  const errorText = el('span');
  const errorBox = el('p', { class: 'alert', role: 'alert', hidden: true }, [icon('alert'), errorText]);
  const showError = (message, input) => {
    errorText.textContent = message;
    errorBox.hidden = false;
    if (input) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    }
  };

  const nameInput = el('input', { id: 'name', name: 'name', type: 'text', autocomplete: 'name' });
  const emailInput = el('input', { id: 'email', name: 'email', type: 'email', autocomplete: 'email', inputmode: 'email' });
  const passwordInput = el('input', {
    id: 'password', name: 'password', type: 'password', autocomplete: isSignup ? 'new-password' : 'current-password',
  });
  const showPassword = el('input', {
    id: 'show-password', type: 'checkbox',
    onchange: () => { passwordInput.type = showPassword.checked ? 'text' : 'password'; },
  });
  const submit = el('button', { type: 'submit', class: 'btn btn-primary btn-block', text: isSignup ? 'Create account' : 'Log in' });

  const roleInputs = ROLES.map((role) => el('input', {
    type: 'radio', name: 'role', value: role.value, id: `role-${role.value}`, checked: role.value === 'attendee',
  }));

  const form = el('form', { class: 'stack', novalidate: true }, [
    isSignup ? el('div', { class: 'field' }, [el('label', { for: 'name', text: 'Your name' }), nameInput]) : null,
    el('div', { class: 'field' }, [el('label', { for: 'email', text: 'Email' }), emailInput]),
    el('div', { class: 'field' }, [
      el('label', { for: 'password', text: 'Password' }),
      passwordInput,
      isSignup ? el('span', { class: 'hint', text: 'At least 8 characters.' }) : null,
    ]),
    el('label', { class: 'check', for: 'show-password' }, [showPassword, el('span', { text: 'Show password' })]),
    isSignup
      ? el('fieldset', { class: 'roles' }, [
          el('legend', { text: 'I want to…' }),
          ...ROLES.map((role, index) => el('label', { class: 'role-card', for: `role-${role.value}` }, [
            roleInputs[index],
            el('span', { class: 'role-text' }, [
              el('span', { class: 'role-title', text: role.title }),
              el('span', { class: 'role-note', text: role.text }),
            ]),
          ])),
        ])
      : null,
    errorBox,
    submit,
  ]);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    for (const input of [nameInput, emailInput, passwordInput]) input.removeAttribute('aria-invalid');

    const email = emailInput.value.trim();
    const password = passwordInput.value;
    const name = nameInput.value.trim();

    // Quick checks so the person gets help before we ask the server. The server
    // checks everything again: this is for comfort, not for safety.
    if (isSignup && !name) return showError('Enter your name.', nameInput);
    if (!EMAIL.test(email)) return showError('Enter a valid email address.', emailInput);
    if (isSignup && password.length < 8) return showError('Choose a password of at least 8 characters.', passwordInput);
    if (!password) return showError('Enter your password.', passwordInput);

    submit.disabled = true;
    submit.textContent = isSignup ? 'Creating account…' : 'Logging in…';
    try {
      const role = roleInputs.find((input) => input.checked)?.value ?? 'attendee';
      const session = isSignup ? await signup({ name, email, password, role }) : await login({ email, password });
      saveSession(session);
      location.href = next ?? homeFor(session.user);
    } catch (error) {
      submit.disabled = false;
      submit.textContent = isSignup ? 'Create account' : 'Log in';
      if (error.code === 'INVALID_CREDENTIALS') {
        // The server gives the same answer for a wrong password and an unknown
        // email on purpose, and so does this message.
        showError('Wrong email or password.', passwordInput);
      } else if (error.code === 'EMAIL_TAKEN') {
        showError('That email is already registered. Try logging in instead.', emailInput);
      } else {
        showError(friendlyError(error));
      }
    }
  });

  const switchLink = el('button', {
    type: 'button', class: 'link-button',
    text: isSignup ? 'I already have an account. Log in' : 'New here? Create an account',
    onclick: () => {
      mode = isSignup ? 'login' : 'signup';
      render();
      page.querySelector('h1').focus();
    },
  });

  const heading = el('h1', { text: isSignup ? 'Create your account' : 'Welcome back', tabindex: '-1' });
  page.append(el('section', { class: 'card-panel auth-card' }, [
    heading,
    el('p', { class: 'lead-dark', text: isSignup ? 'Pick the kind of account you need. You can use any email, this is a class project.' : 'Log in to book tickets or manage your events.' }),
    form,
    el('div', { class: 'auth-switch' }, [switchLink]),
  ]));
}

render();
