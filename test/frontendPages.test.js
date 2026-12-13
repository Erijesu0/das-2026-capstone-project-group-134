// Build 7: rules for the website files, checked without a browser.
// They protect the three promises the pages make:
//   1. Only api.js talks to the network.
//   2. Data goes into the page as text, never as HTML.
//   3. The strict content security policy (Build 9) is never broken:
//      no inline scripts, no inline styles.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));

function filesUnder(directory, extension) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return filesUnder(path, extension);
    return path.endsWith(extension) ? [path] : [];
  });
}

// qr.js is vendored third-party code, treated as a black box (the brief says so). The
// rules below are for OUR code, and a separate test makes sure only qrImage.js uses it.
const scripts = filesUnder(join(PUBLIC, 'js'), '.js').filter((path) => !path.endsWith(join('js', 'qr.js')));
// docs.html is the API reference page. It is not ours and has its own, looser policy.
const pages = readdirSync(PUBLIC).filter((name) => name.endsWith('.html') && name !== 'docs.html');
const read = (path) => readFileSync(path, 'utf8');
// The same file without whole-line comments, so a comment cannot trip a rule about code.
const code = (path) => read(path).replace(/^\s*\/\/.*$/gm, '');

describe('the website files', () => {
  it('has the pages Build 7 asks for', () => {
    for (const name of ['index.html', 'event.html', 'login.html', 'tickets.html', 'organizer.html', 'checkin.html']) {
      assert.ok(pages.includes(name), `${name} is missing`);
    }
  });

  it('calls fetch only in api.js', () => {
    for (const path of scripts) {
      const uses = /\bfetch\s*\(/.test(read(path));
      if (path.endsWith(join('js', 'api.js'))) assert.ok(uses, 'api.js should call fetch');
      else assert.equal(uses, false, `${path} must go through api.js`);
    }
  });

  it('never puts data into the page as HTML', () => {
    for (const path of scripts) {
      assert.doesNotMatch(read(path), /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, `${path} builds HTML from text`);
    }
  });

  it('never stores or sends a password anywhere but the login and signup calls', () => {
    for (const path of scripts) {
      if (path.endsWith('api.js') || path.endsWith(join('pages', 'login.js'))) continue;
      assert.doesNotMatch(code(path), /password/i, `${path} should not touch passwords`);
    }
    assert.doesNotMatch(code(join(PUBLIC, 'js', 'session.js')), /password/i);
  });

  it('has no inline scripts, inline styles or inline event handlers', () => {
    for (const name of pages) {
      const html = read(join(PUBLIC, name));
      assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/i, `${name} has an inline script`);
      assert.doesNotMatch(html, /\sstyle\s*=/i, `${name} has an inline style`);
      assert.doesNotMatch(html, /\son[a-z]+\s*=/i, `${name} has an inline event handler`);
    }
    for (const path of scripts) {
      assert.doesNotMatch(read(path), /\.style\.|setAttribute\(\s*['"]style['"]/, `${path} sets an inline style`);
    }
  });

  it('keeps the vendored QR library behind one small file', () => {
    const users = filesUnder(join(PUBLIC, 'js'), '.js').filter((path) => /from\s+['"][^'"]*\/qr\.js['"]|from\s+['"]\.\/qr\.js['"]/.test(read(path)));
    assert.deepEqual(users.map((path) => path.split('/').pop()), ['qrImage.js']);
    assert.match(read(join(PUBLIC, 'js', 'qr.js')), /MIT/, 'keep the license notice');
  });

  it('never puts the ticket code anywhere but the screen', () => {
    // A ticket code is as good as a ticket. It must not be stored in the browser or put in an address.
    for (const name of ['tickets.js', 'checkin.js']) {
      const text = code(join(PUBLIC, 'js', 'pages', name));
      assert.doesNotMatch(text, /localStorage|sessionStorage|location\.(href|search)\s*=\s*[^;]*token/i, `${name} must not store or redirect with a ticket code`);
    }
  });

  it('only loads files from its own site', () => {
    for (const name of pages) {
      const html = read(join(PUBLIC, name));
      assert.doesNotMatch(html, /(?:src|href)\s*=\s*["']https?:\/\//i, `${name} loads something from outside`);
    }
  });
});
