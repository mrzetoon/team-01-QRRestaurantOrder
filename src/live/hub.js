// C7 Live Update Hub — pushes events to subscribed screens over WebSocket, with a
// 1-second polling fallback (ADR-02, QAS-1, QAS-2, spike 01).
//
// Topics: 'staff' (needs a staff/manager session, QR-05) and 'table:<token>' (one table's
// phones). Every event gets a sequence number; screens that cannot keep a socket open ask
// GET .../events?after=<seq> every second and receive what they missed.
'use strict';
const { WebSocketServer } = require('ws');

const BUFFER_SIZE = 1000;

function createHub({ clock = () => new Date() } = {}) {
  let seq = 0;
  const buffer = []; // { seq, topic, type, data, at }
  const sockets = new Set(); // { ws, topics:Set }

  function publish(topic, type, data = {}) {
    const ev = { seq: ++seq, topic, type, data, at: clock().toISOString() };
    buffer.push(ev);
    if (buffer.length > BUFFER_SIZE) buffer.shift();
    const msg = JSON.stringify(ev);
    for (const s of sockets) {
      if (s.topics.has(topic) && s.ws.readyState === 1) s.ws.send(msg);
    }
    return ev;
  }

  // Polling fallback: events on `topic` with seq > after. `reset` tells the client that
  // events it has not seen fell out of the buffer, so it must reload the full state.
  function since(topic, after) {
    const a = Number(after) || 0;
    const oldest = buffer.length ? buffer[0].seq : seq + 1;
    return {
      latest: seq,
      reset: a > 0 && a < oldest - 1,
      events: buffer.filter((e) => e.topic === topic && e.seq > a),
    };
  }

  // Attaches the WebSocket endpoint /live to an HTTP server. `authorize(req, topic)` decides
  // whether this connection may subscribe to the topic.
  function attach(server, authorize) {
    const wss = new WebSocketServer({ noServer: true });
    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname !== '/live') return socket.destroy();
      const topic = url.searchParams.get('topic') || '';
      if (!authorize(req, topic)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        return socket.destroy();
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        const entry = { ws, topics: new Set([topic]) };
        sockets.add(entry);
        ws.send(JSON.stringify({ seq, topic, type: 'hello', data: {} }));
        ws.on('close', () => sockets.delete(entry));
        ws.on('error', () => sockets.delete(entry));
      });
    });
    return wss;
  }

  function subscriberCount(topic) {
    let n = 0;
    for (const s of sockets) if (s.topics.has(topic)) n += 1;
    return n;
  }

  return { publish, since, attach, subscriberCount };
}

module.exports = { createHub, BUFFER_SIZE };
