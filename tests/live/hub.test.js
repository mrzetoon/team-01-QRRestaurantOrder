// C7 Live Update Hub over real WebSockets and the polling fallback. Owner: Len Isherwood.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { startSystem, client, loggedIn, newKey } = require('../helpers/harness');

let sys;
test.before(async () => { sys = await startSystem(); });
test.after(() => sys && sys.stop());

// Opens a socket and collects messages; resolves once the hub's hello arrives.
function subscribe(topic, cookie) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${sys.base.replace('http', 'ws')}/live?topic=${encodeURIComponent(topic)}`, { headers: cookie ? { cookie } : {} });
    const messages = [];
    setTimeout(() => reject(new Error('no hello within 3 s')), 3000).unref();
    ws.on('message', (m) => {
      const ev = JSON.parse(m);
      messages.push(ev);
      if (ev.type === 'hello') resolve({ ws, messages, waitFor });
    });
    ws.on('unexpected-response', (req, res) => reject(Object.assign(new Error('refused'), { status: res.statusCode })));
    ws.on('error', reject);
    function waitFor(type, ms = 3000) {
      return new Promise((res, rej) => {
        const t0 = Date.now();
        (function check() {
          const hit = messages.find((e) => e.type === type);
          if (hit) return res(hit);
          if (Date.now() - t0 > ms) return rej(new Error(`no ${type} within ${ms} ms`));
          setTimeout(check, 5);
        })();
      });
    }
  });
}

async function submitAt(table, item = 'Bottled Water') {
  const token = sys.tokenOf(table);
  const phone = client(sys.base);
  await phone.post(`/api/t/${token}/cart/lines`, { itemId: sys.itemId(item) });
  return (await phone.post(`/api/t/${token}/orders`, { submissionKey: newKey() })).data;
}

test('T26 a new order is pushed to an open staff screen without a reload, within 3 s', async () => {
  // Oracle: FR-09 ("without the staff member reloading the page") and QR-01 / QAS-1 (3 s).
  const staff = await loggedIn(sys, 'staff');
  const screen = await subscribe('staff', staff.cookie);
  const t0 = Date.now();
  const order = await submitAt(1);
  const ev = await screen.waitFor('order.created', 3000);
  assert.ok(Date.now() - t0 < 3000);
  assert.equal(ev.data.number, order.number);
  assert.equal(ev.data.tableNumber, 1);
  screen.ws.close();
});

test('T27 a staff socket without a valid session is refused', async () => {
  // Oracle: QR-05 (staff functions need a valid session) and QAS-3.
  await assert.rejects(subscribe('staff'), (e) => e.status === 401);
  await assert.rejects(subscribe('staff', 'qrmos_sid=forged'), (e) => e.status === 401);
});

test('T28 polling every second returns exactly the events missed since the last one seen', async () => {
  // Oracle: ADR-02 (1-s polling fallback) and QAS-2 ("0 orders missing … in order").
  const staff = await loggedIn(sys, 'staff');
  const seen = (await staff.get('/api/staff/events?after=0')).data.latest;
  const a = await submitAt(2);
  const b = await submitAt(3);
  const r = (await staff.get(`/api/staff/events?after=${seen}`)).data;
  const created = r.events.filter((e) => e.type === 'order.created').map((e) => e.data.number);
  assert.deepEqual(created, [a.number, b.number]);
  assert.equal((await staff.get(`/api/staff/events?after=${r.latest}`)).data.events.length, 0);
  assert.equal((await client(sys.base).get(`/api/staff/events?after=${seen}`)).status, 401);
});

test('T29 phones at one table see each other\'s cart changes; another table does not', async () => {
  // Oracle: FR-27 acceptance ("open table 2 on two phones and add one item on each: both
  // phones show both items and the same total") and ADR-05 (C7 pushes to the other phones).
  const t4 = sys.tokenOf(4);
  const phoneB = await subscribe(`table:${t4}`);
  const otherTable = await subscribe(`table:${sys.tokenOf(5)}`);
  const phoneA = client(sys.base);
  await phoneA.post(`/api/t/${t4}/cart/lines`, { itemId: sys.itemId('Hummus Plate') });
  await phoneB.waitFor('cart.updated');
  await client(sys.base).post(`/api/t/${t4}/cart/lines`, { itemId: sys.itemId('Falafel (6)') });
  const viewA = (await phoneA.get(`/api/t/${t4}/cart`)).data;
  const viewB = (await client(sys.base).get(`/api/t/${t4}/cart`)).data;
  assert.deepEqual(viewA.lines.map((l) => l.name), ['Hummus Plate', 'Falafel (6)']);
  assert.equal(viewA.totalCents, viewB.totalCents);
  assert.equal(viewA.totalCents, 695 + 750);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(otherTable.messages.filter((e) => e.type === 'cart.updated').length, 0);
  phoneB.ws.close();
  otherTable.ws.close();
});

test('T30 the customer\'s page is told when staff change the order status', async () => {
  // Oracle: FR-11 acceptance ("the customer's page shows the new status within 3 seconds
  // without a reload").
  const token = sys.tokenOf(6);
  const phone = await subscribe(`table:${token}`);
  const order = await submitAt(6);
  const staff = await loggedIn(sys, 'staff');
  await staff.post(`/api/staff/orders/${order.id}/status`, { to: 'RECEIVED' });
  const ev = await phone.waitFor('order.updated', 3000);
  assert.deepEqual(ev.data, { number: order.number, status: 'RECEIVED' });
  phone.ws.close();
});

test('T31 a socket for an unknown table is refused', async () => {
  // Oracle: FR-01 (each table has its own URL) — an invalid table link opens nothing.
  await assert.rejects(subscribe('table:not-a-table'), (e) => e.status === 401);
});
