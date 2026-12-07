// Acceptance tests from P2 §3.1 for the customer side (UC-01). Owner: Rafay Alvi.
// Each test follows the acceptance criterion of its requirement as closely as an automated
// HTTP test can; where the criterion needs a phone or a person, §4.2 says so.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const jsQR = require('jsqr');
const { startSystem, client, loggedIn, newKey } = require('../helpers/harness');
const { ITEMS } = require('../../src/data/seed');

let sys;
test.before(async () => { sys = await startSystem(); });
test.after(() => sys && sys.stop());

test('T32 each table\'s QR code decodes to its own URL, and no two tables share one', async () => {
  // Oracle: FR-01 acceptance — "scan each … each opens the menu showing its own table number,
  // and no two codes decode to the same URL".
  const mgr = await loggedIn(sys, 'manager');
  const tables = (await mgr.get('/api/manager/tables')).data.filter((t) => t.number <= 3);
  const decoded = [];
  for (const t of tables) {
    const png = PNG.sync.read((await mgr.get(`/api/manager/tables/${t.id}/qr.png`)).data);
    const qr = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
    assert.ok(qr, `table ${t.number}: QR did not decode`);
    decoded.push(qr.data);
    const path = new URL(qr.data).pathname;
    const menu = await client(sys.base).get(`/api/t/${path.split('/')[2]}/menu`);
    assert.equal(menu.data.tableNumber, t.number);
  }
  assert.equal(new Set(decoded).size, tables.length);
});

test('T33 a table URL shows the menu grouped by category with no login', async () => {
  // Oracle: FR-02 ("displayed, grouped by category … without asking them to log in").
  const anon = client(sys.base);
  const page = await anon.get(`/t/${sys.tokenOf(1)}`);
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.data, /password/i);
  const menu = (await anon.get(`/api/t/${sys.tokenOf(1)}/menu`)).data;
  assert.deepEqual(menu.categories.map((c) => c.name), ['Starters', 'Mains', 'Desserts', 'Drinks']);
});

test('T34 every item shows its name, description, price and availability as stored', async () => {
  // Oracle: FR-03 acceptance — "every item on screen matches the database record in all four
  // fields"; here checked against the seed records the database was loaded from.
  const menu = (await client(sys.base).get(`/api/t/${sys.tokenOf(1)}/menu`)).data;
  const shown = menu.categories.flatMap((c) => c.items);
  assert.equal(shown.length, ITEMS.length);
  for (const rec of ITEMS) {
    const s = shown.find((i) => i.name === rec.name);
    assert.ok(s, rec.name);
    assert.equal(s.description, rec.desc);
    assert.equal(s.priceCents, rec.price);
    assert.equal(s.available, true);
  }
});

test('T35 an order submitted from table 5\'s URL is tagged table 5 and confirmed with its staff-queue number', async () => {
  // Oracle: FR-07 acceptance ("the order … on the staff screen shows table 5") and FR-08
  // acceptance ("the confirmation number on the phone matches the order number on the staff screen").
  const phone = client(sys.base);
  const token = sys.tokenOf(5);
  await phone.post(`/api/t/${token}/cart/lines`, { itemId: sys.itemId('Beef Burger'), optionIds: [sys.optionId('Beef Burger', 'Large')], quantity: 2, note: 'no onions' });
  const conf = await phone.post(`/api/t/${token}/orders`, { submissionKey: newKey() });
  assert.equal(conf.status, 201);
  assert.equal(conf.data.tableNumber, 5);
  const staff = await loggedIn(sys, 'staff');
  const queue = (await staff.get('/api/staff/queue')).data;
  const check = queue.find((c) => c.tableNumber === 5);
  assert.ok(check.orders.some((o) => o.number === conf.data.number));
  const line = check.orders.find((o) => o.number === conf.data.number).lines[0];
  assert.deepEqual([line.quantity, line.optionsText, line.note], [2, 'Large', 'no onions']); // FR-05
});

test('T36 the menu in Spanish shows the Spanish text entered for each category, item and description', async () => {
  // Oracle: FR-24 acceptance ("every category, item name and description shown is the Spanish
  // text entered by the manager").
  const menu = (await client(sys.base).get(`/api/t/${sys.tokenOf(1)}/menu?lang=es`)).data;
  assert.deepEqual(menu.categories.map((c) => c.name), ['Entradas', 'Platos principales', 'Postres', 'Bebidas']);
  const shown = menu.categories.flatMap((c) => c.items);
  for (const rec of ITEMS) {
    const s = shown.find((i) => i.name === rec.nameEs);
    assert.ok(s, rec.nameEs);
    assert.equal(s.description, rec.descEs);
  }
});

test('T37 an item tagged with milk and nuts shows both allergens', async () => {
  // Oracle: FR-25 acceptance ("tag an item with milk and nuts: both allergens appear").
  const menu = (await client(sys.base).get(`/api/t/${sys.tokenOf(1)}/menu`)).data;
  const baklava = menu.categories.flatMap((c) => c.items).find((i) => i.name === 'Baklava');
  assert.ok(baklava.allergens.includes('milk') && baklava.allergens.includes('tree nuts'));
});

test('T38 an empty cart cannot be submitted, and an unknown table link is refused', async () => {
  // Oracle: UC-01 alternate 10a ("if it is empty, submitting is not offered") and FR-01
  // (a URL unique to a registered table).
  const r = await client(sys.base).post(`/api/t/${sys.tokenOf(6)}/orders`, { submissionKey: newKey() });
  assert.equal(r.status, 400);
  assert.equal(r.data.error, 'EMPTY_CART');
  assert.equal((await client(sys.base).get('/api/t/nosuchtable/menu')).status, 404);
});
