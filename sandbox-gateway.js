// Sandbox payment gateway — stands in for the restaurant's real provider (Square, P2 Q1),
// which needs a merchant account the team does not have. It plays the part of trust zone 4
// in the P2 deployment view: it shows its own hosted page, takes the customer's decision,
// and reports the result to our webhook with an HMAC signature, exactly as C8 expects.
//
// It never asks for a card number: the hosted page offers three test outcomes instead.
// This is test infrastructure, not part of QRMOS's own logic.
'use strict';
const crypto = require('node:crypto');
const express = require('express');
const { sign } = require('./adapter');

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function createSandboxGateway({ secret, publicBase }) {
  const checkouts = new Map();

  async function createCheckout({ amountCents, reference, returnUrl, webhookUrl }) {
    const checkoutId = `cs_${crypto.randomBytes(9).toString('hex')}`;
    checkouts.set(checkoutId, { amountCents, reference, returnUrl, webhookUrl, done: false });
    return { checkoutId, redirectUrl: `${typeof publicBase === 'function' ? publicBase() : publicBase}/sandbox-gateway/checkout/${checkoutId}` };
  }

  // Sends the signed result to the merchant's webhook, as a real gateway would.
  async function complete(checkoutId, outcome) {
    const c = checkouts.get(checkoutId);
    if (!c) return null;
    const gatewayRef = outcome === 'cancelled' ? null : `sbx_${crypto.randomBytes(6).toString('hex')}`;
    const body = Buffer.from(JSON.stringify({ checkoutId, outcome, amountCents: c.amountCents, gatewayRef }));
    await fetch(c.webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-sandbox-signature': sign(secret, body) },
      body,
    });
    c.done = true;
    return c;
  }

  function router() {
    const r = express.Router();
    r.get('/checkout/:id', (req, res) => {
      const c = checkouts.get(req.params.id);
      if (!c) return res.status(404).send('Unknown checkout');
      const amount = (c.amountCents / 100).toFixed(2);
      res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Sandbox Checkout</title>
<style>body{font-family:system-ui,sans-serif;max-width:420px;margin:24px auto;padding:0 16px;background:#f4f1ea;color:#222}
.card{background:#fff;border:2px dashed #b45309;border-radius:12px;padding:20px}h1{font-size:20px}
.amt{font-size:32px;font-weight:700;margin:8px 0 16px}button{display:block;width:100%;margin:8px 0;padding:14px;font-size:16px;border-radius:8px;border:1px solid #999;cursor:pointer}
.ok{background:#166534;color:#fff;border:none}.no{background:#991b1b;color:#fff;border:none}.tag{font-size:12px;color:#b45309;font-weight:700;letter-spacing:.05em}</style></head>
<body><div class="card"><div class="tag">SANDBOX PAYMENT GATEWAY — NOT QRMOS — NO REAL MONEY</div>
<h1>Pay ${escapeHtml(c.reference)}</h1><div class="amt">$${amount}</div>
<p>A real gateway would ask for a card here. This sandbox only lets you pick a test result.</p>
<form method="post" action="/sandbox-gateway/checkout/${escapeHtml(req.params.id)}/complete">
<button class="ok" name="outcome" value="approved" type="submit">Approve (test card)</button>
<button class="no" name="outcome" value="declined" type="submit">Decline (test card)</button>
<button name="outcome" value="cancelled" type="submit">Cancel and go back</button></form></div></body></html>`);
    });
    r.post('/checkout/:id/complete', express.urlencoded({ extended: false }), async (req, res, next) => {
      try {
        const outcome = ['approved', 'declined', 'cancelled'].includes(req.body.outcome) ? req.body.outcome : 'cancelled';
        const c = await complete(req.params.id, outcome);
        if (!c) return res.status(404).send('Unknown checkout');
        res.redirect(303, `${c.returnUrl}?checkout=${encodeURIComponent(req.params.id)}`);
      } catch (err) {
        next(err);
      }
    });
    return r;
  }

  return { createCheckout, complete, router, SIGNATURE_HEADER: 'x-sandbox-signature' };
}

module.exports = { createSandboxGateway };
