// C1 Customer Web App — menu, shared cart, confirmation, order status and pay screens for
// one table (UC-01, UC-02, UC-07). Holds no prices of its own: every total shown comes
// from the server (ADR-05, "do not trust the client").
(function () {
  'use strict';
  const token = location.pathname.split('/')[2];
  const api = (p) => `/api/t/${token}${p}`;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (c) => `$${(c / 100).toFixed(2)}`;

  const T = {
    en: { menu: 'Menu', orders: 'My orders', table: 'Table', soldOut: 'Sold out', add: 'Add to cart', note: 'Note for the kitchen (optional)',
      qty: 'Quantity', allergens: 'Allergens', cart: 'Your table’s cart', shared: 'Everyone at this table shares this cart.', empty: 'The cart is empty.',
      submit: 'Submit order', remove: 'Remove', total: 'Total', items: (n) => `${n} item${n === 1 ? '' : 's'}`, confirmed: 'Order sent',
      number: 'Order number', awaiting: 'A server will confirm it shortly.', back: 'Back to the menu', noOrders: 'No orders yet for this table.',
      pay: 'Pay the bill', due: 'Amount due', confirmPay: 'Pay', nothing: 'There is nothing to pay.', paid: 'Paid', retry: 'Order not sent — try again.',
      inactive: 'This table is not taking orders. Please ask a server.', cancelled: 'Cancelled',
      status: { AWAITING_CONFIRMATION: 'Awaiting confirmation', RECEIVED: 'Received', PREPARING: 'Preparing', READY: 'Ready', SERVED: 'Served', CANCELLED: 'Cancelled' } },
    es: { menu: 'Menú', orders: 'Mis pedidos', table: 'Mesa', soldOut: 'Agotado', add: 'Agregar al carrito', note: 'Nota para la cocina (opcional)',
      qty: 'Cantidad', allergens: 'Alérgenos', cart: 'Carrito de la mesa', shared: 'Todos en esta mesa comparten este carrito.', empty: 'El carrito está vacío.',
      submit: 'Enviar pedido', remove: 'Quitar', total: 'Total', items: (n) => `${n} artículo${n === 1 ? '' : 's'}`, confirmed: 'Pedido enviado',
      number: 'Número de pedido', awaiting: 'Un mesero lo confirmará en breve.', back: 'Volver al menú', noOrders: 'Aún no hay pedidos en esta mesa.',
      pay: 'Pagar la cuenta', due: 'Total a pagar', confirmPay: 'Pagar', nothing: 'No hay nada que pagar.', paid: 'Pagado', retry: 'Pedido no enviado — inténtelo de nuevo.',
      inactive: 'Esta mesa no está recibiendo pedidos. Pida ayuda a un mesero.', cancelled: 'Cancelado',
      status: { AWAITING_CONFIRMATION: 'Esperando confirmación', RECEIVED: 'Recibido', PREPARING: 'En preparación', READY: 'Listo', SERVED: 'Servido', CANCELLED: 'Cancelado' } },
  };
  let lang = (() => { try { return localStorage.getItem('qrmos-lang') || 'en'; } catch { return 'en'; } })();
  const t = () => T[lang];

  const state = { menu: null, cart: null, active: true, view: 'menu', pendingKey: null };

  async function call(path, opts = {}) {
    const r = await fetch(api(path), { headers: { 'content-type': 'application/json' }, ...opts });
    const body = r.status === 204 ? null : await r.json();
    if (!r.ok) { const e = new Error(body && body.message); e.status = r.status; e.body = body; throw e; }
    return body;
  }

  function showError(msg) {
    const box = $('pageError');
    if (!msg) return box.classList.add('hidden');
    box.textContent = msg;
    box.classList.remove('hidden');
  }

  // ---------- menu (UC-01 step 2) ----------
  async function loadMenu() {
    const [info, menu] = await Promise.all([call(''), call(`/menu?lang=${lang}`)]);
    state.menu = menu;
    state.active = menu.active;
    $('restaurant').textContent = info.restaurant;
    $('tableLabel').textContent = `${t().table} ${menu.tableNumber}`;
    document.title = `${info.restaurant} · ${t().table} ${menu.tableNumber}`;
    $('inactive').textContent = t().inactive;
    $('inactive').classList.toggle('hidden', menu.active);
    renderMenu();
  }

  function renderMenu() {
    const el = $('view-menu');
    el.innerHTML = state.menu.categories.map((c) => `
      <h2 class="cat">${esc(c.name)}</h2>
      ${c.items.map((i) => `
        <button class="item" type="button" data-item="${i.id}" ${i.available && state.active ? '' : 'disabled'}>
          <span><span class="name">${esc(i.name)}</span>
            <span class="desc">${esc(i.description)}</span>
            ${i.available ? '' : `<span class="soldout">${t().soldOut}</span>`}</span>
          <span class="price">${money(i.priceCents)}</span>
        </button>`).join('')}`).join('');
  }

  function findItem(id) {
    for (const c of state.menu.categories) for (const i of c.items) if (i.id === id) return i;
    return null;
  }

  // ---------- item sheet (UC-01 steps 3–7) ----------
  function openItem(id) {
    const item = findItem(id);
    if (!item || !item.available) return;
    const groups = {};
    for (const o of item.options) (groups[o.group] = groups[o.group] || []).push(o);
    let qty = 1;
    const content = $('sheetContent');
    content.innerHTML = `
      <h3 id="sheetTitle">${esc(item.name)}</h3>
      <p class="muted">${esc(item.description)}</p>
      ${item.allergens.length ? `<div><strong>${t().allergens}:</strong> ${item.allergens.map((a) => `<span class="chip allergen">${esc(a)}</span>`).join('')}</div>` : ''}
      ${Object.entries(groups).map(([g, opts], gi) => `<fieldset><legend>${esc(g)}</legend>
        ${opts.map((o, oi) => `<label class="opt"><span><input type="radio" name="g${gi}" value="${o.id}" data-delta="${o.priceDeltaCents}" ${oi === 0 ? 'checked' : ''}> ${esc(o.name)}</span>
          <span class="muted">${o.priceDeltaCents ? `+${money(o.priceDeltaCents)}` : ''}</span></label>`).join('')}</fieldset>`).join('')}
      <div class="qty"><span>${t().qty}</span><button class="btn small" type="button" id="qMinus" aria-label="−1">−</button>
        <output id="qOut">1</output><button class="btn small" type="button" id="qPlus" aria-label="+1">+</button></div>
      <label for="note">${t().note}</label>
      <textarea id="note" rows="2" maxlength="200"></textarea>
      <div class="counter"><span id="noteCount">0</span>/200</div>
      <div id="sheetErr" class="error hidden" role="alert"></div>
      <button class="btn primary" style="width:100%;margin-top:10px" type="button" id="addBtn"></button>`;
    const price = () => {
      let unit = item.priceCents;
      content.querySelectorAll('input[type=radio]:checked').forEach((r) => { unit += Number(r.dataset.delta); });
      return unit * qty;
    };
    const refresh = () => {
      $('qOut').textContent = qty;
      $('addBtn').textContent = `${t().add} · ${money(price())}`; // UC-01 step 6 (display only)
    };
    content.querySelectorAll('input[type=radio]').forEach((r) => r.addEventListener('change', refresh));
    $('qMinus').onclick = () => { qty = Math.max(1, qty - 1); refresh(); };
    $('qPlus').onclick = () => { qty = Math.min(99, qty + 1); refresh(); };
    $('note').oninput = () => { $('noteCount').textContent = $('note').value.length; };
    $('addBtn').onclick = async () => {
      const optionIds = [...content.querySelectorAll('input[type=radio]:checked')].map((r) => Number(r.value));
      try {
        state.cart = await call('/cart/lines', { method: 'POST', body: JSON.stringify({ itemId: item.id, optionIds, quantity: qty, note: $('note').value }) });
        closeSheet();
        renderCartBar();
      } catch (e) {
        $('sheetErr').textContent = e.message;
        $('sheetErr').classList.remove('hidden');
        if (e.status === 409 || e.status === 403) loadMenu();
      }
    };
    refresh();
    openSheet();
  }

  // ---------- cart (UC-01 steps 8–14, FR-06, FR-27) ----------
  async function loadCart() {
    state.cart = await call('/cart');
    renderCartBar();
    if (!$('sheet').classList.contains('hidden') && $('sheetContent').dataset.kind === 'cart') renderCart();
  }

  function renderCartBar() {
    const c = state.cart;
    const show = c && c.lineCount > 0 && state.view === 'menu';
    $('cartBar').classList.toggle('hidden', !show);
    if (c) {
      $('cartCount').textContent = t().items(c.lines.reduce((s, l) => s + l.quantity, 0));
      $('cartTotal').textContent = money(c.totalCents);
    }
  }

  function renderCart(errorMsg) {
    const c = state.cart;
    const content = $('sheetContent');
    content.dataset.kind = 'cart';
    content.innerHTML = `
      <h3 id="sheetTitle">${t().cart}</h3><p class="muted small">${t().shared}</p>
      ${c.lines.length === 0 ? `<p>${t().empty}</p>` : c.lines.map((l) => `
        <div class="line"><div class="row"><strong>${esc(l.name)}</strong><span class="price">${money(l.lineTotalCents)}</span></div>
          ${l.optionsText ? `<div class="muted small">${esc(l.optionsText)}</div>` : ''}
          ${l.note ? `<div class="muted small">“${esc(l.note)}”</div>` : ''}
          <div class="row" style="margin-top:6px"><div class="qty" style="margin:0">
            <button class="btn small" type="button" data-dec="${l.id}" data-q="${l.quantity}" aria-label="−1">−</button><output>${l.quantity}</output>
            <button class="btn small" type="button" data-inc="${l.id}" data-q="${l.quantity}" aria-label="+1">+</button></div>
            <button class="btn small danger" type="button" data-remove="${l.id}">${t().remove}</button></div></div>`).join('')}
      <div class="row total"><span>${t().total}</span><span class="price">${money(c.totalCents)}</span></div>
      ${errorMsg ? `<div class="error" role="alert">${esc(errorMsg)}</div>` : ''}
      <button class="btn primary" style="width:100%;margin-top:12px" type="button" id="submitBtn" ${c.lines.length && state.active ? '' : 'disabled'}>${t().submit}</button>`;
    content.querySelectorAll('[data-dec]').forEach((b) => (b.onclick = () => changeQty(b.dataset.dec, Number(b.dataset.q) - 1)));
    content.querySelectorAll('[data-inc]').forEach((b) => (b.onclick = () => changeQty(b.dataset.inc, Number(b.dataset.q) + 1)));
    content.querySelectorAll('[data-remove]').forEach((b) => (b.onclick = () => removeLine(b.dataset.remove)));
    $('submitBtn').onclick = submit;
  }

  async function changeQty(lineId, q) {
    try {
      state.cart = q < 1 ? await call(`/cart/lines/${lineId}`, { method: 'DELETE' })
        : await call(`/cart/lines/${lineId}`, { method: 'PATCH', body: JSON.stringify({ quantity: q }) });
      renderCart(); renderCartBar();
    } catch (e) { await loadCart(); renderCart(e.message); }
  }

  async function removeLine(lineId) {
    try { state.cart = await call(`/cart/lines/${lineId}`, { method: 'DELETE' }); } catch { await loadCart(); }
    renderCart(); renderCartBar();
  }

  // One submission key per attempt; a retry after a failure reuses it (FR-18, 13a).
  async function submit() {
    if (!state.pendingKey) state.pendingKey = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()).replace(/-/g, '');
    $('submitBtn').disabled = true;
    try {
      const order = await call('/orders', { method: 'POST', body: JSON.stringify({ submissionKey: state.pendingKey }) });
      state.pendingKey = null;
      closeSheet();
      showConfirmation(order);
    } catch (e) {
      if (e.status === 409 && e.body && e.body.error === 'ITEMS_SOLD_OUT') state.pendingKey = null; // the cart changed
      await loadCart().catch(() => {});
      await loadMenu().catch(() => {});
      renderCart(e.status ? e.message : t().retry);
    }
  }

  function showConfirmation(o) {
    setView('confirm');
    $('view-confirm').innerHTML = `<div class="panel pad">
      <div class="muted">${t().confirmed}</div><div class="muted small">${t().number}</div><div class="big">#${o.number}</div>
      ${o.lines.map((l) => `<div class="row line"><span>${l.quantity} × ${esc(l.name)}${l.optionsText ? ` <span class="muted small">(${esc(l.optionsText)})</span>` : ''}</span><span class="price">${money(l.lineTotalCents)}</span></div>`).join('')}
      <div class="row total"><span>${t().total}</span><span class="price">${money(o.totalCents)}</span></div>
      <p><span class="badge ${o.status}">${t().status[o.status]}</span> ${t().awaiting}</p>
      <button class="btn" type="button" id="backBtn">${t().back}</button></div>`;
    $('backBtn').onclick = () => setView('menu');
  }

  // ---------- order status and bill (UC-02, UC-07) ----------
  async function loadOrders() {
    const [orders, bill] = await Promise.all([call('/orders'), call('/bill')]);
    $('ordersList').innerHTML = orders.length === 0 ? `<p class="muted">${t().noOrders}</p>` : orders.map((o) => `
      <div class="panel pad order"><div class="row"><strong>#${o.number}</strong><span class="badge ${o.status}">${t().status[o.status]}</span></div>
        ${o.lines.map((l) => `<div class="row small ${l.cancelled ? 'strike' : ''}"><span>${l.quantity} × ${esc(l.name)}</span><span class="price">${money(l.lineTotalCents)}</span></div>`).join('')}
        <div class="row"><span>${o.paid ? `<span class="paid">${t().paid}</span>` : ''}</span><span class="price">${money(o.totalCents)}</span></div></div>`).join('');
    const box = $('billBox');
    box.classList.toggle('hidden', orders.length === 0);
    box.innerHTML = bill.amountDueCents === 0 ? `<p class="muted">${t().nothing}</p>` : `
      <div class="row total"><span>${t().due}</span><span class="price">${money(bill.amountDueCents)}</span></div>
      <p class="muted small">${bill.orders.map((o) => `#${o.number}`).join(', ')}</p>
      <button class="btn primary" style="width:100%" type="button" id="payBtn">${t().confirmPay} ${money(bill.amountDueCents)}</button>`;
    if ($('payBtn')) $('payBtn').onclick = pay;
  }

  async function pay() {
    $('payBtn').disabled = true;
    try {
      const r = await call('/pay', { method: 'POST' });
      location.href = r.redirectUrl; // the gateway's own page (ADR-03, CON-02)
    } catch (e) { showError(e.message); $('payBtn').disabled = false; }
  }

  // ---------- plumbing ----------
  function openSheet() { $('sheet').classList.remove('hidden'); }
  function closeSheet() { $('sheet').classList.add('hidden'); $('sheetContent').dataset.kind = ''; }

  function setView(v) {
    state.view = v;
    for (const name of ['menu', 'orders', 'confirm']) $(`view-${name}`).classList.toggle('hidden', name !== v);
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    renderCartBar();
    if (v === 'orders') loadOrders().catch((e) => showError(e.message));
  }

  function applyLang() {
    $('tabMenu').textContent = t().menu;
    $('tabOrders').textContent = t().orders;
    $('langBtn').textContent = lang === 'en' ? 'ES' : 'EN';
    $('langBtn').setAttribute('aria-label', lang === 'en' ? 'Español' : 'English');
    document.documentElement.lang = lang;
  }

  $('langBtn').onclick = () => {
    lang = lang === 'en' ? 'es' : 'en';
    try { localStorage.setItem('qrmos-lang', lang); } catch { /* private mode */ }
    applyLang(); loadMenu(); renderCartBar();
    if (state.view === 'orders') loadOrders();
  };
  document.querySelectorAll('.tab').forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  $('view-menu').addEventListener('click', (e) => { const b = e.target.closest('[data-item]'); if (b) openItem(Number(b.dataset.item)); });
  $('cartBar').onclick = () => { renderCart(); openSheet(); };
  $('sheetClose').onclick = closeSheet;
  $('sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });

  applyLang();
  Promise.all([loadMenu(), loadCart()]).catch((e) => showError(e.message));

  // Live updates for this table: shared cart, order status (FR-11, FR-27).
  QRLive.connect({
    topic: `table:${token}`,
    pollUrl: api('/events'),
    onState: (s) => { const c = $('conn'); c.className = `conn ${s}`; c.textContent = s === 'live' ? '● live' : s === 'polling' ? '● polling' : s === 'offline' ? '● offline' : ''; },
    onEvent: (ev) => {
      if (ev.type === 'cart.updated' || ev.type === 'reset') loadCart().catch(() => {});
      if (ev.type === 'reset') loadMenu().catch(() => {});
      if (['order.updated', 'order.created', 'payment.approved', 'payment.failed', 'reset'].includes(ev.type) && state.view === 'orders') loadOrders().catch(() => {});
    },
  });
})();
