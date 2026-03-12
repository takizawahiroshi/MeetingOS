// ============================================================
// MeetingOS v8.0 — セキュリティモジュール (#3 helmet + #4 validation + #5 SSRF)
// → server/security.js に配置
// ============================================================

// === #3 セキュリティヘッダ (helmetの軽量代替 — 追加依存なし) ===
function securityHeaders(req, res, next) {
  // XSS Protection
  res.setHeader('X-XSS-Protection', '1; mode=block');
  // Content Type sniffing防止
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Clickjacking防止
  res.setHeader('X-Frame-Options', 'DENY');
  // Referrer制御
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // HSTS (HTTPS強制)
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  // CSP (Content Security Policy)
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https://api.openai.com https://api.anthropic.com https://api.assemblyai.com",
    "frame-ancestors 'none'",
  ].join('; '));
  // Permissions Policy
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  next();
}

// === HTTPS リダイレクト (#8) ===
function httpsRedirect(req, res, next) {
  if (process.env.NODE_ENV === 'production' && req.headers['x-forwarded-proto'] !== 'https') {
    return res.redirect(301, `https://${req.headers.host}${req.url}`);
  }
  next();
}

// === #4 入力バリデーション ===
function validate(schema) {
  return (req, res, next) => {
    const errors = [];
    for (const [field, rules] of Object.entries(schema)) {
      const value = req.body[field];

      if (rules.required && (value === undefined || value === null || value === '')) {
        errors.push(`${field}: 必須項目です`);
        continue;
      }
      if (value === undefined || value === null) continue;

      if (rules.type === 'string' && typeof value !== 'string') {
        errors.push(`${field}: 文字列で入力してください`);
      }
      if (rules.type === 'number' && typeof value !== 'number') {
        errors.push(`${field}: 数値で入力してください`);
      }
      if (rules.type === 'array' && !Array.isArray(value)) {
        errors.push(`${field}: 配列で入力してください`);
      }
      if (rules.minLength && typeof value === 'string' && value.length < rules.minLength) {
        errors.push(`${field}: ${rules.minLength}文字以上で入力してください`);
      }
      if (rules.maxLength && typeof value === 'string' && value.length > rules.maxLength) {
        errors.push(`${field}: ${rules.maxLength}文字以下で入力してください`);
      }
      if (rules.pattern && typeof value === 'string' && !rules.pattern.test(value)) {
        errors.push(`${field}: ${rules.patternMsg || '形式が正しくありません'}`);
      }
      if (rules.enum && !rules.enum.includes(value)) {
        errors.push(`${field}: ${rules.enum.join(' / ')} のいずれかを選択してください`);
      }
    }
    if (errors.length > 0) {
      return res.status(400).json({ error: errors.join(', '), validationErrors: errors });
    }
    next();
  };
}

// バリデーションスキーマ集
const schemas = {
  signup: {
    email: { required: true, type: 'string', pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, patternMsg: 'メールアドレスの形式が正しくありません' },
    password: { required: true, type: 'string', minLength: 8, maxLength: 128 },
    name: { required: true, type: 'string', minLength: 1, maxLength: 100 },
  },
  login: {
    email: { required: true, type: 'string' },
    password: { required: true, type: 'string' },
  },
  meeting: {
    title: { required: true, type: 'string', maxLength: 500 },
  },
  webhook: {
    webhookUrl: { required: true, type: 'string', pattern: /^https:\/\/.+/, patternMsg: 'HTTPS URLを入力してください' },
  },
};

// === #5 SSRF保護: Webhook URL検証 ===
const { URL } = require('url');
const net = require('net');

// プライベートIPレンジ
function isPrivateIP(ip) {
  // IPv4 private ranges
  if (/^10\./.test(ip)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (/^192\.168\./.test(ip)) return true;
  if (/^127\./.test(ip)) return true;
  if (/^0\./.test(ip)) return true;
  if (ip === '::1' || ip === 'localhost') return true;
  // Link-local
  if (/^169\.254\./.test(ip)) return true;
  // AWS metadata
  if (ip === '169.254.169.254') return true;
  return false;
}

// Webhook URLの安全性チェック
function validateWebhookUrl(urlString) {
  try {
    const url = new URL(urlString);

    // HTTPSのみ許可
    if (url.protocol !== 'https:') {
      return { valid: false, error: 'Webhook URLはHTTPS必須です' };
    }

    // ホワイトリスト（Slack, Teams, Discord等の公知サービス）
    const allowedDomains = [
      'hooks.slack.com',
      'outlook.office.com',
      'discord.com',
      'discordapp.com',
      'webhook.site', // テスト用
    ];

    const hostname = url.hostname.toLowerCase();
    const isDomainAllowed = allowedDomains.some(d => hostname === d || hostname.endsWith('.' + d));

    // ホワイトリスト外の場合、プライベートIP拒否
    if (!isDomainAllowed) {
      // DNS解決はできないが、明らかなプライベートアドレスは拒否
      if (isPrivateIP(hostname)) {
        return { valid: false, error: 'プライベートIPアドレスへのWebhookは許可されていません' };
      }
      // IP直指定の拒否
      if (net.isIP(hostname)) {
        return { valid: false, error: 'IPアドレス直接指定は許可されていません。ドメイン名を使用してください' };
      }
    }

    // ポート制限 (443のみ)
    if (url.port && url.port !== '443') {
      return { valid: false, error: 'Webhook URLは標準ポート(443)のみ許可されています' };
    }

    return { valid: true };
  } catch (e) {
    return { valid: false, error: 'URLの形式が正しくありません' };
  }
}

// Webhookリクエスト用ミドルウェア
function validateWebhook(req, res, next) {
  const { webhookUrl } = req.body;
  if (!webhookUrl) return res.status(400).json({ error: 'Webhook URLが必要です' });

  const check = validateWebhookUrl(webhookUrl);
  if (!check.valid) return res.status(400).json({ error: check.error });

  next();
}

// === XSSサニタイズ ===
function sanitizeString(str) {
  if (typeof str !== 'string') return str;
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

function sanitizeObject(obj) {
  if (typeof obj === 'string') return sanitizeString(obj);
  if (Array.isArray(obj)) return obj.map(sanitizeObject);
  if (obj && typeof obj === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(obj)) {
      clean[sanitizeString(k)] = sanitizeObject(v);
    }
    return clean;
  }
  return obj;
}

// === Graceful Shutdown (#17) ===
function setupGracefulShutdown(server, cleanup) {
  let isShuttingDown = false;

  const shutdown = async (signal) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\n[${signal}] Graceful shutdown starting...`);

    // 新規リクエスト拒否
    server.close(() => {
      console.log('[Shutdown] HTTP server closed');
    });

    // クリーンアップ (DB flush等)
    if (cleanup) {
      try { await cleanup(); } catch (e) { console.error('[Shutdown] Cleanup error:', e); }
    }

    // 10秒後に強制終了
    setTimeout(() => {
      console.error('[Shutdown] Forced exit after timeout');
      process.exit(1);
    }, 10000);

    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

module.exports = {
  securityHeaders, httpsRedirect, validate, schemas,
  validateWebhookUrl, validateWebhook, sanitizeString, sanitizeObject,
  setupGracefulShutdown,
};
