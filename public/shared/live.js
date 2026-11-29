// C7 client side: subscribe to a topic over WebSocket; if the socket cannot open or drops,
// poll the events endpoint every 1 s until it can reconnect (ADR-02, QAS-2).
// Usage: QRLive.connect({ topic, pollUrl, onEvent, onState })
(function () {
  'use strict';
  const POLL_MS = 1000;
  const RETRY_MS = 5000;

  function connect({ topic, pollUrl, onEvent, onState = () => {} }) {
    let seq = 0;
    let ws = null;
    let pollTimer = null;
    let stopped = false;
    const forcePolling = new URLSearchParams(location.search).get('transport') === 'poll';

    function handle(ev) {
      if (typeof ev.seq === 'number' && ev.seq > seq) seq = ev.seq;
      onEvent(ev);
    }

    async function pollOnce() {
      try {
        const r = await fetch(`${pollUrl}?after=${seq}`, { credentials: 'same-origin' });
        if (r.status === 401) return onState('login');
        const body = await r.json();
        if (body.reset) onEvent({ type: 'reset' });
        for (const ev of body.events) handle(ev);
        if (body.events.length === 0 && body.latest > seq) seq = body.latest;
        onState('polling');
      } catch {
        onState('offline');
      }
    }

    function startPolling() {
      if (pollTimer || stopped) return;
      onState('polling');
      pollTimer = setInterval(pollOnce, POLL_MS);
      pollOnce();
    }

    function stopPolling() {
      clearInterval(pollTimer);
      pollTimer = null;
    }

    function openSocket() {
      if (stopped || forcePolling || !('WebSocket' in window)) return startPolling();
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${location.host}/live?topic=${encodeURIComponent(topic)}`);
      let opened = false;
      ws.onopen = () => {
        opened = true;
        stopPolling();
        onState('live');
        onEvent({ type: 'reset' }); // reload full state: covers anything missed while offline
      };
      ws.onmessage = (m) => {
        try {
          handle(JSON.parse(m.data));
        } catch { /* ignore malformed frames */ }
      };
      ws.onclose = () => {
        ws = null;
        if (stopped) return;
        startPolling();
        setTimeout(() => { if (!stopped) openSocket(); }, opened ? 1000 : RETRY_MS);
      };
    }

    openSocket();
    return { stop() { stopped = true; stopPolling(); if (ws) ws.close(); } };
  }

  window.QRLive = { connect };
})();
