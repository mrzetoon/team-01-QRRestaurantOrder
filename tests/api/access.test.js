// C3 Access Control over HTTP. Owner: Isaiah Bueno-Hernandez.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startSystem, client, loggedIn } = require('../helpers/harness');

let sys;
test.before(async () => { sys = await startSystem(); });
test.after(() => sys && sys.stop());

// Every staff and manager endpoint the server registers, read from Express itself so a new
// endpoint cannot be added without this test seeing it.
function protectedRoutes() {
  const out = [];
  for (const layer of sys.app._router.stack) {
    if (layer.name !== 'router' || !layer.handle.stack) continue;
    const prefix = layer.regexp.source.includes('staff') ? '/api/staff' : layer.regexp.source.includes('manager') ? '/api/manager' : null;
    if (!prefix) continue;
    for (const l of layer.handle.stack) {
      if (!l.route) continue;
      for (const method of Object.keys(l.route.methods)) {
        out.push({ method: method.toUpperCase(), path: prefix + l.route.path.replace(/:id/g, '1'), role: prefix.endsWith('manager') ? 'manager' : 'staff' });
      }
    }
  }
  return out;
}

async function call(c, r) {
  const fn = { GET: c.get, POST: c.post, PUT: c.put, PATCH: c.patch, DELETE: c.del }[r.method];
  return r.method === 'GET' || r.method === 'DELETE' ? fn(r.path) : fn(r.path, {});
}

test('T14 every staff and manager endpoint refuses a request with no session (401)', async () => {
  // Oracle: QR-05 ("100% of staff and manager server endpoints shall reject requests without a
  // valid session") and QAS-3 ("every request is refused; nothing changes").
  const routes = protectedRoutes();
  assert.ok(routes.length >= 18, `found only ${routes.length} protected routes`);
  const anon = client(sys.base);
  const before = sys.db.prepare('SELECT COUNT(*) AS n FROM items WHERE deleted = 0').get().n;
  for (const r of routes) {
    const res = await call(anon, r);
    assert.equal(res.status, 401, `${r.method} ${r.path} returned ${res.status}`);
  }
  assert.equal(sys.db.prepare('SELECT COUNT(*) AS n FROM items WHERE deleted = 0').get().n, before);
});

test('T15 every manager-only endpoint refuses a Staff session (403)', async () => {
  // Oracle: QR-05 ("manager-only endpoints shall reject Staff-role sessions"), QAS-3.
  const staff = await loggedIn(sys, 'staff');
  const managerRoutes = protectedRoutes().filter((r) => r.role === 'manager');
  assert.ok(managerRoutes.length >= 7);
  for (const r of managerRoutes) {
    const res = await call(staff, r);
    assert.equal(res.status, 403, `${r.method} ${r.path} returned ${res.status}`);
  }
});

test('T16 a wrong password is refused; a right one gives an HttpOnly session cookie', async () => {
  // Oracle: FR-14 (log in with a username and password) and P2 6.4 (session cookie HttpOnly).
  const c = client(sys.base);
  assert.equal((await c.post('/api/auth/login', { username: 'server1', password: 'wrong-password' })).status, 401);
  assert.equal((await c.post('/api/auth/login', { username: 'nobody', password: 'whatever1' })).status, 401);
  const ok = await c.post('/api/auth/login', { username: 'server1', password: sys.passwords.staff });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie'), /HttpOnly/);
  assert.match(ok.headers.get('set-cookie'), /SameSite=Strict/);
  assert.equal((await c.get('/api/staff/queue')).status, 200);
});

test('T17 a session stops working after logout and after 8 hours', async () => {
  // Oracle: UC-03 alternate *a ("the staff member's session has expired … asks them to log in
  // again"); the 8-hour lifetime is our design value (C3), documented in §3.3.
  const c = await loggedIn(sys, 'staff');
  await c.post('/api/auth/logout');
  assert.equal((await c.get('/api/staff/queue')).status, 401);
  const d = await loggedIn(sys, 'staff');
  sys.clock.advanceMinutes(8 * 60 - 1);
  assert.equal((await d.get('/api/staff/queue')).status, 200);
  sys.clock.advanceMinutes(2);
  assert.equal((await d.get('/api/staff/queue')).status, 401);
});

test('T18 staff and manager pages redirect to the login page when logged out', async () => {
  // Oracle: FR-14 acceptance — "open every staff/manager page in a logged-out browser: each
  // redirects to the login page".
  const anon = client(sys.base);
  for (const page of ['/staff', '/manager']) {
    const r = await anon.get(page);
    assert.equal(r.status, 302, page);
    assert.match(r.headers.get('location'), /^\/login\.html/);
  }
  const staff = await loggedIn(sys, 'staff');
  assert.equal((await staff.get('/staff')).status, 200);
  assert.equal((await staff.get('/manager')).status, 302); // Staff may not open the manager page
});

test('T19 stored passwords are salted hashes, never the password itself', () => {
  // Oracle: QR-05 / QAS-3 (security of staff accounts) — a password stored in clear would
  // let anyone who reads the database log in.
  const rows = sys.db.prepare('SELECT password_hash FROM users').all();
  for (const r of rows) {
    assert.match(r.password_hash, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    assert.ok(!r.password_hash.includes(sys.passwords.staff) && !r.password_hash.includes(sys.passwords.manager));
  }
});
