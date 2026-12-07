// C3 Access Control — logins, sessions and roles (FR-14, QR-05, QAS-3).
// Passwords are stored as scrypt hashes with a per-user salt. Sessions live in server
// memory (declared limitation: a restart logs everybody out).
'use strict';
const crypto = require('node:crypto');
const { AppError } = require('../errors');

const SESSION_COOKIE = 'qrmos_sid';
const SESSION_HOURS = 8;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 32);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  const [scheme, saltHex, hashHex] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createAccessControl(db, { clock = () => new Date(), secureCookies = false } = {}) {
  const sessions = new Map(); // sid -> { userId, role, displayName, expires }

  function createUser({ username, displayName, password, role }) {
    if (!['staff', 'manager'].includes(role)) throw new AppError(400, 'BAD_ROLE', 'Role must be staff or manager');
    if (!password || password.length < 8) throw new AppError(400, 'WEAK_PASSWORD', 'Password needs at least 8 characters');
    const r = db.prepare('INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)')
      .run(username, displayName || username, hashPassword(password), role);
    return Number(r.lastInsertRowid);
  }

  function login(username, password) {
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || ''));
    if (!user || !verifyPassword(String(password || ''), user.password_hash)) {
      throw new AppError(401, 'BAD_LOGIN', 'Wrong username or password');
    }
    const sid = crypto.randomBytes(24).toString('hex');
    const expires = clock().getTime() + SESSION_HOURS * 3600 * 1000;
    sessions.set(sid, { userId: user.id, role: user.role, displayName: user.display_name, expires });
    return { sid, user: { id: user.id, role: user.role, displayName: user.display_name } };
  }

  function logout(sid) {
    sessions.delete(sid);
  }

  // Returns the session for a raw Cookie header, or null if there is none or it expired.
  function sessionFromCookieHeader(cookieHeader) {
    const sid = parseCookies(cookieHeader)[SESSION_COOKIE];
    if (!sid) return null;
    const s = sessions.get(sid);
    if (!s) return null;
    if (s.expires <= clock().getTime()) {
      sessions.delete(sid);
      return null;
    }
    return { sid, ...s };
  }

  function cookieFor(sid) {
    const parts = [`${SESSION_COOKIE}=${sid}`, 'HttpOnly', 'SameSite=Strict', 'Path=/', `Max-Age=${SESSION_HOURS * 3600}`];
    if (secureCookies) parts.push('Secure');
    return parts.join('; ');
  }

  // Express middleware. 'manager' satisfies 'staff' (Manager specialises Staff, P2 Figure 2).
  function requireRole(role) {
    return (req, res, next) => {
      const s = sessionFromCookieHeader(req.headers.cookie);
      if (!s) return res.status(401).json({ error: 'LOGIN_REQUIRED', message: 'Please log in' });
      if (role === 'manager' && s.role !== 'manager') {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Manager login required' });
      }
      req.user = { id: s.userId, role: s.role, displayName: s.displayName };
      next();
    };
  }

  // For staff HTML pages: redirect to the login page instead of returning JSON (FR-14).
  function requirePageLogin(role) {
    return (req, res, next) => {
      const s = sessionFromCookieHeader(req.headers.cookie);
      if (!s || (role === 'manager' && s.role !== 'manager')) {
        return res.redirect(302, `/login.html?next=${encodeURIComponent(req.originalUrl)}`);
      }
      next();
    };
  }

  return { createUser, login, logout, sessionFromCookieHeader, cookieFor, requireRole, requirePageLogin, SESSION_COOKIE };
}

module.exports = { createAccessControl, hashPassword, verifyPassword, parseCookies };
