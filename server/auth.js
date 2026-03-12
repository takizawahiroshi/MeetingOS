// ============================================================
// MeetingOS v8.0 — 認証モジュール (#1 認証 + #2 マルチテナント)
// → server/auth.js に配置
// ============================================================
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

// === パスワードハッシュ (bcryptの代替: pbkdf2 — 追加依存なし) ===
const SALT_LEN = 32;
const KEY_LEN = 64;
const ITERATIONS = 100000;
const DIGEST = 'sha512';

function hashPassword(password) {
  const salt = crypto.randomBytes(SALT_LEN).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, ITERATIONS, KEY_LEN, DIGEST).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const verify = crypto.pbkdf2Sync(password, salt, ITERATIONS, KEY_LEN, DIGEST).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(verify, 'hex'));
}

// === JWT (軽量実装 — 追加依存なし) ===
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
const JWT_EXPIRES = parseInt(process.env.JWT_EXPIRES_HOURS || '24') * 3600 * 1000;
const REFRESH_EXPIRES = parseInt(process.env.JWT_REFRESH_DAYS || '30') * 86400 * 1000;

function base64url(data) {
  return Buffer.from(data).toString('base64url');
}

function createToken(payload, expiresIn = JWT_EXPIRES) {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Date.now();
  const body = base64url(JSON.stringify({ ...payload, iat: now, exp: now + expiresIn }));
  const signature = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

function verifyToken(token) {
  try {
    const [header, body, signature] = token.split('.');
    const expected = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (payload.exp && payload.exp < Date.now()) return null;
    return payload;
  } catch { return null; }
}

function createRefreshToken(userId) {
  return createToken({ userId, type: 'refresh' }, REFRESH_EXPIRES);
}

// === Express Middleware ===
function authMiddleware(req, res, next) {
  // 公開エンドポイントはスキップ（req.originalUrl でフルパスをチェック）
  const publicPaths = ['/health', '/api/auth/login', '/api/auth/signup', '/api/auth/refresh', '/api/shared/', '/api/billing/webhook', '/manifest.json', '/api/progress/', '/api/session/', '/api/errors', '/api/analytics'];
  const checkPath = req.originalUrl || req.path;
  if (publicPaths.some(p => checkPath.startsWith(p))) return next();

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: '認証が必要です。ログインしてください。', code: 'AUTH_REQUIRED' });
  }

  const token = authHeader.slice(7);
  const payload = verifyToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'セッションが期限切れです。再ログインしてください。', code: 'TOKEN_EXPIRED' });
  }
  if (payload.type === 'refresh') {
    return res.status(401).json({ error: '無効なトークンです。', code: 'INVALID_TOKEN' });
  }

  // #2 マルチテナント: req.userにユーザー情報をセット
  req.user = { id: payload.userId, email: payload.email, name: payload.name, role: payload.role || 'member' };
  next();
}

// 管理者限定ミドルウェア
function adminOnly(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'この操作は管理者のみ実行できます。', code: 'ADMIN_REQUIRED' });
  }
  next();
}

// === 認証ルーター生成 ===
function createAuthRoutes(db) {
  const express = require('express');
  const router = express.Router();

  // POST /api/auth/signup — ユーザー登録
  router.post('/signup', (req, res) => {
    try {
      const { email, password, name, organization } = req.body;

      // バリデーション
      if (!email || !password || !name) {
        return res.status(400).json({ error: 'メールアドレス、パスワード、名前は必須です。' });
      }
      if (password.length < 8) {
        return res.status(400).json({ error: 'パスワードは8文字以上で設定してください。' });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'メールアドレスの形式が正しくありません。' });
      }

      // 重複チェック
      const existing = db.table('users').all().find(u => u.email === email.toLowerCase());
      if (existing) {
        return res.status(409).json({ error: 'このメールアドレスは既に登録されています。' });
      }

      // 最初のユーザーはadmin
      const isFirst = db.table('users').count() === 0;

      const user = db.table('users').insert({
        email: email.toLowerCase(),
        password: hashPassword(password),
        name: name.trim(),
        organization: organization || '',
        role: isFirst ? 'admin' : 'member',
        active: true,
      });

      const accessToken = createToken({ userId: user.id, email: user.email, name: user.name, role: user.role });
      const refreshToken = createRefreshToken(user.id);

      res.status(201).json({
        user: { id: user.id, email: user.email, name: user.name, role: user.role, organization: user.organization },
        accessToken,
        refreshToken,
      });
    } catch (err) {
      res.status(500).json({ error: `登録エラー: ${err.message}` });
    }
  });

  // POST /api/auth/login — ログイン
  router.post('/login', (req, res) => {
    try {
      const { email, password } = req.body;
      if (!email || !password) {
        return res.status(400).json({ error: 'メールアドレスとパスワードを入力してください。' });
      }

      const user = db.table('users').all().find(u => u.email === email.toLowerCase());
      if (!user || !verifyPassword(password, user.password)) {
        return res.status(401).json({ error: 'メールアドレスまたはパスワードが間違っています。' });
      }
      if (!user.active) {
        return res.status(403).json({ error: 'アカウントが無効になっています。管理者に連絡してください。' });
      }

      const accessToken = createToken({ userId: user.id, email: user.email, name: user.name, role: user.role });
      const refreshToken = createRefreshToken(user.id);

      // 最終ログイン更新
      db.table('users').update(user.id, { lastLoginAt: new Date().toISOString() });

      res.json({
        user: { id: user.id, email: user.email, name: user.name, role: user.role, organization: user.organization },
        accessToken,
        refreshToken,
      });
    } catch (err) {
      res.status(500).json({ error: `ログインエラー: ${err.message}` });
    }
  });

  // POST /api/auth/refresh — トークン更新
  router.post('/refresh', (req, res) => {
    try {
      const { refreshToken } = req.body;
      if (!refreshToken) return res.status(400).json({ error: 'リフレッシュトークンが必要です。' });

      const payload = verifyToken(refreshToken);
      if (!payload || payload.type !== 'refresh') {
        return res.status(401).json({ error: 'リフレッシュトークンが無効です。再ログインしてください。', code: 'REFRESH_EXPIRED' });
      }

      const user = db.table('users').find(payload.userId);
      if (!user || !user.active) {
        return res.status(401).json({ error: 'ユーザーが見つかりません。' });
      }

      const accessToken = createToken({ userId: user.id, email: user.email, name: user.name, role: user.role });
      const newRefreshToken = createRefreshToken(user.id);

      res.json({ accessToken, refreshToken: newRefreshToken });
    } catch (err) {
      res.status(500).json({ error: `トークン更新エラー: ${err.message}` });
    }
  });

  // GET /api/auth/me — 現在のユーザー情報
  router.get('/me', authMiddleware, (req, res) => {
    const user = db.table('users').find(req.user.id);
    if (!user) return res.status(404).json({ error: 'ユーザーが見つかりません。' });
    res.json({ id: user.id, email: user.email, name: user.name, role: user.role, organization: user.organization, createdAt: user.createdAt });
  });

  // PUT /api/auth/password — パスワード変更
  router.put('/password', authMiddleware, (req, res) => {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) return res.status(400).json({ error: '現在のパスワードと新しいパスワードが必要です。' });
    if (newPassword.length < 8) return res.status(400).json({ error: 'パスワードは8文字以上で設定してください。' });

    const user = db.table('users').find(req.user.id);
    if (!verifyPassword(currentPassword, user.password)) {
      return res.status(401).json({ error: '現在のパスワードが間違っています。' });
    }

    db.table('users').update(user.id, { password: hashPassword(newPassword) });
    res.json({ message: 'パスワードを変更しました。' });
  });

  // GET /api/auth/users — ユーザー一覧（管理者のみ）
  router.get('/users', authMiddleware, adminOnly, (req, res) => {
    const users = db.table('users').all().map(u => ({
      id: u.id, email: u.email, name: u.name, role: u.role,
      organization: u.organization, active: u.active,
      lastLoginAt: u.lastLoginAt, createdAt: u.createdAt,
    }));
    res.json({ users });
  });

  // PUT /api/auth/users/:id/role — 権限変更（管理者のみ）
  router.put('/users/:id/role', authMiddleware, adminOnly, (req, res) => {
    const { role } = req.body;
    if (!['admin', 'member', 'viewer'].includes(role)) {
      return res.status(400).json({ error: '無効な権限です。admin / member / viewer のいずれかを指定してください。' });
    }
    const updated = db.table('users').update(req.params.id, { role });
    if (!updated) return res.status(404).json({ error: 'ユーザーが見つかりません。' });
    res.json({ message: `権限を ${role} に変更しました。` });
  });

  return router;
}

module.exports = { hashPassword, verifyPassword, createToken, verifyToken, authMiddleware, adminOnly, createAuthRoutes, JWT_SECRET };
