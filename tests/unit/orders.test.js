// C6 Order Manager and C4 Menu Manager rules. Owner: Xuan Mai Tran.
// Every expected value below comes from the source named in the test's comment, never
// from running the code. Prices are the seed menu's prices (src/data/seed.js).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startSystem, newKey } = require('../helpers/harness');

let sys;
test.before(async () => { sys = await startSystem(); });
test.after(() => sys && sys.stop());

const add = (table, itemName, extra = {}) => sys.orders.addLine(sys.tokenOf(table), { itemId: sys.itemId(itemName), ...extra });

test('T01 line price = (base price + chosen option deltas) × quantity', () => {
  // Oracle: UC-01 step 6 and the UC-01 invariant "the total shown always equals the sum of
  // the line prices at the current menu prices". Burger 13.50 + Large 3.00 + Salad 1.00 = 17.50; × 2 = 35.00.
  const cart = add(1, 'Beef Burger', { optionIds: [sys.optionId('Beef Burger', 'Large'), sys.optionId('Beef Burger', 'Salad')], quantity: 2 });
  const line = cart.lines.at(-1);
  assert.equal(line.unitPriceCents, 1750);
  assert.equal(line.lineTotalCents, 3500);
});

test('T02 cart total is recalculated after a quantity change and after a removal', () => {
  // Oracle: FR-06 acceptance — "change 2 → 3 and remove one item: the displayed total equals
  // the hand-calculated total after each step". Hand calculation: hummus 6.95, soup 5.50.
  const token = sys.tokenOf(2);
  let cart = add(2, 'Hummus Plate', { quantity: 2 });
  cart = add(2, 'Lentil Soup', { optionIds: [sys.optionId('Lentil Soup', 'Cup')] });
  assert.equal(cart.totalCents, 2 * 695 + 550);
  const hummus = cart.lines.find((l) => l.name === 'Hummus Plate');
  cart = sys.orders.updateLine(token, hummus.id, { quantity: 3 });
  assert.equal(cart.totalCents, 3 * 695 + 550);
  cart = sys.orders.removeLine(token, cart.lines.find((l) => l.name === 'Lentil Soup').id);
  assert.equal(cart.totalCents, 3 * 695);
});

test('T03 a note of 200 characters is accepted and 201 is refused', () => {
  // Oracle: FR-05 ("a special note of up to 200 characters") and UC-01 alternate 5a.
  const ok = add(3, 'Bottled Water', { note: 'x'.repeat(200) });
  assert.equal(ok.lines.at(-1).note.length, 200);
  assert.throws(() => add(3, 'Bottled Water', { note: 'x'.repeat(201) }), { code: 'NOTE_TOO_LONG' });
});

test('T04 quantity 0 is refused and quantity 1 is accepted', () => {
  // Oracle: FR-05 (the customer chooses a quantity) and FR-06 (removing is a separate action):
  // a line of zero is not an order line. The upper bound (99) is our design choice, see §4.2.
  assert.throws(() => add(3, 'Bottled Water', { quantity: 0 }), { code: 'BAD_QUANTITY' });
  assert.equal(add(3, 'Bottled Water', { quantity: 1 }).lines.at(-1).quantity, 1);
});

test('T05 a sold-out item cannot be added to the cart', () => {
  // Oracle: FR-04 acceptance — "a direct add request to the server is rejected"; UC-01 3a.
  sys.menu.setAvailability(sys.itemId('Lamb Kebab'), false);
  assert.throws(() => add(4, 'Lamb Kebab'), { code: 'SOLD_OUT' });
  sys.menu.setAvailability(sys.itemId('Lamb Kebab'), true);
});

test('T06 an item that sold out after it was added is named and removed on submit; the rest stays', () => {
  // Oracle: UC-01 alternate 12a.
  const token = sys.tokenOf(4);
  add(4, 'Baklava');
  add(4, 'Rice Pudding');
  sys.menu.setAvailability(sys.itemId('Baklava'), false);
  assert.throws(() => sys.orders.submit(token, newKey()), (e) => e.code === 'ITEMS_SOLD_OUT' && e.details.soldOut.includes('Baklava'));
  const cart = sys.orders.getCart(token);
  assert.deepEqual(cart.lines.map((l) => l.name), ['Rice Pudding']);
  sys.menu.setAvailability(sys.itemId('Baklava'), true);
});

test('T07 submitting twice with the same submission key records one order', () => {
  // Oracle: FR-18 acceptance — "retry twice: the staff queue shows exactly one order for that cart"; UC-01 13a.
  const token = sys.tokenOf(5);
  add(5, 'Falafel (6)');
  const key = newKey();
  const first = sys.orders.submit(token, key);
  const second = sys.orders.submit(token, key);
  const third = sys.orders.submit(token, key);
  assert.equal(first.duplicate, false);
  assert.equal(second.order.id, first.order.id);
  assert.equal(third.order.id, first.order.id);
  const inQueue = sys.orders.queue().flatMap((c) => c.orders).filter((o) => o.id === first.order.id);
  assert.equal(inQueue.length, 1);
});

test('T08 the order is priced at submit time from the current menu, not when the line was added', () => {
  // Oracle: UC-01 invariant and principle "do not trust the client" (P2 6.6, ADR-05).
  const token = sys.tokenOf(6);
  add(6, 'Turkish Coffee'); // 3.50 when added
  sys.menu.editItem(sys.itemId('Turkish Coffee'), { priceCents: 400 });
  const { order } = sys.orders.submit(token, newKey());
  assert.equal(order.totalCents, 400);
  sys.menu.editItem(sys.itemId('Turkish Coffee'), { priceCents: 350 });
});

test('T09 status moves forward one step at a time; skipping and reversing are refused', () => {
  // Oracle: FR-10 ("skipping or reversing a status is refused") and the UC-03 invariant;
  // UC-03 alternate 4b ("keeps the current status").
  add(1, 'Mint Lemonade');
  const { order } = sys.orders.submit(sys.tokenOf(1), newKey());
  assert.equal(order.status, 'AWAITING_CONFIRMATION'); // FR-23, UC-01 step 13
  assert.throws(() => sys.orders.changeStatus(order.id, 'PREPARING'), { code: 'BAD_TRANSITION' }); // skip
  assert.equal(sys.orders.changeStatus(order.id, 'RECEIVED').status, 'RECEIVED');
  assert.throws(() => sys.orders.changeStatus(order.id, 'AWAITING_CONFIRMATION'), { code: 'BAD_TRANSITION' }); // reverse
  assert.throws(() => sys.orders.changeStatus(order.id, 'READY'), { code: 'BAD_TRANSITION' }); // skip
  assert.equal(sys.orders.getOrder(order.id).status, 'RECEIVED');
  for (const s of ['PREPARING', 'READY', 'SERVED']) assert.equal(sys.orders.changeStatus(order.id, s).status, s);
  assert.throws(() => sys.orders.cancelOrder(order.id, 'too late'), { code: 'BAD_TRANSITION' }); // Served is final
});

test('T10 cancelling one line keeps the others, lowers the total by that line, and records the reason', () => {
  // Oracle: FR-22 acceptance — cancel one of three lines with reason "86'd".
  const token = sys.tokenOf(2);
  for (const l of sys.orders.getCart(token).lines) sys.orders.removeLine(token, l.id);
  add(2, 'Hummus Plate');
  add(2, 'Veggie Bowl');
  add(2, 'Mint Lemonade');
  const { order } = sys.orders.submit(token, newKey());
  assert.equal(order.totalCents, 695 + 1250 + 395);
  const bowl = order.lines.find((l) => l.name === 'Veggie Bowl');
  const after = sys.orders.cancelLine(bowl.id, "86'd");
  assert.equal(after.totalCents, 695 + 395);
  assert.equal(after.lines.filter((l) => !l.cancelled).length, 2);
  assert.equal(after.lines.find((l) => l.id === bowl.id).cancelReason, "86'd");
  assert.throws(() => sys.orders.cancelLine(bowl.id, 'again'), { code: 'ALREADY_CANCELLED' });
  assert.throws(() => sys.orders.cancelLine(after.lines[0].id, '   '), { code: 'REASON_REQUIRED' });
});

test('T11 the bill totals every unpaid order of the table session and leaves out cancelled ones', () => {
  // Oracle: FR-21 acceptance — "submit two orders from table 4 … the bill totals both";
  // UC-07 step 2 ("every unpaid order of this table session"); cancelled orders are not owed.
  const token = sys.tokenOf(4);
  for (const l of sys.orders.getCart(token).lines) sys.orders.removeLine(token, l.id);
  add(4, 'Chicken Shawarma', { optionIds: [sys.optionId('Chicken Shawarma', 'Regular')] });
  const a = sys.orders.submit(token, newKey()).order;
  add(4, 'Bottled Water', { quantity: 2 });
  const b = sys.orders.submit(token, newKey()).order;
  add(4, 'Baklava');
  const c = sys.orders.submit(token, newKey()).order;
  sys.orders.cancelOrder(c.id, 'customer changed mind');
  const bill = sys.orders.bill(token);
  const ids = bill.orders.map((o) => o.id);
  assert.ok(ids.includes(a.id) && ids.includes(b.id) && !ids.includes(c.id));
  assert.equal(bill.amountDueCents, 1495 + 2 * 200);
  // FR-21: the staff queue shows them on one check for table 4.
  const check = sys.orders.queue().find((k) => k.tableNumber === 4);
  assert.ok(check.orders.some((o) => o.id === a.id) && check.orders.some((o) => o.id === b.id));
});

test('T12 every status change is recorded with a time and the staff member', () => {
  // Oracle: FR-10 acceptance ("each change is saved with a timestamp") and UC-03 postcondition
  // ("every status change is recorded with time and staff member").
  add(3, 'Falafel (6)');
  const { order } = sys.orders.submit(sys.tokenOf(3), newKey());
  const server = { id: 2 };
  sys.clock.advanceMinutes(1);
  sys.orders.changeStatus(order.id, 'RECEIVED', server);
  const h = sys.orders.history(order.id);
  const last = h.at(-1);
  assert.equal(last.fromStatus, 'AWAITING_CONFIRMATION');
  assert.equal(last.toStatus, 'RECEIVED');
  assert.equal(last.userId, 2);
  assert.equal(last.at, sys.clock().toISOString());
});

test('T13 an option from another item, or two options of one group, is refused', () => {
  // Oracle: FR-05 ("an item's defined options") and UC-01 step 4 (one choice per option group).
  assert.throws(() => add(1, 'Beef Burger', { optionIds: [sys.optionId('Lentil Soup', 'Bowl')] }), { code: 'BAD_OPTION' });
  assert.throws(() => add(1, 'Beef Burger', { optionIds: [sys.optionId('Beef Burger', 'Regular'), sys.optionId('Beef Burger', 'Large')] }), { code: 'BAD_OPTION' });
});
