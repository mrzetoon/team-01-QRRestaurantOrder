// C8 Payment Adapter with the sandbox gateway, over HTTP. Owner: Isaiah Bueno-Hernandez.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startSystem, client, loggedIn, newKey } = require('../helpers/harness');
const { sign } = require('../../src/payment/adapter');
const { SCHEMA } = require('../../src/data/db');

let sys;
test.before(async () => { sys = await startSystem(); });
test.after(() => sys && sys.stop());

// Puts one order of `item` on `table` and returns the customer client and token.
async function orderAt(table, item = 'Hummus Plate', qty = 1) {
  const token = sys.tokenOf(table);
  const phone = client(sys.base);
  await phone.post(`/api/t/${token}/cart/lines`, { itemId: sys.itemId(item), quantity: qty });
  const r = await phone.post(`/api/t/${token}/orders`, { submissionKey: newKey() });
  assert.equal(r.status, 201);
  return { token, phone, order: r.data };
}

async function payWith(phone, token, outcome) {
  const start = await phone.post(`/api/t/${token}/pay`);
  assert.equal(start.status, 201);
  // The customer's browser on the gateway's page picks the outcome (UC-07 step 5).
  const done = await fetch(`${sys.base}/sandbox-gateway/checkout/${start.data.checkoutId}/complete`, {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `outcome=${outcome}`,
  });
  assert.equal(done.status, 303);
  return start.data;
}

test('T20 an approved payment marks every order of the bill Paid and the receipt shows amount, time and reference', async () => {
  // Oracle: FR-17 ("Paid only after the gateway confirms"), FR-20 acceptance (receipt shows
  // "the amount paid, the time and the gateway's reference"), UC-07 postcondition.
  const { token, phone, order } = await orderAt(1, 'Hummus Plate', 2);
  const second = await phone.post(`/api/t/${token}/cart/lines`, { itemId: sys.itemId('Mint Lemonade') })
    .then(() => phone.post(`/api/t/${token}/orders`, { submissionKey: newKey() }));
  const bill = await phone.get(`/api/t/${token}/bill`);
  assert.equal(bill.data.amountDueCents, 2 * 695 + 395); // FR-21: one bill for both orders
  const { checkoutId } = await payWith(phone, token, 'approved');
  const receipt = await phone.get(`/api/t/${token}/payments/${checkoutId}`);
  assert.equal(receipt.data.status, 'APPROVED');
  assert.equal(receipt.data.amountCents, 2 * 695 + 395);
  assert.match(receipt.data.gatewayRef, /^sbx_/);
  assert.equal(receipt.data.time, sys.clock().toISOString());
  assert.deepEqual(receipt.data.orderNumbers.sort(), [order.number, second.data.number].sort());
  for (const id of [order.id, second.data.id]) assert.equal(sys.orders.getOrder(id).paid, 1);
});

test('T21 a declined payment leaves the orders unpaid and alerts staff with the table and amount', async () => {
  // Oracle: FR-17 acceptance ("orders stay Unpaid and the customer is told"), FR-26 acceptance
  // ("the staff screen shows an alert with the table number and amount"), UC-07 alternate 6a.
  const { token, phone, order } = await orderAt(2, 'Lamb Kebab');
  const seqBefore = sys.hub.since('staff', 0).latest;
  const { checkoutId } = await payWith(phone, token, 'declined');
  assert.equal(sys.orders.getOrder(order.id).paid, 0);
  assert.equal((await phone.get(`/api/t/${token}/payments/${checkoutId}`)).data.status, 'DECLINED');
  const staff = await loggedIn(sys, 'staff');
  const alerts = (await staff.get('/api/staff/alerts')).data;
  assert.ok(alerts.some((a) => a.tableNumber === 2 && a.amountCents === 1895));
  const pushed = sys.hub.since('staff', seqBefore).events.find((e) => e.type === 'payment.failed');
  assert.deepEqual(pushed.data, { tableNumber: 2, amountCents: 1895 });
  assert.equal((await phone.get(`/api/t/${token}/bill`)).data.amountDueCents, 1895); // still owed
});

test('T22 a webhook with a wrong signature, or approving the wrong amount, changes nothing', async () => {
  // Oracle: ADR-03 ("verifies its signed result before C6 marks orders Paid") and the UC-07
  // invariant ("no order is ever Paid without an approved result from the gateway").
  const { token, phone, order } = await orderAt(3, 'Veggie Bowl');
  const start = (await phone.post(`/api/t/${token}/pay`)).data;
  const forged = Buffer.from(JSON.stringify({ checkoutId: start.checkoutId, outcome: 'approved', amountCents: 1250, gatewayRef: 'fake' }));
  const bad = await fetch(`${sys.base}/api/payments/webhook`, { method: 'POST', headers: { 'x-sandbox-signature': sign('not-the-secret', forged) }, body: forged });
  assert.equal(bad.status, 400);
  const unsigned = await fetch(`${sys.base}/api/payments/webhook`, { method: 'POST', body: forged });
  assert.equal(unsigned.status, 400);
  const cheap = Buffer.from(JSON.stringify({ checkoutId: start.checkoutId, outcome: 'approved', amountCents: 1, gatewayRef: 'x' }));
  const wrongAmount = await fetch(`${sys.base}/api/payments/webhook`, { method: 'POST', headers: { 'x-sandbox-signature': sign(sys.secret, cheap) }, body: cheap });
  assert.equal(wrongAmount.status, 400);
  assert.equal(sys.orders.getOrder(order.id).paid, 0);
});

test('T23 the same approved result delivered twice is recorded once', async () => {
  // Oracle: UC-07 postcondition ("an approved payment … is recorded against the bill") — one
  // payment, not two, when the gateway repeats its message.
  const { token, phone } = await orderAt(4, 'Baklava');
  const start = (await phone.post(`/api/t/${token}/pay`)).data;
  const body = Buffer.from(JSON.stringify({ checkoutId: start.checkoutId, outcome: 'approved', amountCents: 595, gatewayRef: 'sbx_repeat' }));
  const headers = { 'x-sandbox-signature': sign(sys.secret, body) };
  const r1 = await (await fetch(`${sys.base}/api/payments/webhook`, { method: 'POST', headers, body })).json();
  const r2 = await (await fetch(`${sys.base}/api/payments/webhook`, { method: 'POST', headers, body })).json();
  assert.equal(r1.duplicate, false);
  assert.equal(r2.duplicate, true);
  const n = sys.db.prepare("SELECT COUNT(*) AS n FROM payments WHERE checkout_id = ? AND status = 'APPROVED'").get(start.checkoutId).n;
  assert.equal(n, 1);
});

test('T24 with nothing unpaid, paying is refused', async () => {
  // Oracle: UC-07 alternate 2a ("the system says there is nothing to pay").
  const phone = client(sys.base);
  const r = await phone.post(`/api/t/${sys.tokenOf(6)}/pay`);
  assert.equal(r.status, 409);
  assert.equal(r.data.error, 'NOTHING_TO_PAY');
});

test('T25 no card data can be stored: no card column in the schema and none sent to the gateway', async () => {
  // Oracle: CON-02 ("shall not collect, transmit or store card numbers") and QAS-3 response
  // measure ("0 card numbers found in our data").
  assert.doesNotMatch(SCHEMA, /card|pan\b|cvv|cvc|expiry/i);
  const seen = [];
  const realCreate = sys.gateway.createCheckout;
  sys.gateway.createCheckout = async (args) => { seen.push(args); return realCreate(args); };
  const { token, phone } = await orderAt(5, 'Bottled Water');
  await phone.post(`/api/t/${token}/pay`);
  sys.gateway.createCheckout = realCreate;
  assert.deepEqual(Object.keys(seen[0]).sort(), ['amountCents', 'reference', 'returnUrl', 'webhookUrl']);
});

test('T50 paying for an order the kitchen is still preparing does not hide it from the customer', async () => {
  // Oracle: FR-11 ("the current status of each order … in the current table session") — the
  // session must stay open while an order is still active. Regression test for defect D2 (§4.4).
  sys.tables.add(7, 'Table 7'); // a table with no history from the other tests
  const { token, phone, order } = await orderAt(7, 'Falafel (6)');
  const staff = await loggedIn(sys, 'staff');
  await staff.post(`/api/staff/orders/${order.id}/status`, { to: 'RECEIVED' });
  await payWith(phone, token, 'approved');
  const mine = (await phone.get(`/api/t/${token}/orders`)).data.find((o) => o.id === order.id);
  assert.ok(mine, 'the paid order disappeared from the customer\'s status list');
  assert.deepEqual([mine.status, mine.paid], ['RECEIVED', true]);
  for (const to of ['PREPARING', 'READY', 'SERVED']) await staff.post(`/api/staff/orders/${order.id}/status`, { to });
  assert.ok(!(await phone.get(`/api/t/${token}/orders`)).data.some((o) => o.id === order.id)); // settled: next scan starts a new session
});

test('T49 a line cancelled while the customer is on the gateway page is not charged', { todo: 'Known defect K1 (§4.7): the amount is fixed when checkout starts' }, async () => {
  // Oracle: FR-22 ("recalculating the order total") with UC-07 postcondition — the customer
  // pays what the bill says when the payment is approved, so a line cancelled before approval
  // must not be charged. This test fails today; it stays in the suite as a marked TODO.
  const { token, phone, order } = await orderAt(6, 'Chicken Shawarma');
  await phone.post(`/api/t/${token}/cart/lines`, { itemId: sys.itemId('Mint Lemonade') });
  const second = (await phone.post(`/api/t/${token}/orders`, { submissionKey: newKey() })).data;
  const start = (await phone.post(`/api/t/${token}/pay`)).data;
  const staff = await loggedIn(sys, 'staff');
  await staff.post(`/api/staff/lines/${second.lines[0].id}/cancel`, { reason: 'out of mint' });
  await fetch(`${sys.base}/sandbox-gateway/checkout/${start.checkoutId}/complete`, {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'outcome=approved' });
  const receipt = (await phone.get(`/api/t/${token}/payments/${start.checkoutId}`)).data;
  assert.equal(receipt.amountCents, order.totalCents); // 14.95, not 14.95 + 3.95
});
