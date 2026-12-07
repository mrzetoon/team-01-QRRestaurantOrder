// QR-01 / QAS-1 re-measurement on the real system (P2 plan 10.2, risk R2). Owner: Len Isherwood.
//
// 20 simulated tables × 5 rounds = 100 orders. In each round all 20 tables add one item and
// submit within 1 second of each other. One staff screen listens on the WebSocket (push),
// another polls the events endpoint every 1 s (the ADR-02 fallback). Latency = from the
// moment the phone sends Submit to the moment that screen has the order.
//
// Unlike spike 01 this runs the real QRMOS server (C3–C9, SQLite, shared carts), but on one
// machine with no simulated network delay: see the limits in P3 §4.6.
//   npm run perf            -> prints a summary and writes perf/results-<date>.json
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const WebSocket = require('ws');
const { startSystem, client, loggedIn } = require('../tests/helpers/harness');

const TABLES = 20;
const ROUNDS = 5;
const POLL_MS = 1000;

function pct(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

(async () => {
  const sys = await startSystem({ clock: () => new Date() });
  for (let n = 7; n <= TABLES; n += 1) sys.tables.add(n, `Table ${n}`);
  const staff = await loggedIn(sys, 'staff');

  const pushSeen = new Map(); // order number -> time seen
  const pollSeen = new Map();
  const ws = new WebSocket(`${sys.base.replace('http', 'ws')}/live?topic=staff`, { headers: { cookie: staff.cookie } });
  await new Promise((r) => ws.once('message', r));
  ws.on('message', (m) => {
    const ev = JSON.parse(m);
    if (ev.type === 'order.created') pushSeen.set(ev.data.number, performance.now());
  });

  let after = (await staff.get('/api/staff/events?after=0')).data.latest;
  const poller = setInterval(async () => {
    const r = (await staff.get(`/api/staff/events?after=${after}`)).data;
    const t = performance.now();
    for (const ev of r.events) if (ev.type === 'order.created') pollSeen.set(ev.data.number, t);
    after = r.latest;
  }, POLL_MS);

  const sent = new Map(); // number -> time Submit was sent
  const itemId = sys.itemId('Bottled Water');
  let k = 0;
  for (let round = 0; round < ROUNDS; round += 1) {
    await Promise.all(Array.from({ length: TABLES }, async (_, i) => {
      await new Promise((r) => setTimeout(r, Math.random() * 1000));
      const token = sys.tokenOf(i + 1);
      const phone = client(sys.base);
      await phone.post(`/api/t/${token}/cart/lines`, { itemId });
      const t0 = performance.now();
      const res = await phone.post(`/api/t/${token}/orders`, { submissionKey: `bench-${Date.now()}-${(k += 1)}` });
      sent.set(res.data.number, t0);
    }));
    await new Promise((r) => setTimeout(r, 1500));
  }
  await new Promise((r) => setTimeout(r, 2500));
  clearInterval(poller);
  ws.close();

  const summary = {};
  for (const [name, seen] of [['push', pushSeen], ['poll1s', pollSeen]]) {
    const lat = [...sent].map(([num, t0]) => (seen.has(num) ? seen.get(num) - t0 : Infinity)).sort((a, b) => a - b);
    summary[name] = {
      orders: lat.length,
      missing: lat.filter((x) => x === Infinity).length,
      p50_ms: Math.round(pct(lat, 50)),
      p95_ms: Math.round(pct(lat, 95)),
      max_ms: Math.round(lat.at(-1)),
      within_3s: lat.filter((x) => x <= 3000).length,
    };
  }
  const result = { measuredAt: new Date().toISOString(), node: process.version, platform: `${process.platform} ${process.arch}`,
    tables: TABLES, rounds: ROUNDS, networkDelay: 'none (same machine)', ...summary };
  console.log(JSON.stringify(result, null, 2));
  const out = path.join(__dirname, `results-${result.measuredAt.slice(0, 10)}.json`);
  fs.appendFileSync(out, `${JSON.stringify(result)}\n`);
  await sys.stop();
  process.exit(0);
})();
