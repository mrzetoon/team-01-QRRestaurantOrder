// C2 Staff & Manager Web App (staff part) — the live order queue, status changes, order and
// line cancellation, sold-out flags and payment alerts (UC-03, UC-04; FR-09, FR-10, FR-13,
// FR-19, FR-21 to FR-23, FR-26).
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (c) => `$${(c / 100).toFixed(2)}`;
  const LABEL = { AWAITING_CONFIRMATION: 'Awaiting confirmation', RECEIVED: 'Received', PREPARING: 'Preparing', READY: 'Ready', SERVED: 'Served', CANCELLED: 'Cancelled' };
  const NEXT = { AWAITING_CONFIRMATION: ['RECEIVED', 'Confirm'], RECEIVED: ['PREPARING', 'Start preparing'], PREPARING: ['READY', 'Ready'], READY: ['SERVED', 'Served'] };
  let view = 'server';

  async function call(path, opts = {}) {
    const r = await fetch(path, { credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...opts });
    if (r.status === 401) { location.href = `/login.html?next=${encodeURIComponent('/staff')}`; throw new Error('login'); }
    const body = r.status === 204 ? null : await r.json();
    if (!r.ok) throw new Error(body && body.message);
    return body;
  }

  function showError(msg) {
    $('err').textContent = msg || '';
    $('err').classList.toggle('hidden', !msg);
  }

  // UC-03 step 0: active orders, oldest first, grouped by table check.
  async function loadQueue() {
    const checks = await call(`/api/staff/queue?view=${view}`);
    const q = $('queue');
    if (checks.length === 0) { q.innerHTML = `<div class="empty">No active orders${view === 'kitchen' ? ' for the kitchen' : ''}.</div>`; return; }
    q.innerHTML = checks.map((c) => `
      <section class="panel check" aria-label="Table ${c.tableNumber}">
        <div class="check-head"><span>Table ${c.tableNumber}</span><span class="muted small">${c.orders.length} order${c.orders.length === 1 ? '' : 's'} · check</span></div>
        ${c.orders.map(orderHtml).join('')}
      </section>`).join('');
  }

  function orderHtml(o) {
    const next = NEXT[o.status];
    const kitchenHides = view === 'kitchen' && o.status === 'READY';
    return `<article class="order" data-order="${o.id}">
      <div class="order-head"><span class="onum">#${o.number}</span><span class="badge ${o.status}">${LABEL[o.status]}</span>
        <span class="elapsed ${o.elapsedMinutes >= 20 ? 'late' : ''}" title="Time since received">${o.elapsedMinutes} min</span></div>
      ${o.lines.map((l) => `<div class="ln ${l.cancelled ? 'cancelled' : ''}"><span class="q">${l.quantity}×</span>
        <span style="flex:1"><strong>${esc(l.name)}</strong>${l.optionsText ? `<div class="opts">${esc(l.optionsText)}</div>` : ''}${l.note ? `<div class="note">“${esc(l.note)}”</div>` : ''}${l.cancelled ? `<div class="opts">Cancelled: ${esc(l.cancelReason)}</div>` : ''}</span>
        ${l.cancelled ? '' : `<button class="btn small danger" type="button" data-cancel-line="${l.id}" title="Cancel this line">✕</button>`}</div>`).join('')}
      <div class="muted small">Total ${money(o.totalCents)}</div>
      <div class="actions">
        ${next && !kitchenHides ? `<button class="btn primary" type="button" data-next="${next[0]}">${next[1]}</button>` : ''}
        ${view === 'server' ? '<button class="btn danger" type="button" data-cancel-order>Cancel order</button>' : ''}
      </div>
      <div class="reason hidden"><input type="text" maxlength="100" placeholder="Reason (required)" aria-label="Reason"><button class="btn small danger" type="button" data-confirm-cancel>Cancel</button></div>
    </article>`;
  }

  // Cancelling needs a reason; the reason box opens in place (FR-22, UC-03 2a/6a).
  $('queue').addEventListener('click', async (e) => {
    const art = e.target.closest('[data-order]');
    if (!art) return;
    const id = art.dataset.order;
    const box = art.querySelector('.reason');
    try {
      if (e.target.dataset.next) {
        await call(`/api/staff/orders/${id}/status`, { method: 'POST', body: JSON.stringify({ to: e.target.dataset.next }) });
      } else if (e.target.hasAttribute('data-cancel-order') || e.target.dataset.cancelLine) {
        box.dataset.target = e.target.dataset.cancelLine ? `line:${e.target.dataset.cancelLine}` : 'order';
        box.classList.remove('hidden');
        box.querySelector('input').focus();
        return;
      } else if (e.target.hasAttribute('data-confirm-cancel')) {
        const reason = box.querySelector('input').value;
        const target = box.dataset.target;
        const url = target === 'order' ? `/api/staff/orders/${id}/cancel` : `/api/staff/lines/${target.slice(5)}/cancel`;
        await call(url, { method: 'POST', body: JSON.stringify({ reason }) });
      } else return;
      showError('');
      await loadQueue();
    } catch (err) { showError(err.message); }
  });

  // ---------- sold-out flags (UC-04, FR-13) ----------
  async function loadMenu() {
    const cats = await call('/api/staff/menu');
    $('menuView').innerHTML = `<div class="panel">${cats.map((c) => `<div class="check-head">${esc(c.name)}</div>${c.items.map((i) => `
      <div class="mitem"><span>${esc(i.name)} ${i.available ? '' : '<span class="badge CANCELLED">Sold out</span>'}</span>
        <button class="btn small ${i.available ? 'danger' : 'primary'}" type="button" data-item="${i.id}" data-available="${i.available ? 0 : 1}">${i.available ? 'Mark sold out' : 'Mark available'}</button></div>`).join('')}`).join('')}</div>`;
  }
  $('menuView').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-item]');
    if (!b) return;
    try {
      await call(`/api/staff/items/${b.dataset.item}/availability`, { method: 'POST', body: JSON.stringify({ available: b.dataset.available === '1' }) });
      await loadMenu();
    } catch (err) { showError(err.message); }
  });

  // ---------- payment alerts (FR-26) ----------
  async function loadAlerts() {
    const alerts = await call('/api/staff/alerts');
    $('alerts').innerHTML = alerts.map((a) => `<div class="alert" role="alert"><span>⚠ Payment failed · Table ${a.tableNumber} · ${money(a.amountCents)}</span>
      <button class="btn small" type="button" data-dismiss="${a.id}">Dismiss</button></div>`).join('');
  }
  $('alerts').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-dismiss]');
    if (b) { await call(`/api/staff/alerts/${b.dataset.dismiss}/dismiss`, { method: 'POST' }); loadAlerts(); }
  });

  function setView(v) {
    view = v;
    document.querySelectorAll('.vbtn').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    $('queue').classList.toggle('hidden', v === 'menu');
    $('menuView').classList.toggle('hidden', v !== 'menu');
    (v === 'menu' ? loadMenu() : loadQueue()).catch((err) => showError(err.message));
  }
  document.querySelectorAll('.vbtn').forEach((b) => (b.onclick = () => setView(b.dataset.view)));

  $('logout').onclick = async () => { await fetch('/api/auth/logout', { method: 'POST' }); location.href = '/login.html'; };

  call('/api/auth/me').then((me) => {
    $('who').textContent = me.displayName;
    $('mgrLink').classList.toggle('hidden', me.role !== 'manager');
  }).catch(() => {});

  // FR-19: the elapsed minutes move on even when nothing else changes.
  setInterval(() => { if (view !== 'menu') loadQueue().catch(() => {}); }, 30000);

  setView('server');
  loadAlerts().catch(() => {});

  // FR-09 / QR-01: new orders arrive without a reload (C7).
  QRLive.connect({
    topic: 'staff',
    pollUrl: '/api/staff/events',
    onState: (s) => {
      if (s === 'login') { location.href = '/login.html?next=%2Fstaff'; return; }
      const c = $('conn'); c.className = `conn ${s}`;
      c.textContent = s === 'live' ? '● live' : s === 'polling' ? '● polling (1 s)' : '● offline';
    },
    onEvent: (ev) => {
      if (['order.created', 'order.updated', 'reset'].includes(ev.type) && view !== 'menu') loadQueue().catch(() => {});
      if (['payment.failed', 'payment.approved', 'reset'].includes(ev.type)) loadAlerts().catch(() => {});
      if (ev.type === 'menu.updated' && view === 'menu') loadMenu().catch(() => {});
    },
  });
})();
