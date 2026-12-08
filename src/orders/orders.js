// C6 Order Manager — shared table carts, orders, table checks, server confirmation,
// line cancellation, status changes and bills (UC-01, UC-03, UC-07; FR-04 to FR-11,
// FR-17, FR-18, FR-21 to FR-23, FR-27; ADR-04, ADR-05).
'use strict';
const { AppError } = require('../errors');
const { transaction } = require('../data/db');

const STATUS = Object.freeze({
  AWAITING: 'AWAITING_CONFIRMATION',
  RECEIVED: 'RECEIVED',
  PREPARING: 'PREPARING',
  READY: 'READY',
  SERVED: 'SERVED',
  CANCELLED: 'CANCELLED',
});

// The only forward moves allowed (UC-03 invariant, FR-10). Cancelling is separate.
const NEXT = Object.freeze({
  [STATUS.AWAITING]: STATUS.RECEIVED,
  [STATUS.RECEIVED]: STATUS.PREPARING,
  [STATUS.PREPARING]: STATUS.READY,
  [STATUS.READY]: STATUS.SERVED,
});
const ACTIVE = [STATUS.AWAITING, STATUS.RECEIVED, STATUS.PREPARING, STATUS.READY];
const KITCHEN = [STATUS.RECEIVED, STATUS.PREPARING, STATUS.READY];

const NOTE_MAX = 200; // FR-05
const QTY_MIN = 1;
const QTY_MAX = 99; // design choice: the specification sets no upper limit (P3 §4.2)

function createOrders(db, { menu, tables, events = { publish() {} }, clock = () => new Date() }) {
  const now = () => clock().toISOString();

  function checkQuantity(q) {
    const n = Number(q);
    if (!Number.isInteger(n) || n < QTY_MIN || n > QTY_MAX) {
      throw new AppError(400, 'BAD_QUANTITY', `Quantity must be a whole number from ${QTY_MIN} to ${QTY_MAX}`);
    }
    return n;
  }

  function checkNote(note) {
    const s = String(note ?? '');
    if (s.length > NOTE_MAX) throw new AppError(400, 'NOTE_TOO_LONG', `A note can have at most ${NOTE_MAX} characters`);
    return s;
  }

  function activeTable(token) {
    const t = tables.byToken(token);
    if (!t.active) throw new AppError(403, 'TABLE_INACTIVE', 'This table is not taking orders. Please ask a server.');
    return t;
  }

  function tableEvent(token, type, data) {
    events.publish(`table:${token}`, type, data);
  }
  function staffEvent(type, data) {
    events.publish('staff', type, data);
  }

  // ---------- shared cart (ADR-05, FR-27) ----------
  function cartLinesRaw(sessionId) {
    return db.prepare('SELECT * FROM cart_lines WHERE session_id = ? ORDER BY id').all(sessionId);
  }

  // Prices always come from the current menu (UC-01 invariant), never from the phone.
  function getCart(token) {
    const t = tables.byToken(token);
    const session = tables.currentSession(t.id);
    const lines = cartLinesRaw(session.id).map((l) => {
      const item = menu.getItemRow(l.item_id);
      const optionIds = JSON.parse(l.option_ids);
      const unit = menu.unitPrice(l.item_id, optionIds);
      return {
        id: l.id,
        itemId: l.item_id,
        name: item.name,
        optionIds,
        optionsText: menu.optionsText(l.item_id, optionIds),
        quantity: l.quantity,
        note: l.note,
        unitPriceCents: unit,
        lineTotalCents: unit * l.quantity,
        available: item.available === 1,
      };
    });
    return {
      tableNumber: t.number,
      lines,
      lineCount: lines.length,
      totalCents: lines.reduce((s, l) => s + l.lineTotalCents, 0),
    };
  }

  function addLine(token, { itemId, optionIds = [], quantity = 1, note = '' }) {
    const t = activeTable(token);
    const item = menu.getItemRow(itemId);
    if (item.available !== 1) throw new AppError(409, 'SOLD_OUT', `${item.name} is sold out`); // FR-04
    const ids = Array.isArray(optionIds) ? optionIds.map(Number) : [];
    menu.unitPrice(item.id, ids); // validates the options
    const q = checkQuantity(quantity);
    const n = checkNote(note);
    const session = tables.currentSession(t.id);
    db.prepare('INSERT INTO cart_lines (session_id, item_id, option_ids, quantity, note, added_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(session.id, item.id, JSON.stringify(ids), q, n, now());
    const cart = getCart(token);
    tableEvent(token, 'cart.updated', { lineCount: cart.lineCount, totalCents: cart.totalCents });
    return cart;
  }

  function findCartLine(token, lineId) {
    const t = activeTable(token);
    const session = tables.currentSession(t.id);
    const line = db.prepare('SELECT * FROM cart_lines WHERE id = ? AND session_id = ?').get(Number(lineId), session.id);
    if (!line) throw new AppError(404, 'NO_LINE', 'That cart line no longer exists');
    return line;
  }

  // Last change wins when two phones edit the same line (ADR-05).
  function updateLine(token, lineId, { quantity }) {
    const line = findCartLine(token, lineId);
    db.prepare('UPDATE cart_lines SET quantity = ? WHERE id = ?').run(checkQuantity(quantity), line.id);
    const cart = getCart(token);
    tableEvent(token, 'cart.updated', { lineCount: cart.lineCount, totalCents: cart.totalCents });
    return cart;
  }

  function removeLine(token, lineId) {
    const line = findCartLine(token, lineId);
    db.prepare('DELETE FROM cart_lines WHERE id = ?').run(line.id);
    const cart = getCart(token);
    tableEvent(token, 'cart.updated', { lineCount: cart.lineCount, totalCents: cart.totalCents });
    return cart;
  }

  // ---------- orders ----------
  function orderView(o) {
    const lines = db.prepare('SELECT * FROM order_lines WHERE order_id = ? ORDER BY id').all(o.id).map((l) => ({
      id: l.id,
      itemId: l.item_id,
      name: l.item_name,
      optionsText: l.options_text,
      quantity: l.quantity,
      note: l.note,
      unitPriceCents: l.unit_price_cents,
      lineTotalCents: l.unit_price_cents * l.quantity,
      cancelled: l.cancelled === 1,
      cancelReason: l.cancel_reason,
    }));
    const table = db.prepare('SELECT number FROM tables WHERE id = ?').get(o.table_id);
    const elapsedMs = clock().getTime() - new Date(o.created_at).getTime();
    return {
      id: o.id,
      number: o.number,
      tableNumber: table.number,
      sessionId: o.session_id,
      status: o.status,
      createdAt: o.created_at,
      elapsedMinutes: Math.max(0, Math.floor(elapsedMs / 60000)), // FR-19
      cancelReason: o.cancel_reason,
      paid: o.paid === 1,
      lines,
      totalCents: lines.filter((l) => !l.cancelled).reduce((s, l) => s + l.lineTotalCents, 0),
    };
  }

  function getOrder(orderId) {
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(orderId));
    if (!o) throw new AppError(404, 'NO_ORDER', 'No such order');
    return o;
  }

  // UC-01 steps 11–14. Idempotent on submissionKey (FR-18): a retry returns the same order.
  function submit(token, submissionKey) {
    const key = String(submissionKey || '').trim();
    if (key.length < 8 || key.length > 64) throw new AppError(400, 'BAD_KEY', 'A submission key of 8–64 characters is required');
    const existing = db.prepare('SELECT * FROM orders WHERE submission_key = ?').get(key);
    if (existing) return { order: orderView(existing), duplicate: true };

    const t = activeTable(token); // 12b: the cart is kept
    const session = tables.currentSession(t.id);
    const raw = cartLinesRaw(session.id);
    if (raw.length === 0) throw new AppError(400, 'EMPTY_CART', 'The cart is empty');

    // 12a: remove lines whose item sold out after it was added, name them, keep the rest.
    const soldOut = raw.filter((l) => menu.getItemRow(l.item_id).available !== 1);
    if (soldOut.length) {
      const names = [...new Set(soldOut.map((l) => menu.getItemRow(l.item_id).name))];
      for (const l of soldOut) db.prepare('DELETE FROM cart_lines WHERE id = ?').run(l.id);
      tableEvent(token, 'cart.updated', {});
      throw new AppError(409, 'ITEMS_SOLD_OUT', `Sold out since you added it: ${names.join(', ')}. It was removed from the cart.`, { soldOut: names });
    }

    const order = transaction(db, () => {
      const number = (db.prepare('SELECT COALESCE(MAX(number), 100) AS n FROM orders').get().n) + 1;
      const at = now();
      const r = db.prepare(`INSERT INTO orders (number, session_id, table_id, status, submission_key, created_at)
        VALUES (?, ?, ?, ?, ?, ?)`).run(number, session.id, t.id, STATUS.AWAITING, key, at);
      const orderId = Number(r.lastInsertRowid);
      for (const l of raw) {
        const ids = JSON.parse(l.option_ids);
        db.prepare(`INSERT INTO order_lines (order_id, item_id, item_name, options_text, quantity, note, unit_price_cents)
          VALUES (?, ?, ?, ?, ?, ?, ?)`).run(orderId, l.item_id, menu.getItemRow(l.item_id).name,
          menu.optionsText(l.item_id, ids), l.quantity, l.note, menu.unitPrice(l.item_id, ids));
      }
      db.prepare('INSERT INTO status_changes (order_id, from_status, to_status, at) VALUES (?, NULL, ?, ?)').run(orderId, STATUS.AWAITING, at);
      db.prepare('DELETE FROM cart_lines WHERE session_id = ?').run(session.id);
      return orderView(getOrder(orderId));
    });
    staffEvent('order.created', { orderId: order.id, number: order.number, tableNumber: order.tableNumber });
    tableEvent(token, 'order.created', { number: order.number });
    tableEvent(token, 'cart.updated', { lineCount: 0, totalCents: 0 });
    return { order, duplicate: false };
  }

  // UC-02 / FR-11: orders of this table's current session.
  function sessionOrders(token) {
    const t = tables.byToken(token);
    const session = tables.currentSession(t.id);
    return db.prepare('SELECT * FROM orders WHERE session_id = ? ORDER BY id').all(session.id).map(orderView);
  }

  // UC-03 step 0: active orders oldest first, grouped by table check (FR-09, FR-21, FR-23).
  function queue({ view = 'server' } = {}) {
    const statuses = view === 'kitchen' ? KITCHEN : ACTIVE;
    const marks = statuses.map(() => '?').join(',');
    const rows = db.prepare(`SELECT * FROM orders WHERE status IN (${marks}) ORDER BY created_at, id`).all(...statuses);
    const checks = new Map();
    for (const o of rows.map(orderView)) {
      if (!checks.has(o.sessionId)) checks.set(o.sessionId, { sessionId: o.sessionId, tableNumber: o.tableNumber, orders: [] });
      checks.get(o.sessionId).orders.push(o);
    }
    return [...checks.values()];
  }

  function recordChange(orderId, from, to, user, reason) {
    db.prepare('INSERT INTO status_changes (order_id, from_status, to_status, at, user_id, reason) VALUES (?, ?, ?, ?, ?, ?)')
      .run(orderId, from, to, now(), user ? user.id : null, reason || null);
  }

  function tokenOfOrder(o) {
    return db.prepare('SELECT token FROM tables WHERE id = ?').get(o.table_id).token;
  }

  function announce(o) {
    const v = orderView(getOrder(o.id));
    if (v.status === STATUS.SERVED || v.status === STATUS.CANCELLED) closeSessionIfSettled(o.session_id);
    staffEvent('order.updated', { orderId: v.id, number: v.number, status: v.status });
    tableEvent(tokenOfOrder(o), 'order.updated', { number: v.number, status: v.status });
    return v;
  }

  // FR-10: only the next status is accepted; skipping or reversing is refused (UC-03 4b).
  function changeStatus(orderId, to, user) {
    const o = getOrder(orderId);
    if (NEXT[o.status] !== to) {
      throw new AppError(409, 'BAD_TRANSITION', `An order that is ${o.status} cannot become ${to}`);
    }
    transaction(db, () => {
      db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(to, o.id);
      recordChange(o.id, o.status, to, user);
    });
    return announce(o);
  }

  function cancelOrder(orderId, reason, user) {
    const o = getOrder(orderId);
    const why = String(reason || '').trim();
    if (!why) throw new AppError(400, 'REASON_REQUIRED', 'A reason is required to cancel');
    if (!ACTIVE.includes(o.status)) throw new AppError(409, 'BAD_TRANSITION', `An order that is ${o.status} cannot be cancelled`);
    transaction(db, () => {
      db.prepare('UPDATE orders SET status = ?, cancel_reason = ? WHERE id = ?').run(STATUS.CANCELLED, why, o.id);
      recordChange(o.id, o.status, STATUS.CANCELLED, user, why);
    });
    return announce(o);
  }

  // FR-22: cancel one line with a reason; the order total drops by that line's price.
  // If the last remaining line is cancelled, the whole order becomes Cancelled.
  function cancelLine(lineId, reason, user) {
    const line = db.prepare('SELECT * FROM order_lines WHERE id = ?').get(Number(lineId));
    if (!line) throw new AppError(404, 'NO_LINE', 'No such order line');
    const o = getOrder(line.order_id);
    const why = String(reason || '').trim();
    if (!why) throw new AppError(400, 'REASON_REQUIRED', 'A reason is required to cancel a line');
    if (!ACTIVE.includes(o.status)) throw new AppError(409, 'BAD_TRANSITION', `Lines of a ${o.status} order cannot be cancelled`);
    if (line.cancelled) throw new AppError(409, 'ALREADY_CANCELLED', 'That line is already cancelled');
    transaction(db, () => {
      db.prepare('UPDATE order_lines SET cancelled = 1, cancel_reason = ? WHERE id = ?').run(why, line.id);
      const left = db.prepare('SELECT COUNT(*) AS n FROM order_lines WHERE order_id = ? AND cancelled = 0').get(o.id).n;
      if (left === 0) {
        db.prepare('UPDATE orders SET status = ?, cancel_reason = ? WHERE id = ?').run(STATUS.CANCELLED, why, o.id);
        recordChange(o.id, o.status, STATUS.CANCELLED, user, why);
      }
    });
    return announce(o);
  }

  function history(orderId) {
    return db.prepare('SELECT from_status AS fromStatus, to_status AS toStatus, at, user_id AS userId, reason FROM status_changes WHERE order_id = ? ORDER BY id')
      .all(Number(orderId));
  }

  // ---------- bill (UC-07 steps 1–2, FR-21) ----------
  function bill(token) {
    const t = tables.byToken(token);
    const session = tables.currentSession(t.id);
    const orders = db.prepare('SELECT * FROM orders WHERE session_id = ? AND paid = 0 AND status != ? ORDER BY id')
      .all(session.id, STATUS.CANCELLED).map(orderView).filter((o) => o.totalCents > 0);
    return {
      tableNumber: t.number,
      sessionId: session.id,
      orders,
      amountDueCents: orders.reduce((s, o) => s + o.totalCents, 0),
    };
  }

  // Called by C8 only after it has verified an approved, signed gateway result (FR-17).
  // One transaction: the payment row and every order's Paid flag change together (ADR-04).
  function markPaid(paymentId, orderIds) {
    for (const id of orderIds) {
      db.prepare('UPDATE orders SET paid = 1, payment_id = ? WHERE id = ?').run(paymentId, Number(id));
    }
  }

  // Closes the table session once nothing is unpaid, nothing is still being prepared and the
  // cart is empty; the next scan at that table starts a new session (new check, new cart).
  function closeSessionIfSettled(sessionId) {
    const unpaid = db.prepare('SELECT COUNT(*) AS n FROM orders WHERE session_id = ? AND paid = 0 AND status != ?').get(sessionId, STATUS.CANCELLED).n;
    const marks = ACTIVE.map(() => '?').join(',');
    const active = db.prepare(`SELECT COUNT(*) AS n FROM orders WHERE session_id = ? AND status IN (${marks})`).get(sessionId, ...ACTIVE).n;
    const cart = db.prepare('SELECT COUNT(*) AS n FROM cart_lines WHERE session_id = ?').get(sessionId).n;
    const orders = db.prepare('SELECT COUNT(*) AS n FROM orders WHERE session_id = ?').get(sessionId).n;
    if (orders > 0 && unpaid === 0 && active === 0 && cart === 0) {
      db.prepare('UPDATE table_sessions SET closed_at = ? WHERE id = ?').run(now(), sessionId);
      return true;
    }
    return false;
  }

  return {
    getCart, addLine, updateLine, removeLine, submit, sessionOrders, queue, changeStatus, cancelOrder, cancelLine,
    history, bill, markPaid, closeSessionIfSettled, getOrder, orderView, STATUS,
  };
}

module.exports = { createOrders, STATUS, NEXT, NOTE_MAX, QTY_MIN, QTY_MAX };
