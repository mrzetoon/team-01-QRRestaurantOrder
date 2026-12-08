// C8 Payment Adapter — the only component that talks to the payment gateway, and the only
// one that may tell C6 an order is paid (ADR-03, FR-16, FR-17, FR-20, FR-26, CON-02, QAS-4).
//
// The gateway is reached through a small interface:
//   gateway.createCheckout({ amountCents, reference, returnUrl, webhookUrl }) -> { checkoutId, redirectUrl }
// and it reports results by POSTing a JSON body to our webhook, signed with HMAC-SHA256
// using a shared secret held only in server configuration. In this build the gateway is
// the sandbox in sandbox-gateway.js (declared deviation, P3 §3.3); swapping providers
// means writing one new gateway object (QAS-4).
'use strict';
const crypto = require('node:crypto');
const { AppError } = require('../errors');
const { transaction } = require('../data/db');

function sign(secret, rawBody) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

function signatureValid(secret, rawBody, signature) {
  const expected = Buffer.from(sign(secret, rawBody), 'hex');
  let given;
  try {
    given = Buffer.from(String(signature || ''), 'hex');
  } catch {
    return false;
  }
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function createPaymentAdapter(db, { orders, tables, events, gateway, secret, baseUrl, clock = () => new Date() }) {
  if (!secret) throw new Error('Payment webhook secret is not configured');
  const now = () => clock().toISOString();
  const base = () => String(typeof baseUrl === 'function' ? baseUrl() : baseUrl).replace(/\/$/, '');

  // UC-07 steps 3–4: build the bill and send the customer to the gateway's hosted page.
  async function startCheckout(token) {
    const t = tables.byToken(token);
    const bill = orders.bill(token);
    if (bill.amountDueCents === 0) throw new AppError(409, 'NOTHING_TO_PAY', 'There is nothing to pay for this table'); // 2a
    const reference = `T${t.number}-S${bill.sessionId}-${Date.now().toString(36)}`;
    const { checkoutId, redirectUrl } = await gateway.createCheckout({
      amountCents: bill.amountDueCents,
      reference,
      returnUrl: `${base()}/t/${t.token}/receipt`,
      webhookUrl: `${base()}/api/payments/webhook`,
    });
    db.prepare(`INSERT INTO payments (session_id, checkout_id, amount_cents, order_ids, status, created_at)
      VALUES (?, ?, ?, ?, 'PENDING', ?)`).run(bill.sessionId, checkoutId, bill.amountDueCents,
      JSON.stringify(bill.orders.map((o) => o.id)), now());
    return { checkoutId, redirectUrl, amountCents: bill.amountDueCents };
  }

  // Webhook from the gateway. Nothing is marked Paid unless the signature is valid, the
  // outcome is approved and the amount matches what we asked for (FR-17).
  function handleWebhook(rawBody, signature) {
    if (!Buffer.isBuffer(rawBody)) throw new AppError(400, 'BAD_BODY', 'Webhook body is missing');
    if (!signatureValid(secret, rawBody, signature)) throw new AppError(400, 'BAD_SIGNATURE', 'Webhook signature is not valid');
    let msg;
    try {
      msg = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new AppError(400, 'BAD_BODY', 'Webhook body is not JSON');
    }
    const p = db.prepare('SELECT * FROM payments WHERE checkout_id = ?').get(String(msg.checkoutId));
    if (!p) throw new AppError(404, 'NO_PAYMENT', 'Unknown checkout');
    if (p.status !== 'PENDING') return { status: p.status, duplicate: true }; // gateways retry; record once

    const session = db.prepare('SELECT * FROM table_sessions WHERE id = ?').get(p.session_id);
    const table = db.prepare('SELECT * FROM tables WHERE id = ?').get(session.table_id);
    const orderIds = JSON.parse(p.order_ids);

    if (msg.outcome === 'approved') {
      if (Number(msg.amountCents) !== p.amount_cents) {
        throw new AppError(400, 'AMOUNT_MISMATCH', 'Approved amount does not match the bill');
      }
      transaction(db, () => {
        db.prepare("UPDATE payments SET status = 'APPROVED', gateway_ref = ?, completed_at = ? WHERE id = ?")
          .run(String(msg.gatewayRef || ''), now(), p.id);
        orders.markPaid(p.id, orderIds);
        orders.closeSessionIfSettled(p.session_id);
      });
      events.publish('staff', 'payment.approved', { tableNumber: table.number, amountCents: p.amount_cents });
      events.publish(`table:${table.token}`, 'payment.approved', { paymentId: p.id });
      return { status: 'APPROVED', duplicate: false };
    }

    if (msg.outcome === 'declined') {
      transaction(db, () => {
        db.prepare("UPDATE payments SET status = 'DECLINED', gateway_ref = ?, completed_at = ? WHERE id = ?")
          .run(String(msg.gatewayRef || ''), now(), p.id);
        db.prepare("INSERT INTO alerts (kind, table_number, amount_cents, message, at) VALUES ('PAYMENT_FAILED', ?, ?, ?, ?)")
          .run(table.number, p.amount_cents, `Payment declined at table ${table.number}`, now());
      });
      // FR-26: staff see the table and the amount.
      events.publish('staff', 'payment.failed', { tableNumber: table.number, amountCents: p.amount_cents });
      events.publish(`table:${table.token}`, 'payment.failed', { paymentId: p.id });
      return { status: 'DECLINED', duplicate: false };
    }

    db.prepare("UPDATE payments SET status = 'CANCELLED', completed_at = ? WHERE id = ?").run(now(), p.id); // 5a
    return { status: 'CANCELLED', duplicate: false };
  }

  // UC-07 step 7 / FR-20: amount, time, gateway reference and the orders covered.
  function receipt(token, checkoutId) {
    const t = tables.byToken(token);
    const p = db.prepare('SELECT * FROM payments WHERE checkout_id = ?').get(String(checkoutId));
    if (!p) throw new AppError(404, 'NO_PAYMENT', 'No such payment');
    const session = db.prepare('SELECT * FROM table_sessions WHERE id = ?').get(p.session_id);
    if (session.table_id !== t.id) throw new AppError(404, 'NO_PAYMENT', 'No such payment');
    const numbers = JSON.parse(p.order_ids).map((id) => db.prepare('SELECT number FROM orders WHERE id = ?').get(id).number);
    return {
      status: p.status,
      amountCents: p.amount_cents,
      time: p.completed_at,
      gatewayRef: p.gateway_ref,
      orderNumbers: numbers,
      tableNumber: t.number,
    };
  }

  function alerts() {
    return db.prepare('SELECT id, kind, table_number AS tableNumber, amount_cents AS amountCents, message, at FROM alerts WHERE dismissed = 0 ORDER BY id DESC').all();
  }

  function dismissAlert(id) {
    db.prepare('UPDATE alerts SET dismissed = 1 WHERE id = ?').run(Number(id));
  }

  return { startCheckout, handleWebhook, receipt, alerts, dismissAlert };
}

module.exports = { createPaymentAdapter, sign, signatureValid };
