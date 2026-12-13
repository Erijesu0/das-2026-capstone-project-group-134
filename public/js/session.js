// Who is logged in, kept in the browser.
//
// What is stored: the signed token the server gave us, and the user's public
// details (id, name, email, role). Never the password.
//
// Important: this is for the PAGE's comfort only (which links to show). The
// server checks the token and the role on every request. Anyone can edit what
// is stored here, and it changes nothing about what the server allows.

const KEY = 'gatherly.session';

// If the browser blocks storage (private window, blocked site data), keep the
// session in memory for this page only, and carry on.
let memory = null;

function readRaw() {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return memory;
  }
}

function writeRaw(value) {
  try {
    if (value === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, value);
  } catch {
    memory = value;
  }
}

// Reads the "exp" time (seconds) inside the token, only to log out early and
// politely. The server still decides whether a token is valid.
function isExpired(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(payload));
    return typeof claims.exp === 'number' && claims.exp * 1000 <= Date.now();
  } catch {
    return true;   // not a token we can read: treat it as no session
  }
}

export function getSession() {
  const raw = readRaw();
  if (!raw) return null;
  try {
    const session = JSON.parse(raw);
    if (!session?.token || !session?.user || isExpired(session.token)) {
      writeRaw(null);
      return null;
    }
    return session;
  } catch {
    writeRaw(null);
    return null;
  }
}

export function saveSession({ token, user }) {
  writeRaw(JSON.stringify({ token, user }));
}

export function clearSession() {
  memory = null;
  writeRaw(null);
}

export const getToken = () => getSession()?.token ?? null;
export const currentUser = () => getSession()?.user ?? null;

// Only same-site paths are allowed as a "go back to" address, so a link such as
// /login.html?next=https://evil.example cannot send someone to another site.
export function safeNext(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  return value;
}

export function loginUrl(next) {
  const target = safeNext(next ?? location.pathname + location.search);
  return target ? `/login.html?next=${encodeURIComponent(target)}` : '/login.html';
}

// Where a person lands after logging in.
export function homeFor(user) {
  if (user?.role === 'organizer') return '/organizer.html';
  if (user?.role === 'staff') return '/checkin.html';
  return '/';
}
