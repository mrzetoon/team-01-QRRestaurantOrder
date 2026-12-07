// Acceptance tests for the staff side (UC-03, UC-04). Owner: Eshitasri Punuganti.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startSystem, client, loggedIn, newKey } = require('../helpers/harness');

let sys;
let staff;
test.before(async () => { sys = await startSystem(); staff = await loggedIn(sys, 'staff'); });
test.after(() => sys && sys.stop());

async function submitAt(table, item = 'Bottled Water') {
  const token = sys.tokenOf(table);
  const phone = client(sys.base);
  await phone.post(`/api/t/${token}/cart/lines`, { itemId: sys.itemId(item) });
  return (await phone.post(`/api/t/${token}/orders`, { submissionKey: newKey() })).data;
}
const allOrders = (checks) => checks.flatMap((c) => c.orders);

test('T39 the kitchen does not see an order until a server confirms it; then it appears as Received', async () => {
  // Oracle: FR-23 acceptance ("the kitchen view does not show it until a server confirms; after
  // confirming, it appears as Received") and the UC-03 invariant.
  const o = await submitAt(1);
  const kitchenBefore = allOrders((await staff.get('/api/staff/queue?view=kitchen')).data);
  assert.ok(!kitchenBefore.some((x) => x.id === o.id));
  const server = allOrders((await staff.get('/api/staff/queue')).data).find((x) => x.id === o.id);
  assert.equal(server.status, 'AWAITING_CONFIRMATION');
  await staff.post(`/api/staff/orders/${o.id}/status`, { to: 'RECEIVED' });
  const kitchenAfter = allOrders((await staff.get('/api/staff/queue?view=kitchen')).data).find((x) => x.id === o.id);
  assert.equal(kitchenAfter.status, 'RECEIVED');
});

test('T40 three orders from three tables appear oldest first', async () => {
  // Oracle: FR-09 acceptance ("submit 3 orders from 3 phones: all 3 appear in the right order").
  const ids = [];
  for (const table of [2, 3, 4]) {
    ids.push((await submitAt(table)).id);
    sys.clock.advanceSeconds(5);
  }
  const queue = allOrders((await staff.get('/api/staff/queue')).data).map((o) => o.id).filter((id) => ids.includes(id));
  assert.deepEqual(queue, ids);
});

test('T41 the queue shows 5 min for an order received 5 minutes ago', async () => {
  // Oracle: FR-19 acceptance ("submit an order and wait 5 minutes: the staff queue shows 5 min
  // for it, within ±1 min"). The clock is the test's, so waiting takes no real time.
  const o = await submitAt(5);
  sys.clock.advanceMinutes(5);
  const shown = allOrders((await staff.get('/api/staff/queue')).data).find((x) => x.id === o.id);
  assert.ok(Math.abs(shown.elapsedMinutes - 5) <= 1, `shown ${shown.elapsedMinutes}`);
});

test('T42 a server can cancel a whole order with a reason; it leaves the queue and the kitchen never saw it', async () => {
  // Oracle: UC-03 alternate 2a ("cancels the order with a reason; the kitchen never sees it")
  // and FR-10 ("or to Cancelled").
  const o = await submitAt(6);
  assert.equal((await staff.post(`/api/staff/orders/${o.id}/cancel`, { reason: '' })).status, 400);
  const r = await staff.post(`/api/staff/orders/${o.id}/cancel`, { reason: 'nobody at the table' });
  assert.equal(r.data.status, 'CANCELLED');
  assert.equal(r.data.cancelReason, 'nobody at the table');
  assert.ok(!allOrders((await staff.get('/api/staff/queue')).data).some((x) => x.id === o.id));
});

test('T43 marking an item sold out shows it sold out on a freshly loaded menu; marking it available lets it be added again', async () => {
  // Oracle: FR-13 acceptance.
  const id = sys.itemId('Rice Pudding');
  await staff.post(`/api/staff/items/${id}/availability`, { available: false });
  const token = sys.tokenOf(1);
  const menu = (await client(sys.base).get(`/api/t/${token}/menu`)).data;
  assert.equal(menu.categories.flatMap((c) => c.items).find((i) => i.id === id).available, false);
  assert.equal((await client(sys.base).post(`/api/t/${token}/cart/lines`, { itemId: id })).status, 409);
  await staff.post(`/api/staff/items/${id}/availability`, { available: true });
  assert.equal((await client(sys.base).post(`/api/t/${token}/cart/lines`, { itemId: id })).status, 201);
});

test('T44 the customer\'s status list shows the status staff set', async () => {
  // Oracle: FR-11 ("show the customer the current status of each order … in the current
  // table session").
  const o = await submitAt(2, 'Lentil Soup');
  for (const to of ['RECEIVED', 'PREPARING']) await staff.post(`/api/staff/orders/${o.id}/status`, { to });
  const mine = (await client(sys.base).get(`/api/t/${sys.tokenOf(2)}/orders`)).data.find((x) => x.id === o.id);
  assert.equal(mine.status, 'PREPARING');
});
