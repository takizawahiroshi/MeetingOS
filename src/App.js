import React, { useState, useEffect, useRef, useMemo, createContext, useContext } from "react";

// ============================================================
// MeetingOS 統合ダッシュボード v8.0
// v8.0: 認証 + マルチテナント + セキュリティ + カスタムモーダル
// ============================================================

const API_BASE = process.env.REACT_APP_API_URL || "http://localhost:3001";

// ============================================================
// #1 認証コンテキスト
// ============================================================
const AuthContext = createContext(null);

function useAuth() {
  return useContext(AuthContext);
}

// 認証付きfetchヘルパー (#1 + #2)
function authFetch(url, options = {}) {
  const token = localStorage.getItem("meetingos_token");
  const headers = { ...options.headers };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body && typeof options.body === "string") headers["Content-Type"] = headers["Content-Type"] || "application/json";
  return fetch(url, { ...options, headers }).then(async res => {
    if (res.status === 401) {
      // トークン切れ → リフレッシュ試行
      const refreshToken = localStorage.getItem("meetingos_refresh");
      if (refreshToken) {
        try {
          const refreshRes = await fetch(`${API_BASE}/api/auth/refresh`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refreshToken }),
          });
          if (refreshRes.ok) {
            const data = await refreshRes.json();
            localStorage.setItem("meetingos_token", data.accessToken);
            localStorage.setItem("meetingos_refresh", data.refreshToken);
            headers.Authorization = `Bearer ${data.accessToken}`;
            return fetch(url, { ...options, headers });
          }
        } catch { /* silent */ }
      }
      // リフレッシュ失敗 → ログアウト
      localStorage.removeItem("meetingos_token");
      localStorage.removeItem("meetingos_refresh");
      localStorage.removeItem("meetingos_user");
      window.dispatchEvent(new Event("auth-logout"));
    }
    return res;
  });
}

// ============================================================
// #10 Error Boundary
// ============================================================
class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { hasError: false, error: null }; }
  static getDerivedStateFromError(error) { return { hasError: true, error }; }
  componentDidCatch(error, info) {
    console.error("[ErrorBoundary]", error, info);
    // #16 サーバーにエラー送信
    try {
      const token = localStorage.getItem("meetingos_token");
      fetch(`${API_BASE}/api/errors`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ error: error?.message, context: info?.componentStack?.slice(0, 500), url: window.location.href, userAgent: navigator.userAgent }),
      }).catch(() => { /* silent */ });
    } catch { /* silent */ }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: 40, textAlign: "center", fontFamily: "sans-serif" }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>😵</div>
          <h2 style={{ marginBottom: 8 }}>予期しないエラーが発生しました</h2>
          <p style={{ color: "#666", marginBottom: 16 }}>{this.state.error?.message || "不明なエラー"}</p>
          <button onClick={() => { this.setState({ hasError: false }); window.location.reload(); }}
            style={{ padding: "10px 24px", background: "#4f46e5", color: "#fff", border: "none", borderRadius: 8, cursor: "pointer", fontSize: 14 }}>
            再読み込み
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// ============================================================
// #9 カスタムモーダル（window.alert/confirm/prompt を置換）
// ============================================================
let _modalResolve = null;
let _setModalState = null;

function ModalProvider({ children }) {
  const [modal, setModal] = useState(null);
  _setModalState = setModal;

  const close = (result) => {
    setModal(null);
    if (_modalResolve) { _modalResolve(result); _modalResolve = null; }
  };

  return (
    <>
      {children}
      {modal && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}
          onClick={() => { if (modal.type !== "prompt") close(modal.type === "confirm" ? false : undefined); }}>
          <div style={{ background: "#fff", borderRadius: 12, padding: "24px 28px", maxWidth: 440, width: "100%", boxShadow: "0 20px 60px rgba(0,0,0,0.2)" }}
            onClick={e => e.stopPropagation()}>
            {modal.title && <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>{modal.title}</div>}
            <div style={{ fontSize: 13, color: "#444", marginBottom: 16, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{modal.message}</div>
            {modal.type === "prompt" && (
              <input autoFocus id="modal-input" type={modal.inputType || "text"} defaultValue={modal.defaultValue || ""}
                placeholder={modal.placeholder || ""} onKeyDown={e => { if (e.key === "Enter") close(e.target.value); }}
                style={{ width: "100%", padding: "8px 12px", border: "1px solid #d1d5db", borderRadius: 6, fontSize: 13, marginBottom: 12, boxSizing: "border-box" }} />
            )}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              {modal.type !== "alert" && (
                <button onClick={() => close(modal.type === "confirm" ? false : null)}
                  style={{ padding: "8px 16px", border: "1px solid #e5e7eb", borderRadius: 6, background: "#fff", cursor: "pointer", fontSize: 12, color: "#666" }}>
                  キャンセル
                </button>
              )}
              <button autoFocus={modal.type !== "prompt"}
                onClick={() => {
                  if (modal.type === "prompt") close(document.getElementById("modal-input")?.value || "");
                  else if (modal.type === "confirm") close(true);
                  else close(undefined);
                }}
                style={{ padding: "8px 16px", border: "none", borderRadius: 6, background: modal.danger ? "#ef4444" : "#4f46e5", color: "#fff", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
                {modal.confirmText || "OK"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// グローバルモーダル関数（window.alert/confirm/prompt の代替）
const modal = {
  alert: (message, title) => new Promise(resolve => { _modalResolve = resolve; _setModalState?.({ type: "alert", message, title }); }),
  confirm: (message, title, opts) => new Promise(resolve => { _modalResolve = resolve; _setModalState?.({ type: "confirm", message, title, ...opts }); }),
  prompt: (message, opts) => new Promise(resolve => { _modalResolve = resolve; _setModalState?.({ type: "prompt", message, ...opts }); }),
};

// ============================================================
// #1 ログイン / サインアップ画面
// ============================================================
function AuthPage({ onLogin }) {
  const [mode, setMode] = useState("login"); // login | signup
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [organization, setOrganization] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/signup";
      const body = mode === "login" ? { email, password } : { email, password, name, organization };
      const res = await fetch(`${API_BASE}${endpoint}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || "エラーが発生しました"); setLoading(false); return; }
      localStorage.setItem("meetingos_token", data.accessToken);
      localStorage.setItem("meetingos_refresh", data.refreshToken);
      localStorage.setItem("meetingos_user", JSON.stringify(data.user));
      onLogin(data.user);
      analytics.identify(data.user.id, { name: data.user.name, email: data.user.email, role: data.user.role, plan: data.user.plan });
      analytics.track(mode === "login" ? "user_login" : "user_signup", { method: "email" });
    } catch (err) {
      setError("サーバーに接続できません。APIサーバーが起動しているか確認してください。");
    }
    setLoading(false);
  };

  const C = { primary: "#4f46e5", bg: "#f9fafb" };

  return (
    <div style={{ minHeight: "100vh", background: C.bg, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'Noto Sans JP', sans-serif" }}>
      <div style={{ background: "#fff", borderRadius: 16, padding: "40px 36px", maxWidth: 400, width: "100%", boxShadow: "0 8px 32px rgba(0,0,0,0.08)" }}>
        {/* Logo */}
        <div style={{ textAlign: "center", marginBottom: 28 }}>
          <div style={{ width: 48, height: 48, borderRadius: 12, background: C.primary, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 22, fontWeight: 800, color: "#fff", marginBottom: 12 }}>M</div>
          <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>MeetingOS</h1>
          <p style={{ fontSize: 12, color: "#888", margin: "4px 0 0" }}>AI議事録自動生成ツール</p>
        </div>

        {/* Tab */}
        <div style={{ display: "flex", marginBottom: 20, borderRadius: 8, background: "#f3f4f6", padding: 3 }}>
          {["login", "signup"].map(m => (
            <button key={m} onClick={() => { setMode(m); setError(""); }}
              style={{ flex: 1, padding: "8px 0", border: "none", borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: "pointer",
                background: mode === m ? "#fff" : "transparent", color: mode === m ? C.primary : "#888",
                boxShadow: mode === m ? "0 1px 3px rgba(0,0,0,0.1)" : "none" }}>
              {m === "login" ? "ログイン" : "アカウント作成"}
            </button>
          ))}
        </div>

        {error && <div style={{ padding: "8px 12px", borderRadius: 6, background: "#fef2f2", color: "#dc2626", fontSize: 12, marginBottom: 12 }}>{error}</div>}

        <form onSubmit={submit}>
          {mode === "signup" && (
            <>
              <label style={{ fontSize: 12, fontWeight: 600, color: "#555", display: "block", marginBottom: 4 }}>名前</label>
              <input value={name} onChange={e => setName(e.target.value)} required placeholder="山田 太郎"
                style={{ width: "100%", padding: "10px 12px", border: "1px solid #d1d5db", borderRadius: 8, fontSize: 13, marginBottom: 12, boxSizing: "border-box" }} />
              <label style={{ fontSize: 12, fontWeight: 600, color: "#555", display: "block", marginBottom: 4 }}>組織名（任意）</label>
              <input value={organization} onChange={e => setOrganization(e.target.value)} placeholder="株式会社〇〇"
                style={{ width: "100%", padding: "10px 12px", border: "1px solid #d1d5db", borderRadius: 8, fontSize: 13, marginBottom: 12, boxSizing: "border-box" }} />
            </>
          )}
          <label style={{ fontSize: 12, fontWeight: 600, color: "#555", display: "block", marginBottom: 4 }}>メールアドレス</label>
          <input type="email" value={email} onChange={e => setEmail(e.target.value)} required placeholder="you@example.com" autoComplete="email"
            style={{ width: "100%", padding: "10px 12px", border: "1px solid #d1d5db", borderRadius: 8, fontSize: 13, marginBottom: 12, boxSizing: "border-box" }} />
          <label style={{ fontSize: 12, fontWeight: 600, color: "#555", display: "block", marginBottom: 4 }}>パスワード</label>
          <input type="password" value={password} onChange={e => setPassword(e.target.value)} required placeholder={mode === "signup" ? "8文字以上" : "パスワード"} autoComplete={mode === "login" ? "current-password" : "new-password"}
            style={{ width: "100%", padding: "10px 12px", border: "1px solid #d1d5db", borderRadius: 8, fontSize: 13, marginBottom: 16, boxSizing: "border-box" }} />
          <button type="submit" disabled={loading}
            style={{ width: "100%", padding: "12px", background: C.primary, color: "#fff", border: "none", borderRadius: 8, fontSize: 14, fontWeight: 700, cursor: loading ? "not-allowed" : "pointer", opacity: loading ? 0.6 : 1 }}>
            {loading ? "処理中..." : mode === "login" ? "ログイン" : "アカウント作成"}
          </button>
        </form>
      </div>
    </div>
  );
}

// ============================================================
// #1 認証ラッパー (App Root)
// ============================================================
export default function App() {
  const [user, setUser] = useState(() => {
    try { const s = localStorage.getItem("meetingos_user"); return s ? JSON.parse(s) : null; } catch { return null; }
  });

  // ログアウトイベント
  useEffect(() => {
    const handler = () => setUser(null);
    window.addEventListener("auth-logout", handler);
    return () => window.removeEventListener("auth-logout", handler);
  }, []);

  const logout = () => {
    localStorage.removeItem("meetingos_token");
    localStorage.removeItem("meetingos_refresh");
    localStorage.removeItem("meetingos_user");
    setUser(null);
  };

  return (
    <ErrorBoundary>
      <ModalProvider>
        <AuthContext.Provider value={{ user, logout, authFetch }}>
          {user ? <MeetingOSDashboard /> : <AuthPage onLogin={setUser} />}
        </AuthContext.Provider>
      </ModalProvider>
    </ErrorBoundary>
  );
}

// #12 ダークモード: テーマ定義
const THEMES = {
  light: {
    primary: "#f57c00", primaryDk: "#e65100",
    bgMain: "#f5f5f5", bgSidebar1: "#ffffff", bgSidebar2: "#ffffff",
    card: "#ffffff", cardBd: "#e0e0e0",
    inputBg: "#ffffff", inputBd: "#d0d0d0",
    text: "#1a1a1a", textSub: "#666666", textDim: "#999999",
    success: "#2e7d32", warn: "#f57c00", error: "#d32f2f", info: "#1565c0", purple: "#5e35b1",
    cyan: "#00838f", orange: "#f57c00", warning: "#f57c00",
    tableBg: "#fafafa", tableHover: "#f0f0f0", tableBd: "#e8e8e8", headerBg: "#fafafa",
  },
  dark: {
    primary: "#ff9800", primaryDk: "#ffb74d",
    bgMain: "#111827", bgSidebar1: "#1f2937", bgSidebar2: "#1f2937",
    card: "#1f2937", cardBd: "#374151",
    inputBg: "#374151", inputBd: "#4b5563",
    text: "#f3f4f6", textSub: "#d1d5db", textDim: "#9ca3af",
    success: "#34d399", warn: "#fbbf24", error: "#f87171", info: "#60a5fa", purple: "#a78bfa",
    cyan: "#22d3ee", orange: "#fb923c", warning: "#fbbf24",
    tableBg: "#1f2937", tableHover: "#374151", tableBd: "#374151", headerBg: "#1f2937",
  },
};

// テーマコンテキスト
const ThemeContext = createContext("light");
// eslint-disable-next-line no-unused-vars
function useTheme() { return useContext(ThemeContext); }

// 現在のテーマカラーを取得するグローバル変数（子コンポーネント用）
let C = THEMES.light;

const today = () => new Date().toISOString().split("T")[0];
const nextWeek = () => { const d = new Date(); d.setDate(d.getDate() + 7); return d.toISOString().split("T")[0]; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const diffDays = (a, b) => (!a || !b) ? 0 : Math.ceil((new Date(b) - new Date(a)) / 86400000);

// #22 デバウンス hook
function useDebounce(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => { const t = setTimeout(() => setDebounced(value), delay); return () => clearTimeout(t); }, [value, delay]);
  return debounced;
}

// #11 スケルトンローダー
function Skeleton({ width, height, style }) {
  return <div style={{ width: width || "100%", height: height || 16, borderRadius: 4, background: `linear-gradient(90deg, ${C.cardBd}40, ${C.cardBd}80, ${C.cardBd}40)`, backgroundSize: "200% 100%", animation: "progress 1.5s ease-in-out infinite", ...style }} />;
}
// eslint-disable-next-line no-unused-vars
function SkeletonCard() {
  return (
    <div style={{ padding: 16, background: C.card, borderRadius: 8, border: `1px solid ${C.cardBd}` }}>
      <Skeleton height={14} width="60%" style={{ marginBottom: 8 }} />
      <Skeleton height={10} width="80%" style={{ marginBottom: 6 }} />
      <Skeleton height={10} width="40%" />
    </div>
  );
}
function SkeletonTable({ rows = 5 }) {
  return Array.from({ length: rows }, (_, i) => (
    <div key={i} style={{ display: "flex", gap: 12, padding: "8px 12px", borderBottom: `1px solid ${C.cardBd}` }}>
      <Skeleton height={12} width="20%" /><Skeleton height={12} width="30%" /><Skeleton height={12} width="15%" /><Skeleton height={12} width="10%" />
    </div>
  ));
}

// #15 アナリティクスイベント送信（PostHog 自動接続）
// <script src="https://cdn.posthog.com/js/posthog.js"> を index.html に追加するか、
// window.posthog が存在しない場合はサーバーFallback
const analytics = {
  track: (event, props) => {
    if (window.posthog?.capture) { window.posthog.capture(event, props); return; }
    if (window.__MEETINGOS_ANALYTICS) { window.__MEETINGOS_ANALYTICS.track(event, props); return; }
    // サーバーFallback
    const token = localStorage.getItem("meetingos_token");
    if (token) {
      fetch(`${API_BASE}/api/analytics`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ event, props }),
      }).catch(() => { /* silent */ });
    }
  },
  page: (name) => { analytics.track("page_view", { page: name }); },
  identify: (userId, traits) => {
    if (window.posthog?.identify) window.posthog.identify(userId, traits);
  },
};

// #16 エラートラッキング（Sentry 自動接続）
// <script src="https://browser.sentry-cdn.com/7.x/bundle.tracing.min.js"> を index.html に追加するか、
// window.Sentry が存在しない場合はサーバーFallback
// eslint-disable-next-line no-unused-vars
const errorTracker = {
  capture: (error, context) => {
    if (window.Sentry?.captureException) { window.Sentry.captureException(error, { extra: context }); return; }
    if (window.__MEETINGOS_SENTRY) { window.__MEETINGOS_SENTRY.captureException(error, { extra: context }); return; }
    console.error("[ErrorTracker]", error, context);
    const token = localStorage.getItem("meetingos_token");
    if (token) {
      fetch(`${API_BASE}/api/errors`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ error: error?.message, context, url: window.location.href, userAgent: navigator.userAgent }),
      }).catch(() => { /* silent */ });
    }
  },
};

// ============================================================
// ファイルカテゴリ定義
// ============================================================
const FILE_CATEGORIES = {
  video: {
    label: "映像", icon: "🎬", color: C.purple,
    extensions: [".mp4", ".mov", ".avi", ".wmv", ".webm", ".mkv"],
    desc: "ミーティングやセミナー、アンケート、1ON1などでの映像を想定",
    accept: "video/*,.mp4,.mov,.avi,.wmv,.webm,.mkv",
  },
  audio: {
    label: "音声", icon: "🎤", color: C.cyan,
    extensions: [".mp3", ".m4a", ".aac", ".wav", ".flac", ".wma", ".aiff"],
    desc: "映像がなく、音声だけのミーティング、討論会、検討会報告会を想定",
    accept: "audio/*,.mp3,.m4a,.aac,.wav,.flac,.wma,.aiff",
  },
  text: {
    label: "テキスト", icon: "📄", color: C.success,
    extensions: [".txt", ".md", ".doc", ".docx", ".pdf", ".srt", ".vtt"],
    desc: "拡張子間の変換、発言録から議事録、テキストから議事録などを想定",
    accept: ".txt,.md,.doc,.docx,.pdf,.srt,.vtt",
  },
  reference: {
    label: "参考資料", icon: "📎", color: C.orange,
    extensions: [".pptx", ".xlsx", ".csv", ".zip", ".png", ".jpg", ".jpeg"],
    desc: "映像、音声、テキストの補足資料として文字起こしの参考情報源として想定",
    accept: ".pptx,.xlsx,.csv,.zip,.png,.jpg,.jpeg,image/*",
  },
};

const ALL_ACCEPT = Object.values(FILE_CATEGORIES).map(c => c.accept).join(",");

function getFileCategory(fileName) {
  const ext = "." + fileName.split(".").pop().toLowerCase();
  for (const [key, cat] of Object.entries(FILE_CATEGORIES)) {
    if (cat.extensions.includes(ext)) return { key, ...cat };
  }
  return null;
}

function formatFileSize(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KB";
  if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + " MB";
  return (bytes / 1073741824).toFixed(2) + " GB";
}

// ============================================================
// カタカナ ↔ ひらがな 相互変換
// ============================================================
function kataToHira(str) { return str.replace(/[\u30A1-\u30F6]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60)); }
function normalize(str) { return kataToHira(str).replace(/\s+/g, "").toLowerCase(); }

// ============================================================
// VTT / SRT パーサー
// ============================================================
function parseVTT(text) {
  return text.replace(/WEBVTT[\s\S]*?\n\n/, "")
    .replace(/\d{2}:\d{2}:\d{2}\.\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}\.\d{3}/g, "")
    .replace(/<[^>]+>/g, "")
    .split("\n").map(l => l.trim()).filter(l => l && !/^\d+$/.test(l)).join("\n");
}
function parseSRT(text) {
  return text.replace(/\d+\n\d{2}:\d{2}:\d{2},\d{3}\s*-->\s*\d{2}:\d{2}:\d{2},\d{3}\n/g, "")
    .split("\n").map(l => l.trim()).filter(l => l && !/^\d+$/.test(l)).join("\n");
}

// ============================================================
// 担当者マッチング（spec 3.3 完全準拠）
// ============================================================
function cleanName(name) {
  if (!name) return "";
  return name.replace(/さん|様|氏|先生|部長|課長|リーダー|マネージャー|主任/g, "")
    .replace(/（[^）]*）|\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
}

function matchAssignee(rawName, members) {
  const clean = cleanName(rawName);
  if (!clean || clean.length < 2) return null;
  const excludes = ["チーム", "部門", "グループ", "全員", "各自", "各担当", "未定"];
  if (excludes.some(e => clean.includes(e))) return null;
  for (const m of members) { if (cleanName(m.name) === clean) return m; }
  for (const m of members) {
    const mClean = cleanName(m.name);
    const surname = mClean.split(" ")[0];
    if (surname.length >= 2 && clean.length >= 2 && surname === clean) return m;
    if (mClean.length >= 3 && (mClean.startsWith(clean) || clean.startsWith(mClean))) return m;
  }
  const cleanNorm = normalize(clean);
  for (const m of members) {
    const nameNorm = normalize(cleanName(m.name));
    const kanaNorm = m.nameKana ? normalize(m.nameKana) : "";
    if (cleanNorm === nameNorm || cleanNorm === kanaNorm) return m;
    if (nameNorm.length >= 2 && cleanNorm.length >= 2 && (nameNorm.startsWith(cleanNorm) || cleanNorm.startsWith(nameNorm))) return m;
  }
  return null;
}

// ============================================================
// SAMPLE DATA & TEMPLATES
// → 分割時は src/config/defaults.js に移動 (DEBT-7: meetingos-config.js 参照)
// ============================================================
const SAMPLE_MEMBERS = [
  { id: "member_001", name: "田中 太郎", nameKana: "タナカ タロウ", department: "開発部", role: "PM", isExternal: false, email: "" },
  { id: "member_002", name: "佐藤 花子", nameKana: "サトウ ハナコ", department: "開発部", role: "デザイナー", isExternal: false, email: "" },
  { id: "member_003", name: "鈴木 一郎", nameKana: "スズキ イチロウ", department: "開発部", role: "エンジニア", isExternal: false, email: "" },
  { id: "member_004", name: "山田 健太", nameKana: "ヤマダ ケンタ", department: "開発部", role: "QA", isExternal: false, email: "" },
];

const SAMPLE_TEXT = `【先週のタスク進捗確認】
- 田中：API設計の80%が完了。認証部分の詳細を詰める必要あり。
- 佐藤：ワイヤーフレームは完成。カラーパレットの最終調整中。
- 鈴木：開発環境の構築完了。CI/CDパイプラインも稼働中。

【新機能の設計レビュー】
- ユーザー認証フローについて議論。OAuth2.0を採用することで合意。
- 田中より、セキュリティ要件についての説明あり。
- 佐藤からUIの観点でフィードバック：ログイン画面のUXを改善提案。

【リリーススケジュールの調整】
- 当初予定の2月10日から2月15日に変更。
- 理由：QAテスト期間を十分に確保するため。
- 山田：テスト項目が想定より多く、追加で3日必要との報告。

【次回会議について】
- 日時：1月22日（水）14:00-15:30
- 議題：UIモックアップの最終決定、テスト計画の承認`;

const AGENDA_TEMPLATES = {
  weekly: { name: "週次定例", items: [
    { topic: "前回会議の振り返り", duration: "10", presenter: "PM" },
    { topic: "各チーム報告", duration: "20", presenter: "各担当" },
    { topic: "来週予定", duration: "10", presenter: "PM" },
    { topic: "質疑応答", duration: "10", presenter: "全員" },
  ]},
  kickoff: { name: "キックオフ", items: [
    { topic: "プロジェクト概要", duration: "15", presenter: "PM" },
    { topic: "目標・KPI", duration: "10", presenter: "PM" },
    { topic: "役割分担", duration: "15", presenter: "PM" },
    { topic: "スケジュール", duration: "10", presenter: "PM" },
    { topic: "質疑", duration: "10", presenter: "全員" },
  ]},
  retro: { name: "振り返り会", items: [
    { topic: "KGI/KPI達成状況", duration: "10", presenter: "PM" },
    { topic: "良かった点", duration: "15", presenter: "全員" },
    { topic: "改善点", duration: "15", presenter: "全員" },
    { topic: "ネクストアクション", duration: "10", presenter: "PM" },
  ]},
  sprint: { name: "スプリントレビュー", items: [
    { topic: "スプリント目標の達成状況", duration: "10", presenter: "SM" },
    { topic: "デモ", duration: "20", presenter: "開発チーム" },
    { topic: "フィードバック", duration: "15", presenter: "全員" },
    { topic: "次スプリント計画", duration: "15", presenter: "PO" },
  ]},
  oneonone: { name: "1on1", items: [
    { topic: "最近の調子・困りごと", duration: "10", presenter: "メンバー" },
    { topic: "業務進捗", duration: "10", presenter: "メンバー" },
    { topic: "キャリア・成長", duration: "10", presenter: "マネージャー" },
    { topic: "フリートーク", duration: "10", presenter: "双方" },
  ]},
};

// Styles (spec 8.2)
const cardStyle = { padding: 20, background: C.card, borderRadius: 8, border: `1px solid ${C.cardBd}`, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" };
const inputStyle = { padding: "8px 12px", background: C.inputBg, border: `1px solid ${C.inputBd}`, borderRadius: 6, color: C.text, fontSize: 13, outline: "none", width: "100%", boxSizing: "border-box" };
const inputSm = { ...inputStyle, padding: "5px 8px", fontSize: 12 };
const btnPrimary = { background: C.primary, border: "none", borderRadius: 6, color: "#fff", fontWeight: 600, padding: "8px 20px", cursor: "pointer", boxShadow: "none", fontSize: 13 };
const btnGhost = { background: "transparent", border: `1px solid ${C.cardBd}`, borderRadius: 6, color: C.textSub, padding: "6px 14px", cursor: "pointer", fontSize: 12 };

// ============================================================
// MAIN APP
// ============================================================
function MeetingOSDashboard() {
  const { user, logout } = useAuth();
  const [page, setPage] = useState("input");
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // #12 ダークモード
  const [theme, setTheme] = useState(() => localStorage.getItem("meetingos_theme") || (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  C = THEMES[theme] || THEMES.light;
  useEffect(() => { localStorage.setItem("meetingos_theme", theme); document.body.style.background = C.bgMain; document.body.style.color = C.text; }, [theme]);
  const toggleTheme = () => setTheme(t => t === "light" ? "dark" : "light");

  // #21 キーボードショートカット
  useEffect(() => {
    const handler = (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.isContentEditable) return;
      if (e.ctrlKey || e.metaKey) {
        switch (e.key) {
          case "1": e.preventDefault(); setPage("input"); break;
          case "2": e.preventDefault(); setPage("todo"); break;
          case "3": e.preventDefault(); setPage("schedule"); break;
          case "4": e.preventDefault(); setPage("agenda"); break;
          case "5": e.preventDefault(); setPage("archive"); break;
          case "/": e.preventDefault(); setPage("archive"); break; // 検索ページへ
          default: break;
        }
      }
      if (e.key === "Escape") setSidebarOpen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  const [members, setMembers] = useState(() => {
    try {
      const s = localStorage.getItem("team_members");
      if (!s) return [];
      const parsed = JSON.parse(s);
      // サンプルデータの自動除去（member_001～004 はデモ用）
      const cleaned = parsed.filter(m => !["member_001", "member_002", "member_003", "member_004"].includes(m.id));
      if (cleaned.length !== parsed.length) {
        localStorage.setItem("team_members", JSON.stringify(cleaned));
        console.log(`[MeetingOS] サンプルメンバー ${parsed.length - cleaned.length}名を除去しました`);
      }
      return cleaned;
    } catch { return []; }
  });
  const [parsed, setParsed] = useState(null);
  const [tasks, setTasks] = useState(() => {
    try { const s = localStorage.getItem("meetingos_tasks"); return s ? JSON.parse(s) : []; } catch { return []; }
  });
  const [history, setHistory] = useState(() => {
    try { const s = localStorage.getItem("minutes_history"); return s ? JSON.parse(s) : []; } catch { return []; }
  });
  const [agendaItems, setAgendaItems] = useState([]);
  const [syncLog, setSyncLog] = useState([]);

  // === 永続化 ===
  useEffect(() => { localStorage.setItem("team_members", JSON.stringify(members)); }, [members]);
  useEffect(() => { localStorage.setItem("minutes_history", JSON.stringify(history.slice(0, 20))); }, [history]);
  useEffect(() => { localStorage.setItem("meetingos_tasks", JSON.stringify(tasks)); }, [tasks]);

  // === A-4-4: PWA Service Worker 登録 ===
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/service-worker.js").catch(() => { /* silent */ });
    }
  }, []);

  // #15 ページビュー追跡
  useEffect(() => { analytics.page(page); }, [page]);

  // #13 オンボーディング（初回ユーザーガイド）
  const [showOnboarding, setShowOnboarding] = useState(() => !localStorage.getItem("meetingos_onboarded"));
  const [onboardStep, setOnboardStep] = useState(0);
  const finishOnboarding = () => { setShowOnboarding(false); localStorage.setItem("meetingos_onboarded", "1"); };

  const addSyncLog = (type, message) => {
    setSyncLog(prev => [{ type, message, ts: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }, ...prev].slice(0, 5));
  };

  // === SYNC 1: 議事録 → 参加者 → メンバー自動追加 ===
  useEffect(() => {
    if (!parsed?.basicInfo?.participants) return;
    const newMembers = [];
    parsed.basicInfo.participants.forEach(name => {
      if (!name || name.length < 2) return;
      const cn = cleanName(name);
      if (!matchAssignee(cn, members)) {
        newMembers.push({ id: `member_${uid()}`, name: cn, nameKana: "", department: "", role: "", isExternal: false, autoAdded: true });
      }
    });
    if (newMembers.length > 0) {
      setMembers(prev => [...prev, ...newMembers]);
      addSyncLog("members", `${newMembers.map(m => m.name).join("、")} をメンバーに追加`);
    }
  }, [parsed]); // eslint-disable-line react-hooks/exhaustive-deps

  // === SYNC 2: 議事録 → ToDo → タスクリスト (B-4-5: 会議間追跡) ===
  useEffect(() => {
    if (!parsed?.todos) return;
    const meetingTitle = parsed.basicInfo?.title || "無題の会議";
    const meetingDate = parsed.basicInfo?.date || new Date().toISOString().split("T")[0];
    const enriched = parsed.todos.map(t => {
      const matched = matchAssignee(t.assignee, members);
      return { ...t, assigneeId: matched?.id || null, status: t.status || "pending", name: t.task, meetingTitle, meetingDate, createdAt: new Date().toISOString() };
    });
    setTasks(enriched);
    if (enriched.length > 0) addSyncLog("tasks", `${enriched.length}件のToDoを同期`);
  }, [parsed]); // eslint-disable-line react-hooks/exhaustive-deps

  // === SYNC 3: 議事録 → 次回アジェンダ ===
  useEffect(() => {
    if (!parsed) return;
    const items = [];
    if (parsed.agendaItems) {
      parsed.agendaItems.filter(a => a.status === "pending").forEach(a => {
        items.push({ id: uid(), topic: `[継続] ${a.topic}`, duration: "10", presenter: "", details: [], included: true });
      });
    }
    const pendingTodos = (parsed.todos || []).filter(t => !t.status || t.status === "pending");
    if (pendingTodos.length > 0) {
      items.push({ id: uid(), topic: "未完了タスク進捗報告", duration: "15", presenter: "各担当", details: pendingTodos.map(t => ({ id: uid(), text: `${t.assignee}: ${t.task}`, checked: false })), included: true });
    }
    setAgendaItems(prev => prev.length > 0 ? prev : items);
    if (items.length > 0) addSyncLog("agenda", `${items.length}件のアジェンダ項目を生成`);
  }, [parsed]);

  // === SYNC 4: メンバー名変更 → タスク担当者を追随 ===
  const prevMembersRef = useRef(members);
  useEffect(() => {
    const prev = prevMembersRef.current;
    if (prev === members || tasks.length === 0) { prevMembersRef.current = members; return; }
    let changed = false;
    const updatedTasks = tasks.map(t => {
      if (!t.assigneeId) {
        const matched = matchAssignee(t.assignee, members);
        if (matched) { changed = true; return { ...t, assigneeId: matched.id }; }
      } else {
        const member = members.find(m => m.id === t.assigneeId);
        if (member) {
          const newName = cleanName(member.name).split(" ")[0];
          if (newName !== t.assignee) { changed = true; return { ...t, assignee: newName }; }
        }
      }
      return t;
    });
    if (changed) { setTasks(updatedTasks); addSyncLog("sync", "メンバー変更をToDoに反映"); }
    prevMembersRef.current = members;
  }, [members]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <ThemeContext.Provider value={theme}>
    <div style={{ display: "flex", height: "100vh", background: C.bgMain, color: C.text, fontFamily: "'Noto Sans JP','Helvetica Neue',Arial,sans-serif", overflow: "hidden", fontSize: 13 }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@300;400;500;600;700&display=swap');
        @keyframes fadeIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}
        @keyframes pulse{0%,100%{opacity:1}50%{opacity:.5}}
        @keyframes progress{from{background-position:200% 0}to{background-position:-200% 0}}
        @keyframes slideIn{from{opacity:0;transform:translateX(12px)}to{opacity:1;transform:translateX(0)}}
        .fi{animation:fadeIn .3s ease-out both}
        *::-webkit-scrollbar{width:5px} *::-webkit-scrollbar-track{background:#f0f0f0} *::-webkit-scrollbar-thumb{background:#ccc;border-radius:3px}
        input::placeholder,textarea::placeholder{color:#aaa}
        select{color:${C.text};background:#fff;border:1px solid ${C.cardBd};border-radius:4px;padding:4px 8px;font-size:12px}
        select option{background:#fff;color:${C.text}}
        .hovRow:hover{background:${C.tableHover}!important}
        .progBar{background:linear-gradient(90deg,${C.primary}00,${C.primary},${C.primary}00);background-size:200% 100%;animation:progress 1.5s ease-in-out infinite}
        .syncToast{animation:slideIn .3s ease-out both}
        button:hover{filter:brightness(0.95)}
        @media(max-width:768px){
          .desktop-sidebar{display:none!important}
          .mobile-header{display:flex!important}
          .main-content{padding-top:60px!important;padding-left:12px!important;padding-right:12px!important}
          .kpi-grid-5{grid-template-columns:repeat(2,1fr)!important}
          .kpi-grid-4{grid-template-columns:repeat(2,1fr)!important}
          .cat-grid-4{grid-template-columns:repeat(2,1fr)!important}
          button,select,input[type="date"]{min-height:44px;min-width:44px}
          textarea{min-height:120px!important}
          .hovRow{-webkit-tap-highlight-color:transparent}
        }
        @media(min-width:769px){
          .mobile-header{display:none!important}
          .mobile-overlay{display:none!important}
        }
        /* #20 印刷用CSS */
        @media print{
          .desktop-sidebar,.mobile-header,.mobile-overlay{display:none!important}
          .main-content{padding:0!important;margin:0!important}
          button,select,.kpi-grid-5,.kpi-grid-4{break-inside:avoid}
          body{background:#fff!important;color:#000!important;font-size:11pt}
          *{box-shadow:none!important;border-color:#ccc!important}
          a{color:#000!important;text-decoration:underline}
          .no-print{display:none!important}
        }
        /* #14 アクセシビリティ: フォーカス表示 */
        *:focus-visible{outline:2px solid ${C.primary};outline-offset:2px;border-radius:4px}
        .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);border:0}
        /* #12 ダークモード: スムーズ切り替え */
        body,*{transition:background-color 0.2s ease,color 0.15s ease,border-color 0.2s ease}
      `}</style>

      {/* === MOBILE HEADER === */}
      <div className="mobile-header" style={{ display: "none", position: "fixed", top: 0, left: 0, right: 0, height: 48, background: C.card, borderBottom: `1px solid ${C.cardBd}`, alignItems: "center", padding: "0 12px", zIndex: 200, gap: 10 }}>
        <button onClick={() => setSidebarOpen(true)} style={{ background: "none", border: "none", fontSize: 20, cursor: "pointer", padding: 4 }}>☰</button>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <div style={{ width: 24, height: 24, borderRadius: 4, background: C.primary, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, color: "#fff" }}>M</div>
          <span style={{ fontWeight: 700, fontSize: 14 }}>MeetingOS</span>
        </div>
      </div>

      {/* === MOBILE OVERLAY === */}
      {sidebarOpen && (
        <div className="mobile-overlay" style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", zIndex: 299 }} onClick={() => setSidebarOpen(false)} />
      )}

      {/* === SIDEBAR === */}
      <nav className="desktop-sidebar" role="navigation" aria-label="メインナビゲーション" style={{ width: 220, minWidth: 220, background: C.card, padding: "20px 12px", display: "flex", flexDirection: "column", borderRight: `1px solid ${C.cardBd}`, boxShadow: "1px 0 4px rgba(0,0,0,0.04)", ...(sidebarOpen ? { position: "fixed", left: 0, top: 0, bottom: 0, zIndex: 300, display: "flex" } : {}) }}>
        <div style={{ marginBottom: 28 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <div style={{ width: 28, height: 28, borderRadius: 6, background: C.primary, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, fontWeight: 700, color: "#fff" }}>M</div>
            <span style={{ fontSize: 15, fontWeight: 700, color: C.text }}>MeetingOS</span>
          </div>
          <div style={{ fontSize: 10, color: C.textDim, paddingLeft: 36 }}>AI議事録ダッシュボード</div>
        </div>

        <NavLabel>PHASE 1: 議事録入力</NavLabel>
        <NavItem icon="📝" label="議事録入力・解析" active={page === "input"} onClick={() => { setPage("input"); setSidebarOpen(false); }} />
        <NavItem icon="📚" label="議事録アーカイブ" active={page === "archive"} onClick={() => { setPage("archive"); setSidebarOpen(false); }} badge={null} />

        <NavLabel>PHASE 2: 自動化</NavLabel>
        <NavItem icon="☑️" label="To Doリスト" active={page === "todo"} onClick={() => { setPage("todo"); setSidebarOpen(false); }} badge={tasks.filter(t => t.status === "pending").length || null} />
        <NavItem icon="📊" label="実行スケジュール" active={page === "schedule"} onClick={() => { setPage("schedule"); setSidebarOpen(false); }} />
        <NavItem icon="📋" label="次回アジェンダ" active={page === "agenda"} onClick={() => { setPage("agenda"); setSidebarOpen(false); }} />

        <NavLabel>設定</NavLabel>
        <NavItem icon="👥" label="メンバー管理" active={page === "members"} onClick={() => { setPage("members"); setSidebarOpen(false); }} badge={members.filter(m => m.autoAdded).length || null} />
        <NavLabel>システム</NavLabel>
        <NavItem icon="⚙️" label="設定" active={page === "settings"} onClick={() => { setPage("settings"); setSidebarOpen(false); }} />
        {user?.role === "admin" && <NavItem icon="📊" label="管理者" active={page === "admin"} onClick={() => { setPage("admin"); setSidebarOpen(false); }} />}

        {/* User info + Logout */}
        <div style={{ marginTop: "auto", padding: "16px 0", borderTop: `1px solid ${C.cardBd}` }}>
          <div style={{ padding: "8px 12px", fontSize: 11 }}>
            <div style={{ fontWeight: 600, color: C.text, marginBottom: 2 }}>{user?.name || "ユーザー"}</div>
            <div style={{ color: C.textDim, fontSize: 10 }}>{user?.email || ""}</div>
            <div style={{ marginTop: 2 }}>
              <span style={{ fontSize: 9, padding: "1px 6px", borderRadius: 3, background: user?.role === "admin" ? `${C.primary}15` : `${C.success}15`, color: user?.role === "admin" ? C.primary : C.success }}>
                {user?.role === "admin" ? "管理者" : user?.role === "viewer" ? "閲覧者" : "メンバー"}
              </span>
            </div>
          </div>
          <button onClick={toggleTheme} style={{ width: "100%", padding: "8px 12px", border: "none", background: "transparent", color: C.textDim, cursor: "pointer", fontSize: 11, textAlign: "left" }}>
            {theme === "light" ? "🌙 ダークモード" : "☀️ ライトモード"}
          </button>
          <button onClick={logout} style={{ width: "100%", padding: "8px 12px", border: "none", background: "transparent", color: C.textDim, cursor: "pointer", fontSize: 11, textAlign: "left" }}>
            🚪 ログアウト
          </button>
        </div>

        <div style={{ flex: 1 }} />

        {/* 同期ログ */}
        {syncLog.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 9, color: C.textDim, letterSpacing: "1px", textTransform: "uppercase", marginBottom: 6, paddingLeft: 8 }}>最近の同期</div>
            {syncLog.slice(0, 5).map((log, i) => (
              <div key={log.ts} className="syncToast" style={{ fontSize: 10, color: C.success, padding: "3px 8px", marginBottom: 2, opacity: 1 - i * 0.15 }}>
                {log.type === "members" ? "👥" : log.type === "tasks" ? "☑️" : log.type === "agenda" ? "📋" : "🔄"} {log.message}
              </div>
            ))}
          </div>
        )}

        <div style={{ padding: "10px 8px", borderTop: `1px solid ${C.cardBd}`, fontSize: 10, color: C.textDim, lineHeight: 1.6 }}>
          <div style={{ fontWeight: 600, marginBottom: 4, color: C.textSub }}>AI Transcript Enhancer</div>
          <div>フィラー除去・文法修正・整形</div>
          <div style={{ marginTop: 6, opacity: 0.5 }}>MeetingOS v5.5</div>
        </div>
      </nav>

      <main className="main-content" role="main" aria-label="コンテンツ" style={{ flex: 1, overflow: "auto", padding: "24px 28px", background: C.bgMain }}>
        {page === "input" && <InputPage parsed={parsed} setParsed={setParsed} history={history} setHistory={setHistory} members={members} />}
        {page === "archive" && <ArchivePage setParsed={setParsed} setPage={setPage} />}
        {page === "todo" && <TodoPage tasks={tasks} setTasks={setTasks} members={members} />}
        {page === "schedule" && <SchedulePage tasks={tasks} />}
        {page === "agenda" && <AgendaPage items={agendaItems} setItems={setAgendaItems} parsed={parsed} tasks={tasks} members={members} />}
        {page === "members" && <MembersPage members={members} setMembers={setMembers} />}
        {page === "settings" && <SettingsPage members={members} tasks={tasks} history={history} />}
        {page === "admin" && <AdminPage />}
      </main>
    </div>
      {/* #13 オンボーディングガイド */}
      {showOnboarding && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 9000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: C.card, borderRadius: 16, padding: "32px 36px", maxWidth: 520, width: "100%", boxShadow: "0 24px 80px rgba(0,0,0,0.2)" }}>
            {[
              { icon: "👋", title: "MeetingOS へようこそ！", desc: "AI が会議の音声・テキストから自動で議事録・ToDo・アジェンダを生成します。3ステップで始められます。" },
              { icon: "📝", title: "1. 音声 or テキストを入力", desc: "「議事録入力・解析」ページで音声ファイルをアップロードするか、テキストを貼り付けてください。サンプルデータで試すこともできます。" },
              { icon: "🤖", title: "2. AI が自動解析", desc: "Whisper → Claude → GPT の3段階パイプラインで、文字起こし・話者推定・議事録生成を自動実行します。" },
              { icon: "✅", title: "3. ToDo & アジェンダを活用", desc: "解析結果からToDoが自動抽出されます。次回のアジェンダも自動生成。チームの生産性が大幅に向上します。" },
            ][onboardStep] && (() => {
              const step = [
                { icon: "👋", title: "MeetingOS へようこそ！", desc: "AI が会議の音声・テキストから自動で議事録・ToDo・アジェンダを生成します。3ステップで始められます。" },
                { icon: "📝", title: "1. 音声 or テキストを入力", desc: "「議事録入力・解析」ページで音声ファイルをアップロードするか、テキストを貼り付けてください。サンプルデータで試すこともできます。" },
                { icon: "🤖", title: "2. AI が自動解析", desc: "Whisper → Claude → GPT の3段階パイプラインで、文字起こし・話者推定・議事録生成を自動実行します。" },
                { icon: "✅", title: "3. ToDo & アジェンダを活用", desc: "解析結果からToDoが自動抽出されます。次回のアジェンダも自動生成。チームの生産性が大幅に向上します。" },
              ][onboardStep];
              return (
                <>
                  <div style={{ textAlign: "center", marginBottom: 20 }}>
                    <div style={{ fontSize: 48, marginBottom: 12 }}>{step.icon}</div>
                    <h2 style={{ fontSize: 18, fontWeight: 700, margin: "0 0 8px", color: C.text }}>{step.title}</h2>
                    <p style={{ fontSize: 14, color: C.textSub, lineHeight: 1.7, margin: 0 }}>{step.desc}</p>
                  </div>
                  {/* Progress dots */}
                  <div style={{ display: "flex", justifyContent: "center", gap: 6, marginBottom: 20 }}>
                    {[0,1,2,3].map(i => <div key={i} style={{ width: 8, height: 8, borderRadius: 4, background: i === onboardStep ? C.primary : C.cardBd, transition: "all .2s" }} />)}
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <button onClick={finishOnboarding} style={{ border: "none", background: "transparent", color: C.textDim, cursor: "pointer", fontSize: 12 }}>スキップ</button>
                    <button onClick={() => { if (onboardStep < 3) setOnboardStep(s => s + 1); else finishOnboarding(); }}
                      style={{ padding: "10px 28px", background: C.primary, color: "#fff", border: "none", borderRadius: 8, cursor: "pointer", fontSize: 13, fontWeight: 600 }}>
                      {onboardStep < 3 ? "次へ →" : "始める 🚀"}
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}
    </ThemeContext.Provider>
  );
}

function NavLabel({ children }) { return <div style={{ fontSize: 10, color: C.textDim, letterSpacing: "1px", textTransform: "uppercase", marginTop: 18, marginBottom: 6, paddingLeft: 8, fontWeight: 500 }}>{children}</div>; }
function NavItem({ icon, label, active, onClick, badge }) {
  return <button onClick={onClick} role="tab" aria-selected={active} aria-label={label} style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", padding: "8px 10px", borderRadius: 6, border: "none", background: active ? `${C.primary}12` : "transparent", color: active ? C.primary : C.textSub, fontSize: 12, fontWeight: active ? 600 : 400, cursor: "pointer", textAlign: "left", transition: "all .15s", marginBottom: 2 }}>
    <span style={{ fontSize: 14, width: 18, textAlign: "center" }} aria-hidden="true">{icon}</span>
    <span style={{ flex: 1 }}>{label}</span>
    {badge && <span style={{ fontSize: 10, fontWeight: 600, padding: "1px 6px", borderRadius: 8, background: `${C.warn}18`, color: C.warn }} aria-label={`${badge}件`}>{badge}</span>}
  </button>;
}

// ============================================================
// P1: 議事録入力・解析（v5.2 — シート間同期版）
// ============================================================
function InputPage({ parsed, setParsed, history, setHistory, members }) {
  const { authFetch: apiFetch } = useAuth();
  const [text, setText] = useState("");
  const [vocabHint, setVocabHint] = useState(() => {
    try { return localStorage.getItem("meetingos_vocab_hint") || ""; } catch { return ""; }
  });
  const [loading, setLoading] = useState(false);
  const [analyzeStartTime, setAnalyzeStartTime] = useState(null);
  const [analyzeElapsed, setAnalyzeElapsed] = useState(0);
  const [err, setErr] = useState(null);
  const [drag, setDrag] = useState(false);
  const [uploadedFiles, setUploadedFiles] = useState([]); // {file, category, status, progress, result}
  const [mediaProgress, setMediaProgress] = useState(null); // {phase, percent, message}
  const [serverStatus, setServerStatus] = useState(null); // null | {ok, openai, anthropic}
  const [autoAnalyzeReady, setAutoAnalyzeReady] = useState(false); // 文字起こし完了→解析提案
  const [rawTranscript, setRawTranscript] = useState(null); // [{speaker, start, end, text}] 発言録データ
  const [speakerNames, setSpeakerNames] = useState(() => {
    try { const s = localStorage.getItem("meetingos_speaker_names"); return s ? JSON.parse(s) : {}; } catch { return {}; }
  }); // {A: "田中", B: "佐藤"} 話者名マッピング
  const [copyToast, setCopyToast] = useState(null); // コピー完了トースト
  const [resultTab, setResultTab] = useState("minutes"); // "transcript" | "minutes"
  const [docxLoading, setDocxLoading] = useState(false);
  const fileRef = useRef(null);
  const analyzeAbortRef = useRef(null);

  // 話者名をlocalStorageに永続化
  useEffect(() => {
    if (Object.keys(speakerNames).length > 0) {
      localStorage.setItem("meetingos_speaker_names", JSON.stringify(speakerNames));
    }
  }, [speakerNames]);

  // vocabHintをlocalStorageに永続化
  useEffect(() => {
    if (vocabHint) localStorage.setItem("meetingos_vocab_hint", vocabHint);
  }, [vocabHint]);

  // resultTab 自動切替: 解析完了時はサマリー、発言録のみはtranscript
  useEffect(() => {
    if (rawTranscript && !parsed) setResultTab("transcript");
    else if (parsed) setResultTab("summary");
  }, [rawTranscript, parsed]);

  const [connectionToast, setConnectionToast] = useState(null); // "lost" | "reconnected" | null
  const prevServerStatusRef = useRef(null);

  // サーバーヘルスチェック + 切断/再接続通知 (A-3-4 enhanced)
  useEffect(() => {
    let intervalMs = 15000;
    let iv;
    const check = async () => {
      try {
        const res = await apiFetch(`${API_BASE}/health`, { signal: AbortSignal.timeout(3000) });
        if (res.ok) {
          const data = await res.json();
          // 再接続検知
          if (prevServerStatusRef.current === null && serverStatus === null && data) {
            setConnectionToast("reconnected");
            setTimeout(() => setConnectionToast(null), 3000);
          }
          setServerStatus(data);
          prevServerStatusRef.current = data;
          // 接続回復 → 通常間隔に戻す
          if (intervalMs !== 15000) { intervalMs = 15000; clearInterval(iv); iv = setInterval(check, intervalMs); }
        } else {
          if (prevServerStatusRef.current) { setConnectionToast("lost"); }
          setServerStatus(null);
          prevServerStatusRef.current = null;
          // 切断時 → 5秒間隔でリトライ
          if (intervalMs !== 5000) { intervalMs = 5000; clearInterval(iv); iv = setInterval(check, intervalMs); }
        }
      } catch {
        if (prevServerStatusRef.current) { setConnectionToast("lost"); }
        setServerStatus(null);
        prevServerStatusRef.current = null;
        if (intervalMs !== 5000) { intervalMs = 5000; clearInterval(iv); iv = setInterval(check, intervalMs); }
      }
    };
    check();
    iv = setInterval(check, intervalMs);
    // ブラウザオンライン/オフラインイベント
    const onOnline = () => check();
    window.addEventListener("online", onOnline);
    return () => { clearInterval(iv); window.removeEventListener("online", onOnline); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 解析経過時間タイマー
  useEffect(() => {
    if (!loading || !analyzeStartTime) { setAnalyzeElapsed(0); return; }
    const timer = setInterval(() => {
      setAnalyzeElapsed(Math.floor((Date.now() - analyzeStartTime) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [loading, analyzeStartTime]);

  // === ファイル処理ハンドラー ===
  const handleFiles = async (files) => {
    const fileList = Array.from(files);
    for (const file of fileList) {
      const cat = getFileCategory(file.name);
      if (!cat) {
        setErr(`未対応の拡張子です: ${file.name}`);
        continue;
      }

      const entry = { id: uid(), file, category: cat, status: "processing", progress: 0, result: null };
      setUploadedFiles(prev => [...prev, entry]);

      try {
        if (cat.key === "video" || cat.key === "audio") {
          await handleMediaFile(file, entry.id);
        } else if (cat.key === "text") {
          await handleTextFile(file, entry.id);
        } else if (cat.key === "reference") {
          await handleReferenceFile(file, entry.id);
        }
      } catch (e) {
        setUploadedFiles(prev => prev.map(f => f.id === entry.id ? { ...f, status: "error", result: e.message } : f));
      }
    }
  };

  // --- 映像/音声 → Whisper文字起こし（SSEセッション方式） ---
  const handleMediaFile = async (file, entryId) => {
    // 新しいファイル処理開始時にはリセットせず、完了時に累積
    setMediaProgress({ phase: "upload", percent: 0, message: `${file.name} をアップロード中...` });

    const formData = new FormData();
    formData.append("file", file); // ← サーバーは "file" を期待

    try {
      // Step 1: XHRでアップロード（進捗表示付き）
      const uploadResult = await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            const pct = Math.round((e.loaded / e.total) * 100);
            setMediaProgress({ phase: "upload", percent: pct, message: `アップロード中... ${pct}%` });
            setUploadedFiles(prev => prev.map(f => f.id === entryId ? { ...f, progress: pct * 0.3 } : f));
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            try { resolve(JSON.parse(xhr.responseText)); } catch { reject(new Error("レスポンス解析エラー")); }
          } else { reject(new Error(`サーバーエラー (${xhr.status})`)); }
        };
        xhr.onerror = () => reject(new Error("サーバーに接続できません。APIサーバーを起動してください。"));
        xhr.open("POST", `${API_BASE}/api/transcribe`);
        const token = localStorage.getItem("meetingos_token");
        if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
        xhr.send(formData);
      });

      // Step 2: セッションID取得 → SSEで進捗監視
      const sessionId = uploadResult.sessionId;
      if (!sessionId) {
        // 旧形式レスポンス（直接結果が返った場合）のフォールバック
        const transcriptText = uploadResult.segments
          ? uploadResult.segments.map(s => s.text).join("\n")
          : uploadResult.text || JSON.stringify(uploadResult);
        setText(prev => prev ? prev + "\n\n--- " + file.name + " ---\n" + transcriptText : transcriptText);
        setMediaProgress({ phase: "done", percent: 100, message: "文字起こし完了" });
        setUploadedFiles(prev => prev.map(f => f.id === entryId ? { ...f, status: "done", progress: 100, result: "文字起こし完了" } : f));
        setTimeout(() => setMediaProgress(null), 2000);
        return;
      }

      setMediaProgress({ phase: "transcribe", percent: 35, message: `Whisper 文字起こし中... (${uploadResult.totalChunks}チャンク)` });
      setUploadedFiles(prev => prev.map(f => f.id === entryId ? { ...f, progress: 35, result: `セッション: ${sessionId.slice(-8)}` } : f));

      // Step 3: SSE接続でリアルタイム進捗
      const transcriptText = await new Promise((resolve, reject) => {
        let eventSource;
        let pollTimer;

        const cleanup = () => {
          if (eventSource) { try { eventSource.close(); } catch { /* silent */ } }
          if (pollTimer) clearTimeout(pollTimer);
        };

        // SSE進捗ストリーム
        try {
          eventSource = new EventSource(`${API_BASE}/api/progress/${sessionId}`);
          
          eventSource.onmessage = (event) => {
            try {
              const data = JSON.parse(event.data);

              // AssemblyAI進捗イベント
              if (data.type === "assemblyai_progress") {
                setMediaProgress({ phase: "transcribe", percent: 60, message: `🎙️ ${data.message}` });
              }

              // AssemblyAIフォールバック通知
              if (data.type === "assemblyai_fallback") {
                setMediaProgress({ phase: "transcribe", percent: 30, message: `⚠️ ${data.message}` });
              }

              if (data.type === "chunk_complete") {
                const pct = 35 + Math.round((data.completedChunks / data.totalChunks) * 55);
                setMediaProgress({ phase: "transcribe", percent: pct, message: `文字起こし中... ${data.completedChunks}/${data.totalChunks} チャンク` });
                setUploadedFiles(prev => prev.map(f => f.id === entryId ? { ...f, progress: pct } : f));
              }
              
              if (data.type === "phase_complete" && data.phase === "transcribing") {
                if (data.mode === "assemblyai") {
                  // AssemblyAIモード: 文字起こし+話者分離が一体なのでspeakers待ちをスキップ
                  setMediaProgress({ phase: "speakers", percent: 95, message: `🎙️ AssemblyAI: 文字起こし+話者分離完了` });
                } else {
                  // 従来モード: 話者推定を待つ（タイムアウト5分）
                  setMediaProgress({ phase: "speakers", percent: 90, message: `文字起こし完了 → 話者推定中...` });
                  let speakerElapsed = 0;
                  const speakerProgressTimer = setInterval(() => {
                    speakerElapsed++;
                    setMediaProgress({ phase: "speakers", percent: Math.min(90 + speakerElapsed * 0.15, 99), message: `🧠 話者推定中... ${speakerElapsed}秒` });
                  }, 1000);
                  const speakerTimeout = setTimeout(() => {
                    clearInterval(speakerProgressTimer);
                    console.warn("Speaker assignment timeout (5min), fetching result anyway");
                    cleanup();
                    fetchSessionResult();
                  }, 300000);
                  eventSource._speakerTimeout = speakerTimeout;
                  eventSource._speakerProgressTimer = speakerProgressTimer;
                }
              }

              if (data.type === "phase_start" && data.phase === "speakers") {
                const engine = data.mode === "assemblyai" ? "AssemblyAI" : "Claude AI";
                setMediaProgress({ phase: "speakers", percent: 92, message: `🧠 話者推定中（${engine}）...` });
              }

              if (data.type === "phase_complete" && data.phase === "speakers") {
                if (eventSource._speakerTimeout) clearTimeout(eventSource._speakerTimeout);
                if (eventSource._speakerProgressTimer) clearInterval(eventSource._speakerProgressTimer);
                const engine = data.mode === "assemblyai" ? "🎙️ AssemblyAI" : "🧠 Claude";
                setMediaProgress({ phase: "speakers", percent: 98, message: `${engine}: 話者分離完了 (${data.speakerCount}名検出)` });
                cleanup();
                fetchSessionResult();
              }

              if (data.type === "error") {
                if (eventSource._speakerTimeout) clearTimeout(eventSource._speakerTimeout);
                if (eventSource._speakerProgressTimer) clearInterval(eventSource._speakerProgressTimer);
                cleanup();
                reject(new Error(data.error));
              }
            } catch { /* silent */ }
          };

          eventSource.onerror = () => {
            // SSE接続エラー → タイマーをクリアしてポーリングにフォールバック
            if (eventSource._speakerTimeout) clearTimeout(eventSource._speakerTimeout);
            if (eventSource._speakerProgressTimer) clearInterval(eventSource._speakerProgressTimer);
            cleanup();
            startPolling();
          };
        } catch {
          // SSE非対応 → ポーリング
          startPolling();
        }

        // フォールバック: ポーリング
        function startPolling() {
          let attempts = 0;
          const maxAttempts = 600; // 最大10分 (1秒間隔)
          
          const poll = async () => {
            if (attempts++ > maxAttempts) {
              reject(new Error("文字起こしがタイムアウトしました"));
              return;
            }
            try {
              const res = await apiFetch(`${API_BASE}/api/session/${sessionId}`);
              if (!res.ok) { pollTimer = setTimeout(poll, 1000); return; }
              const session = await res.json();

              if (session.completedChunks && session.totalChunks) {
                const pct = 35 + Math.round((session.completedChunks / session.totalChunks) * 55);
                setMediaProgress({ phase: "transcribe", percent: pct, message: `文字起こし中... ${session.completedChunks}/${session.totalChunks}` });
                setUploadedFiles(prev => prev.map(f => f.id === entryId ? { ...f, progress: pct } : f));
              }

              if (session.currentPhase === "speakers") {
                setMediaProgress({ phase: "speakers", percent: 92, message: `🧠 話者推定中（Claude AI）... ${attempts}秒` });
                pollTimer = setTimeout(poll, 1000);
                return;
              }
              if (session.currentPhase === "speakers_done" || session.currentPhase === "done" || session.status === "completed") {
                // rawTranscripts（話者推定済み）を優先
                const resultData = session.rawTranscripts?.length > 0 ? session.rawTranscripts : session.segments;
                resolve(resultData || session.segments);
                return;
              }
              if (session.currentPhase === "transcribed" && session.segments?.length > 0) {
                // 話者推定が始まるかもしれないので十分待つ（最大120秒）
                if (attempts < 120) { 
                  if (attempts % 5 === 0) {
                    setMediaProgress({ phase: "speakers", percent: 90, message: `話者推定の開始を待っています... ${attempts}秒` });
                  }
                  pollTimer = setTimeout(poll, 1000); 
                  return; 
                }
                // 120秒経過 → rawTranscriptsを確認してからフォールバック
                const resultData = session.rawTranscripts?.length > 0 ? session.rawTranscripts : session.segments;
                resolve(resultData);
                return;
              }
              if (session.status === "error") {
                reject(new Error(session.error || "文字起こし中にエラー"));
                return;
              }
              pollTimer = setTimeout(poll, 1000);
            } catch {
              pollTimer = setTimeout(poll, 2000);
            }
          };
          poll();
        }

        // セッション結果取得
        async function fetchSessionResult() {
          try {
            const res = await apiFetch(`${API_BASE}/api/session/${sessionId}`);
            if (res.ok) {
              const session = await res.json();
              // rawTranscripts（話者推定済み）を優先。なければsegments（Whisper生データ）
              const resultData = session.rawTranscripts?.length > 0 ? session.rawTranscripts : session.segments;
              if (resultData?.length > 0) {
                resolve(resultData);
              } else {
                // まだ準備中 → ポーリング開始
                startPolling();
              }
            } else {
              startPolling();
            }
          } catch {
            startPolling();
          }
        }

        // タイムアウト安全弁（10分）
        setTimeout(() => {
          if (eventSource?._speakerTimeout) clearTimeout(eventSource._speakerTimeout);
          if (eventSource?._speakerProgressTimer) clearInterval(eventSource._speakerProgressTimer);
          cleanup();
          reject(new Error("文字起こしタイムアウト (10分)"));
        }, 600000);
      });

      // Step 4: セグメントから発言録・テキストを生成
      const segments = transcriptText; // Promise returns segments array now
      const builtText = Array.isArray(segments)
        ? segments.map(s => {
            const speaker = s.speaker ? `${s.speaker}: ` : "";
            return `${speaker}${s.text}`;
          }).join("\n")
        : segments;

      // 発言録データを保存（タイムスタンプ・話者付き）
      if (Array.isArray(segments)) {
        setRawTranscript(prev => {
          const existing = prev || [];
          return [...existing, ...segments.map(s => ({
            speaker: s.speaker || "?",
            start: s.start || 0,
            end: s.end || 0,
            text: s.text || ""
          }))];
        });
      }

      setText(prev => prev ? prev + "\n\n--- " + file.name + " ---\n" + builtText : builtText);
      setMediaProgress({ phase: "done", percent: 100, message: "文字起こし完了 — AI解析を実行できます" });
      setUploadedFiles(prev => prev.map(f => f.id === entryId ? { ...f, status: "done", progress: 100, result: "文字起こし完了" } : f));
      setAutoAnalyzeReady(true);
      setTimeout(() => setMediaProgress(null), 3000);
    } catch (e) {
      setMediaProgress(null);
      setUploadedFiles(prev => prev.map(f => f.id === entryId ? { ...f, status: "error", result: e.message } : f));
      setErr(e.message);
    }
  };

  // --- テキストファイル読み込み ---
  const handleTextFile = async (file, entryId) => {
    // テキストファイル読込時: rawTranscript はクリアしない（音声の発言録と共存可能）
    const name = file.name.toLowerCase();

    if (name.endsWith(".doc") || name.endsWith(".docx") || name.endsWith(".pdf")) {
      // サーバーでテキスト抽出
      const formData = new FormData();
      formData.append("file", file);
      try {
        const res = await apiFetch(`${API_BASE}/api/extract-text`, { method: "POST", body: formData });
        if (res.ok) {
          const data = await res.json();
          const extracted = data.text || data.content || "";
          setText(prev => prev ? prev + "\n\n--- " + file.name + " ---\n" + extracted : extracted);
          setUploadedFiles(prev => prev.map(f => f.id === entryId ? { ...f, status: "done", progress: 100, result: "テキスト抽出完了" } : f));
        } else {
          throw new Error("テキスト抽出に失敗。サーバーを確認してください。");
        }
      } catch (e) {
        // オフライン時: PDFはFileReaderでテキスト抽出試行
        setUploadedFiles(prev => prev.map(f => f.id === entryId ? { ...f, status: "error", result: `${e.message} — APIサーバーが必要です` } : f));
        setErr(`${file.name}: ${e.message}`);
      }
    } else {
      // .txt, .md, .vtt, .srt はブラウザで直接読み込み
      const content = await file.text();
      let processed = content;
      if (name.endsWith(".vtt")) processed = parseVTT(content);
      else if (name.endsWith(".srt")) processed = parseSRT(content);
      setText(prev => prev ? prev + "\n\n--- " + file.name + " ---\n" + processed : processed);
      setUploadedFiles(prev => prev.map(f => f.id === entryId ? { ...f, status: "done", progress: 100, result: "読み込み完了" } : f));
    }
  };

  // --- 参考資料 ---
  const handleReferenceFile = async (file, entryId) => {
    const name = file.name.toLowerCase();
    // CSVはテキストとして読める
    if (name.endsWith(".csv")) {
      const content = await file.text();
      setText(prev => prev ? prev + "\n\n--- " + file.name + " (CSV) ---\n" + content : content);
      setUploadedFiles(prev => prev.map(f => f.id === entryId ? { ...f, status: "done", progress: 100, result: "CSV読み込み完了" } : f));
    } else {
      // pptx, xlsx, zip, png, jpg, jpeg → サーバーへアップロード or 添付として保持
      try {
        const formData = new FormData();
        formData.append("file", file);
        const res = await apiFetch(`${API_BASE}/api/upload-reference`, { method: "POST", body: formData });
        if (res.ok) {
          setUploadedFiles(prev => prev.map(f => f.id === entryId ? { ...f, status: "done", progress: 100, result: "アップロード完了" } : f));
        } else {
          throw new Error("アップロード失敗");
        }
      } catch {
        // オフライン: ファイル名だけ記録
        setUploadedFiles(prev => prev.map(f => f.id === entryId ? { ...f, status: "attached", progress: 100, result: "添付済み（オフライン）" } : f));
      }
    }
  };

  const removeFile = (id) => setUploadedFiles(prev => prev.filter(f => f.id !== id));

  // === AI解析（本番実装 — サーバー専用） ===
  const analyze = async (retryCount = 0) => {
    if (!text.trim()) return;
    analyzeAbortRef.current = new AbortController();
    const signal = analyzeAbortRef.current.signal;
    setLoading(true); setErr(null); setAnalyzeStartTime(Date.now()); setAnalyzeElapsed(0);
    try {
      // サーバー接続チェック
      if (!serverStatus) {
        throw new Error("サーバーに接続されていません。node server/index.js を起動してください。");
      }
      if (serverStatus.anthropic !== "configured") {
        throw new Error("ANTHROPIC_API_KEY が未設定です。.env を確認してサーバーを再起動してください。");
      }

      // 話者が全て「?」の場合、先に話者推定を実行
      let textForMinutes = text.trim(); // ローカル変数で管理
      if (rawTranscript && rawTranscript.length > 0) {
        const allUnknown = rawTranscript.every(s => !s.speaker || s.speaker === "?");
        if (allUnknown) {
          setErr("💡 話者推定を実行中... (完了後に議事録生成を開始します)");
          try {
            const segments = rawTranscript.map((s, i) => ({
              id: i, start: s.start, end: s.end, text: s.text
            }));
            const spRes = await apiFetch(`${API_BASE}/api/assign-speakers`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ segments, participants: members.filter(m => m.name).map(m => m.name) }),
              signal
            });
            if (spRes.ok) {
              const spResult = await spRes.json();
              if (spResult.rawTranscripts && spResult.rawTranscripts.length > 0) {
                setRawTranscript(spResult.rawTranscripts.map(s => ({
                  speaker: s.speaker || "?", start: s.start || 0, end: s.end || 0, text: s.text || ""
                })));
                // 話者ラベル付きテキストをローカル変数に保持（React state更新を待たない）
                textForMinutes = spResult.rawTranscripts.map(s => `${s.speaker || "?"}: ${s.text}`).join("\n");
                setText(textForMinutes);
              }
            }
          } catch (spErr) {
            console.warn("Speaker pre-assignment failed:", spErr.message);
          }
          setErr(null);
        }
      }

      const res = await apiFetch(`${API_BASE}/api/analyze-minutes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: textForMinutes, members: members.filter(m => m.name && m.name.trim()).map(m => m.name) }),
        signal
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        const errMsg = errData.error || "";
        // 429 レート制限: 自動リトライ（最大2回）
        if ((res.status === 429 || errMsg.includes("429") || errMsg.includes("rate_limit")) && retryCount < 2) {
          const waitSec = 30 * (retryCount + 1);
          setErr(`⏳ API制限に達しました。${waitSec}秒後に自動リトライします... (${retryCount + 1}/2)`);
          await new Promise(r => setTimeout(r, waitSec * 1000));
          setErr(null);
          return analyze(retryCount + 1);
        }
        if (errMsg.includes("429") || errMsg.includes("rate_limit")) {
          throw new Error("API制限に達しました。1〜2分待ってからもう一度お試しください。");
        }
        throw new Error(errData.error || `サーバーエラー (${res.status})`);
      }

      const result = await res.json();

      // ToDoに担当者マッチングを適用
      if (result.todos) {
        result.todos = result.todos.map(t => ({
          ...t, id: t.id || uid(), assigneeId: matchAssignee(t.assignee, members)?.id || null, status: "pending", name: t.task
        }));
      }
      if (result.decisions) {
        result.decisions = result.decisions.map((d, i) => ({ ...d, id: d.id || `dec_${uid()}` }));
      }
      if (result.agendaItems) {
        result.agendaItems = result.agendaItems.map((a, i) => ({ ...a, id: a.id || `agi_${uid()}` }));
      }

      setParsed(result);
      setHistory(prev => [{ ...result, analyzedAt: new Date().toISOString(), sourceText: text.trim().slice(0, 200) }, ...prev].slice(0, 20));

      // === サーバーDBに自動保存 (B-5-3) ===
      try {
        const bi = result.basicInfo || {};
        await apiFetch(`${API_BASE}/api/meetings`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: bi.title || "無題の会議",
            date: bi.date || new Date().toISOString().split("T")[0],
            participants: bi.participants || [],
            summary: result.summary || "",
            minutesJson: result,
            transcriptJson: rawTranscript || null,
            minutesContent: result.minutesContent || "",
            tags: [],
          }),
        });
      } catch { /* silent */ } // DBへの保存失敗はサイレント（localStorageバックアップあり）

      // === 完了通知 ===
      // ブラウザタブタイトル変更
      document.title = "✅ 議事録完成 | MeetingOS";
      setTimeout(() => { document.title = "MeetingOS"; }, 10000);
      // 通知音（Web Audio API）
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(ctx.destination);
        osc.frequency.value = 800; gain.gain.value = 0.15;
        osc.start(); osc.stop(ctx.currentTime + 0.15);
        setTimeout(() => { const o2 = ctx.createOscillator(); const g2 = ctx.createGain(); o2.connect(g2); g2.connect(ctx.destination); o2.frequency.value = 1000; g2.gain.value = 0.15; o2.start(); o2.stop(ctx.currentTime + 0.2); }, 200);
      } catch { /* silent */ }
      // ブラウザ通知
      if (Notification.permission === "granted") {
        new Notification("MeetingOS", { body: `議事録が完成しました: ${result.basicInfo?.title || "無題"}`, icon: "📝" });
      } else if (Notification.permission !== "denied") {
        Notification.requestPermission();
      }
    } catch (e) {
      if (e.name === 'AbortError') {
        setErr(null); // Cancelled by user, no error
        setLoading(false); setAnalyzeStartTime(null);
        return;
      }
      // エラーメッセージを簡潔に
      let msg = e.message;
      if (msg.includes('credit balance') || msg.includes('billing')) {
        msg = '⚠️ Anthropic APIのクレジット残高が不足しています。コンソールでクレジットを追加するか、OpenAI APIのみで再試行してください。';
      } else if (msg.includes('OPENAI_API_KEY')) {
        msg = '⚠️ OPENAI_API_KEY が未設定です。.env を確認してサーバーを再起動してください。';
      } else if (msg.length > 200) {
        msg = msg.slice(0, 200) + '...';
      }
      setErr(msg);
    }
    setLoading(false); setAnalyzeStartTime(null);
  };

  // === 文字起こし完了 → AI解析を自動実行 ===
  useEffect(() => {
    if (autoAnalyzeReady && !loading && !parsed && text.trim() && serverStatus) {
      setAutoAnalyzeReady(false);
      analyze();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoAnalyzeReady]);

  // === 話者再推定（/api/assign-speakers を直接呼出） ===
  const [diarizeLoading, setDiarizeLoading] = useState(false);
  const reDiarize = async () => {
    if (!rawTranscript || rawTranscript.length === 0) return;
    // Anthropic OR OpenAI があればOK（フォールバック対応）
    if (!serverStatus || (serverStatus.anthropic !== "configured" && serverStatus.openai !== "configured")) {
      setErr("APIキーが未設定です。ANTHROPIC_API_KEY または OPENAI_API_KEY を設定してください。");
      return;
    }
    setDiarizeLoading(true); setErr(null);
    try {
      const segments = rawTranscript.map((s, i) => ({
        id: i, start: s.start, end: s.end, text: s.text
      }));
      // 参加者情報を渡す（議事録解析済みの場合 or メンバー管理から）
      const participantNames = parsed?.basicInfo?.participants?.length > 0
        ? parsed.basicInfo.participants
        : members.filter(m => m.name).map(m => m.name);
      const res = await apiFetch(`${API_BASE}/api/assign-speakers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ segments, participants: participantNames })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `話者推定エラー (${res.status})`);
      }
      const result = await res.json();
      if (result.rawTranscripts && result.rawTranscripts.length > 0) {
        setRawTranscript(result.rawTranscripts.map(s => ({
          speaker: s.speaker || "?",
          start: s.start || 0,
          end: s.end || 0,
          text: s.text || ""
        })));
        // テキストにも話者ラベルを反映
        const newText = result.rawTranscripts.map(s => `${s.speaker || "?"}: ${s.text}`).join("\n");
        setText(newText);
      }
    } catch (e) {
      let msg = e.message;
      if (msg.includes('credit balance') || msg.includes('billing')) {
        msg = 'Anthropic APIクレジット不足。GPT-4o-miniフォールバックも失敗しました。APIキーを確認してください。';
      } else if (msg.length > 150) {
        msg = msg.slice(0, 150) + '...';
      }
      setErr(`話者推定失敗: ${msg}`);
    }
    setDiarizeLoading(false);
  };

  return (
    <div className="fi">
      {/* 接続状態トースト */}
      {connectionToast && (
        <div style={{ position: "fixed", top: 16, right: 16, zIndex: 500, padding: "10px 20px", borderRadius: 10, fontSize: 12, fontWeight: 600, boxShadow: "0 4px 12px rgba(0,0,0,0.15)", animation: "fadeIn .3s ease-out", background: connectionToast === "reconnected" ? C.success : C.error, color: "#fff" }}>
          {connectionToast === "reconnected" ? "✅ サーバーに再接続しました" : "⚠️ サーバーとの接続が切れました"}
        </div>
      )}
      <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 12 }}><span style={{ color: C.primary }}>📝</span> 議事録入力・解析</h2>

      {/* サーバー接続ステータス */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16, padding: "8px 14px", borderRadius: 8, background: serverStatus ? `${C.success}08` : `${C.error}08`, border: `1px solid ${serverStatus ? C.success : C.error}20` }}>
        <div style={{ width: 8, height: 8, borderRadius: "50%", background: serverStatus ? C.success : C.error, boxShadow: serverStatus ? `0 0 6px ${C.success}` : `0 0 6px ${C.error}` }} />
        {serverStatus ? (
          <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 11 }}>
            <span style={{ color: C.success, fontWeight: 600 }}>サーバー接続中</span>
            <span style={{ color: C.textDim }}>APIサーバー</span>
            <span style={{ color: serverStatus.openai === "configured" ? C.success : C.error }}>{serverStatus.openai === "configured" ? "✓ OpenAI" : "✗ OpenAI"}</span>
            <span style={{ color: serverStatus.anthropic === "configured" ? C.success : C.error }}>{serverStatus.anthropic === "configured" ? "✓ Anthropic" : "✗ Anthropic"}</span>
            {serverStatus.assemblyai === "configured" && (
              <span style={{ color: C.cyan, fontWeight: 600 }}>🎙️ AssemblyAI</span>
            )}
            {serverStatus.diarizationMode && (
              <span style={{ color: C.textDim, fontSize: 10 }}>話者分離: {serverStatus.diarizationMode === "assemblyai" ? "音声ベース" : "テキスト推定"}</span>
            )}
          </div>
        ) : (
          <div style={{ fontSize: 11 }}>
            <span style={{ color: C.error, fontWeight: 600 }}>サーバー未接続</span>
            <span style={{ color: C.textDim, marginLeft: 8 }}>音声・映像・doc/pdfの処理には <code style={{ background: "#eee", padding: "1px 4px", borderRadius: 3 }}>node server/index.js</code> の起動が必要です</span>
          </div>
        )}
      </div>

      {/* === 4カテゴリ入力ガイド === */}
      <div className="cat-grid-4" style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10, marginBottom: 20 }}>
        {Object.entries(FILE_CATEGORIES).map(([key, cat]) => (
          <div key={key} style={{ ...cardStyle, padding: 14, cursor: "pointer", transition: "all .2s", borderColor: `${cat.color}25` }}
            onClick={() => {
              const input = document.createElement("input");
              input.type = "file";
              input.accept = cat.accept;
              input.multiple = true;
              input.onchange = (e) => handleFiles(e.target.files);
              input.click();
            }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
              <span style={{ fontSize: 18 }}>{cat.icon}</span>
              <span style={{ fontSize: 13, fontWeight: 700, color: cat.color }}>{cat.label}</span>
            </div>
            <div style={{ fontSize: 10, color: C.textDim, lineHeight: 1.5, marginBottom: 8 }}>{cat.desc}</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
              {cat.extensions.map(ext => (
                <span key={ext} style={{ fontSize: 9, padding: "1px 5px", borderRadius: 3, background: `${cat.color}15`, color: cat.color, border: `1px solid ${cat.color}30` }}>{ext}</span>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* === ドラッグ＆ドロップ統合エリア === */}
      <div style={cardStyle}>
        <div onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); handleFiles(e.dataTransfer.files); }}
          onClick={() => fileRef.current?.click()}
          style={{ border: `2px dashed ${drag ? C.primary : C.cardBd}`, borderRadius: 12, padding: "18px 20px", textAlign: "center", cursor: "pointer", marginBottom: 16, background: drag ? `${C.primary}10` : "transparent", transition: "all .2s" }}>
          <div style={{ fontSize: 20, marginBottom: 6 }}>📁</div>
          <div style={{ fontSize: 13, color: C.textSub, marginBottom: 4 }}>ファイルをドラッグ＆ドロップ、またはクリックして選択</div>
          <div style={{ fontSize: 10, color: C.textDim }}>映像・音声・テキスト・参考資料 すべて対応</div>
          <input ref={fileRef} type="file" accept={ALL_ACCEPT} multiple style={{ display: "none" }} onChange={e => { if (e.target.files.length) handleFiles(e.target.files); e.target.value = ""; }} />
        </div>

        {/* === アップロード済みファイル一覧 === */}
        {uploadedFiles.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            {uploadedFiles.map(f => {
              const cat = f.category;
              return (
                <div key={f.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", marginBottom: 4, borderRadius: 8, background: "#f4f4f4" }}>
                  <span style={{ fontSize: 14 }}>{cat.icon}</span>
                  <span style={{ fontSize: 9, padding: "1px 6px", borderRadius: 3, background: `${cat.color}20`, color: cat.color, fontWeight: 600 }}>{cat.label}</span>
                  <span style={{ fontSize: 12, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.file.name}</span>
                  <span style={{ fontSize: 10, color: C.textDim }}>{formatFileSize(f.file.size)}</span>
                  {f.status === "processing" && <span style={{ fontSize: 10, color: C.warn, animation: "pulse 1.5s infinite" }}>処理中...</span>}
                  {f.status === "done" && <span style={{ fontSize: 10, color: C.success }}>✓ {f.result}</span>}
                  {f.status === "attached" && <span style={{ fontSize: 10, color: C.info }}>📎 {f.result}</span>}
                  {f.status === "error" && <span style={{ fontSize: 10, color: C.error }}>✗ {f.result}</span>}
                  <button onClick={() => removeFile(f.id)} style={{ background: "none", border: "none", color: C.textDim, cursor: "pointer", fontSize: 12 }}>×</button>
                </div>
              );
            })}
          </div>
        )}

        {/* === パイプライン進捗ステッパー === */}
        {(mediaProgress || loading) && (
          <div style={{ marginBottom: 16, padding: "16px 20px", borderRadius: 12, background: C.card, border: `1px solid ${C.cardBd}` }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
              {[
                { icon: "📤", label: "アップロード", phase: "upload" },
                { icon: "🎙️", label: "文字起こし", phase: "transcribe" },
                { icon: "👥", label: "話者推定", phase: "speakers" },
                { icon: "📝", label: "議事録生成", phase: "analyze" },
              ].map((step, i, arr) => {
                const currentPhase = loading ? "analyze" : (mediaProgress?.phase || "upload");
                const phaseOrder = { upload: 0, transcribe: 1, speakers: 2, analyze: 3, done: 4 };
                const stepIdx = phaseOrder[step.phase] ?? 0;
                const currentIdx = phaseOrder[currentPhase] ?? 0;
                const isDone = currentIdx > stepIdx || (step.phase === "analyze" && !loading && parsed);
                const isActive = currentIdx === stepIdx;
                const _isPending = currentIdx < stepIdx;
                return (
                  <div key={step.phase} style={{ display: "flex", alignItems: "center", flex: i < arr.length - 1 ? 1 : "none" }}>
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                      <div style={{
                        width: 32, height: 32, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14,
                        background: isDone ? C.success : isActive ? C.primary : "#eee",
                        color: isDone || isActive ? "#fff" : C.textDim,
                        boxShadow: isActive ? `0 0 0 3px ${C.primary}30` : "none",
                        transition: "all .3s"
                      }}>
                        {isDone ? "✓" : step.icon}
                      </div>
                      <span style={{ fontSize: 10, color: isDone ? C.success : isActive ? C.primary : C.textDim, fontWeight: isActive ? 700 : 400, whiteSpace: "nowrap" }}>{step.label}</span>
                    </div>
                    {i < arr.length - 1 && (
                      <div style={{ flex: 1, height: 2, margin: "0 8px", marginBottom: 18, background: isDone ? C.success : "#eee", transition: "background .3s" }} />
                    )}
                  </div>
                );
              })}
            </div>
            {/* 現在のステップ詳細 */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 12, color: C.text, fontWeight: 500 }}>
                {loading ? `🧠 AI解析中... ${analyzeElapsed}秒経過` : (mediaProgress?.message || "処理中...")}
              </span>
              <span style={{ fontSize: 12, color: C.primary, fontWeight: 700 }}>
                {loading ? `${Math.min(analyzeElapsed * 3, 95)}%` : `${mediaProgress?.percent || 0}%`}
              </span>
            </div>
            <div style={{ height: 4, borderRadius: 2, background: "#f2f2f2", overflow: "hidden", marginTop: 6 }}>
              <div style={{ height: "100%", width: `${loading ? Math.min(analyzeElapsed * 3, 95) : (mediaProgress?.percent || 0)}%`, borderRadius: 2, background: `linear-gradient(90deg, ${C.primary}, ${C.success})`, transition: "width 0.5s" }} />
            </div>
          </div>
        )}

        {/* === テキストエリア === */}
        <textarea aria-label="議事録テキスト入力" value={text} onChange={e => setText(e.target.value)} placeholder="会議の文字起こし・議事録テキストをここにペースト、またはファイルをアップロード..."
          style={{ ...inputStyle, minHeight: 180, resize: "vertical", lineHeight: 1.7, fontFamily: "inherit" }} />
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10 }}>
          <span style={{ fontSize: 11, color: C.textDim }}>{text.length.toLocaleString()} 文字</span>
          <div style={{ display: "flex", gap: 8 }}>
            {text && <button onClick={() => { setText(""); setUploadedFiles([]); setAutoAnalyzeReady(false); setRawTranscript(null); setParsed(null); }} style={btnGhost}>クリア</button>}
            <button onClick={() => setText(SAMPLE_TEXT)} style={btnGhost}>サンプル読込</button>
            {loading && (
              <button onClick={() => { if (analyzeAbortRef.current) analyzeAbortRef.current.abort(); setLoading(false); setAnalyzeStartTime(null); setMediaProgress(null); }}
                style={{ ...btnGhost, color: C.error, borderColor: `${C.error}40` }}>✕ キャンセル</button>
            )}
            <button onClick={() => { setAutoAnalyzeReady(false); analyze(); }} disabled={loading || !text.trim()} style={{ ...btnPrimary, opacity: loading || !text.trim() ? 0.5 : 1, minWidth: 180, position: "relative", overflow: "hidden" }}>
              {loading && <span style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${Math.min(analyzeElapsed * 3, 95)}%`, background: "#eee", transition: "width 1s linear" }} />}
              <span style={{ position: "relative" }}>{loading ? `⏳ 解析中... ${analyzeElapsed}秒` : "🔍 AI解析を実行"}</span>
            </button>
          </div>
        </div>
      </div>

      {err && (() => {
        const isInfo = err.startsWith("💡") || err.startsWith("⏳");
        const isWarning = err.includes("クレジット") || err.includes("API制限") || err.includes("リトライ");
        const bgColor = isInfo ? C.info : isWarning ? C.warn : C.error;
        const icon = isInfo ? "ℹ️" : isWarning ? "⚠️" : "❌";
        return (
          <div style={{ marginTop: 12, padding: "12px 16px", borderRadius: 10, background: `${bgColor}10`, border: `1px solid ${bgColor}30`, display: "flex", alignItems: "flex-start", gap: 10 }}>
            <span style={{ fontSize: 14, flexShrink: 0 }}>{icon}</span>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 12, color: bgColor, fontWeight: 500, lineHeight: 1.5 }}>{err}</div>
            </div>
            <button onClick={() => setErr(null)} style={{ background: "none", border: "none", cursor: "pointer", color: bgColor, fontSize: 16, padding: 0, lineHeight: 1, opacity: 0.6 }}>×</button>
          </div>
        );
      })()}

      {/* === 結果表示（サマリー / 議事録 / 発言録 タブ切替） === */}
      {(rawTranscript || parsed) && (
        <div className="fi" style={{ marginTop: 24 }}>
          {/* タブヘッダー */}
          <div style={{ display: "flex", gap: 0, marginBottom: 0 }}>
            {[
              { key: "summary", label: "📊 サマリー", show: !!parsed },
              { key: "minutes", label: "📋 議事録", show: !!parsed },
              { key: "transcript", label: "🎙️ 発言録", show: !!rawTranscript },
            ].filter(t => t.show).map(tab => (
              <button key={tab.key} onClick={() => setResultTab(tab.key)}
                style={{ padding: "10px 24px", fontSize: 13, fontWeight: 600, cursor: "pointer", border: "none", borderBottom: resultTab === tab.key ? `2px solid ${C.primary}` : `2px solid transparent`, background: resultTab === tab.key ? `${C.primary}15` : "transparent", color: resultTab === tab.key ? C.primary : C.textSub, borderRadius: "6px 6px 0 0", transition: "all .2s" }}>
                {tab.label}
              </button>
            ))}
          </div>
          <div style={{ borderTop: `1px solid ${C.cardBd}` }} />

          {/* ── サマリータブ（KPIカード + 最優先タスク） ── */}
          {resultTab === "summary" && parsed && (() => {
            const todoCount = parsed.todos?.length || 0;
            const highPriorityTodos = (parsed.todos || []).filter(t => t.priority === "高");
            const decisionCount = parsed.decisions?.length || 0;
            const agendaCount = parsed.agendaItems?.length || 0;
            const pendingAgendas = (parsed.agendaItems || []).filter(a => a.status === "pending");
            const participantCount = parsed.basicInfo?.participants?.length || 0;
            const meetingDuration = rawTranscript?.length > 0
              ? `${Math.ceil((rawTranscript[rawTranscript.length - 1]?.end || 0) / 60)}分`
              : "-";
            const urgentTodo = highPriorityTodos.sort((a, b) => (a.deadline || "").localeCompare(b.deadline || ""))[0];

            return (
              <div style={{ marginTop: 16 }}>
                {/* KPIカード */}
                <div className="kpi-grid-5" style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 12, marginBottom: 20 }}>
                  {[
                    { label: "議題数", value: agendaCount, sub: pendingAgendas.length > 0 ? `${pendingAgendas.length}件継続` : "全完了", color: C.info },
                    { label: "決定事項", value: decisionCount, sub: "件", color: C.success },
                    { label: "ToDo", value: todoCount, sub: highPriorityTodos.length > 0 ? `${highPriorityTodos.length}件が高優先` : "通常", color: C.warn },
                    { label: "参加者", value: participantCount, sub: "名", color: C.purple },
                    { label: "会議時間", value: meetingDuration, sub: "", color: C.cyan },
                  ].map((kpi, i) => (
                    <div key={i} style={{ ...cardStyle, padding: "16px 14px", textAlign: "center", borderLeft: `3px solid ${kpi.color}` }}>
                      <div style={{ fontSize: 22, fontWeight: 700, color: kpi.color }}>{kpi.value}</div>
                      <div style={{ fontSize: 11, color: C.textDim, fontWeight: 600, marginTop: 2 }}>{kpi.label}</div>
                      {kpi.sub && <div style={{ fontSize: 10, color: C.textDim, marginTop: 2 }}>{kpi.sub}</div>}
                    </div>
                  ))}
                </div>

                {/* 最優先タスク */}
                {urgentTodo && (
                  <div style={{ ...cardStyle, padding: "18px 22px", marginBottom: 20, borderLeft: `4px solid ${C.error}`, background: `${C.error}05` }}>
                    <div style={{ fontSize: 11, color: C.error, fontWeight: 700, textTransform: "uppercase", letterSpacing: "1px", marginBottom: 8 }}>🔥 最優先タスク</div>
                    <div style={{ fontSize: 14, fontWeight: 600, color: C.text, marginBottom: 6 }}>{urgentTodo.task}</div>
                    <div style={{ display: "flex", gap: 16, fontSize: 12, color: C.textSub }}>
                      {urgentTodo.assignee && <span>👤 {urgentTodo.assignee}</span>}
                      {urgentTodo.deadline && <span>📅 期限: {urgentTodo.deadline}</span>}
                    </div>
                  </div>
                )}

                {/* 要約 */}
                {parsed.summary && (
                  <div style={{ ...cardStyle, padding: "18px 22px", marginBottom: 20 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: C.primary, marginBottom: 10 }}>📄 要約</div>
                    <div style={{ fontSize: 13, lineHeight: 1.8, color: C.text }}>{parsed.summary}</div>
                  </div>
                )}

                {/* 次回アクション */}
                {(pendingAgendas.length > 0 || (parsed.todos || []).filter(t => !t.status || t.status === "pending").length > 0) && (
                  <div style={{ ...cardStyle, padding: "18px 22px" }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: C.primary, marginBottom: 10 }}>📋 次回へ引き継ぎ</div>
                    {pendingAgendas.length > 0 && (
                      <div style={{ marginBottom: 10 }}>
                        <div style={{ fontSize: 11, color: C.textDim, fontWeight: 600, marginBottom: 4 }}>継続議題 ({pendingAgendas.length}件)</div>
                        {pendingAgendas.map((a, i) => <div key={i} style={{ fontSize: 12, color: C.text, padding: "2px 0" }}>・{a.topic}</div>)}
                      </div>
                    )}
                    {(parsed.todos || []).filter(t => !t.status || t.status === "pending").length > 0 && (
                      <div>
                        <div style={{ fontSize: 11, color: C.textDim, fontWeight: 600, marginBottom: 4 }}>未完了ToDo ({(parsed.todos || []).filter(t => !t.status || t.status === "pending").length}件)</div>
                        {(parsed.todos || []).filter(t => !t.status || t.status === "pending").slice(0, 5).map((t, i) => (
                          <div key={i} style={{ fontSize: 12, color: C.text, padding: "2px 0" }}>・{t.assignee ? `${t.assignee}: ` : ""}{t.task}</div>
                        ))}
                      </div>
                    )}
                    <div style={{ fontSize: 11, color: C.primary, marginTop: 12, fontWeight: 500 }}>💡 サイドバーの「次回アジェンダ」で確認・編集できます</div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* ── 議事録タブ（箇条書きスタイル） ── */}
          {resultTab === "minutes" && parsed && (
            <div style={{ marginTop: 16 }}>
              {/* ヘッダーカード: 件名 + 基本情報 */}
              <div style={{ ...cardStyle, padding: 0, overflow: "hidden", marginBottom: 20 }}>
                <div style={{ padding: "20px 24px", background: "#f8faf8", borderBottom: `1px solid ${C.cardBd}` }}>
                  <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>{parsed.basicInfo?.title || "会議議事録"}</div>
                  <div style={{ display: "flex", gap: 20, flexWrap: "wrap", fontSize: 12, color: C.textSub }}>
                    {parsed.basicInfo?.date && <span>📅 {parsed.basicInfo.date}</span>}
                    {parsed.basicInfo?.location && <span>📍 {parsed.basicInfo.location}</span>}
                    {parsed.basicInfo?.facilitator && <span>👤 進行: {parsed.basicInfo.facilitator}</span>}
                  </div>
                </div>
                {/* 参加者 */}
                {parsed.basicInfo?.participants?.length > 0 && (
                  <div style={{ padding: "12px 24px", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 12, color: C.textDim, fontWeight: 600 }}>参加者:</span>
                    {parsed.basicInfo.participants.map((p, i) => (
                      <span key={i} style={{ fontSize: 12, padding: "3px 10px", borderRadius: 12, background: `${C.info}15`, color: C.info, border: `1px solid ${C.info}25` }}>{p}</span>
                    ))}
                  </div>
                )}
              </div>

              {/* まとめ（要約） */}
              {parsed.summary && (
                <div style={{ ...cardStyle, marginBottom: 20, borderLeft: `3px solid ${C.success}` }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: C.success, marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 16 }}>📝</span> まとめ
                  </div>
                  <p style={{ fontSize: 13, lineHeight: 2, color: C.textSub, margin: 0 }}>{parsed.summary}</p>
                </div>
              )}

              {/* 議事内容（箇条書き） */}
              {parsed.agendaItems?.length > 0 && (
                <div style={{ ...cardStyle, marginBottom: 20, borderLeft: `3px solid ${C.primary}` }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: C.primary, marginBottom: 12, display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 16 }}>💬</span> 議事内容
                  </div>
                  {parsed.agendaItems.map((a, i) => (
                    <div key={i} style={{ marginBottom: 16 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: C.primary, background: `${C.primary}15`, padding: "2px 8px", borderRadius: 4 }}>{i + 1}</span>
                        <span style={{ fontSize: 14, fontWeight: 600 }}>{a.topic}</span>
                        <StatusBadge status={a.status} />
                      </div>
                      {(a.content || a.discussion) && (() => {
                        const raw = a.content || a.discussion;
                        // 。or \n で分割 → ダメなら 、で分割 → それでもダメならそのまま
                        let sentences = raw.split(/[\u3002\n]/).map(s => s.trim()).filter(Boolean);
                        if (sentences.length <= 1 && raw.length > 30) {
                          sentences = raw.split(/[\u3001,]/).map(s => s.trim()).filter(Boolean);
                        }
                        return (
                          <div style={{ paddingLeft: 32, fontSize: 13, color: C.textSub, lineHeight: 1.8 }}>
                            {sentences.map((sentence, j) => (
                              <div key={j} style={{ display: "flex", gap: 8, marginBottom: 2 }}>
                                <span style={{ color: C.textDim, flexShrink: 0 }}>・</span>
                                <span>{sentence}</span>
                              </div>
                            ))}
                          </div>
                        );
                      })()}
                      {a.decisions?.length > 0 && (
                        <div style={{ paddingLeft: 32, marginTop: 4 }}>
                          {a.decisions.map((d, j) => (
                            <div key={j} style={{ fontSize: 12, color: C.info, display: "flex", gap: 6, alignItems: "flex-start" }}>
                              <span style={{ fontWeight: 700 }}>→</span>
                              <span>決定: {d}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* 議事詳細 */}
              {parsed.minutesContent && (
                <div style={{ ...cardStyle, marginBottom: 20, borderLeft: `3px solid ${C.purple}` }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: C.purple, marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 16 }}>📖</span> 議事詳細
                  </div>
                  <div style={{ paddingLeft: 8, fontSize: 13, lineHeight: 2, color: C.textSub }}>
                    {parsed.minutesContent.split('\n').filter(l => l.trim()).map((line, i) => (
                      <div key={i} style={{ display: "flex", gap: 8, marginBottom: 2 }}>
                        <span style={{ color: C.textDim, flexShrink: 0 }}>{line.trim().startsWith('・') || line.trim().startsWith('-') || line.trim().startsWith('●') ? '' : '・'}</span>
                        <span>{line.trim()}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 決定事項 */}
              {parsed.decisions?.length > 0 && (
                <div style={{ ...cardStyle, marginBottom: 20, borderLeft: `3px solid ${C.info}` }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: C.info, marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 16 }}>✅</span> 決定事項
                  </div>
                  {parsed.decisions.map((d, i) => (
                    <div key={i} style={{ display: "flex", gap: 10, marginBottom: 10, paddingLeft: 8 }}>
                      <span style={{ color: C.info, fontWeight: 700, fontSize: 14 }}>{i + 1}.</span>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 500 }}>{d.content}</div>
                        {(d.responsible || d.deadline) && (
                          <div style={{ fontSize: 11, color: C.textDim, marginTop: 3, display: "flex", gap: 12 }}>
                            {d.responsible && <span>👤 {d.responsible}</span>}
                            {d.deadline && <span>📅 {d.deadline}</span>}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* ToDo */}
              {parsed.todos?.length > 0 && (
                <div style={{ ...cardStyle, marginBottom: 20, borderLeft: `3px solid ${C.error}` }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: C.error, marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 16 }}>☑️</span> ToDo
                  </div>
                  {parsed.todos.map((t, i) => (
                    <div key={i} style={{ display: "flex", gap: 10, marginBottom: 10, paddingLeft: 8 }}>
                      <span style={{ fontSize: 14, flexShrink: 0 }}>☐</span>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 500 }}>{t.task}</div>
                        <div style={{ fontSize: 11, color: C.textDim, marginTop: 3, display: "flex", gap: 12, alignItems: "center" }}>
                          <span>👤 {t.assignee || "未割当"}</span>
                          <span>📅 {t.deadline || "未定"}</span>
                          <PriorityBadge p={t.priority} />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* 次回アジェンダ */}
              {(parsed.agendaItems?.some(a => a.status === "pending") || parsed.todos?.some(t => !t.status || t.status === "pending")) && (
                <div style={{ ...cardStyle, marginBottom: 20, borderLeft: `3px solid ${C.warn}` }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: C.warn, marginBottom: 10, display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 16 }}>📋</span> 次回アジェンダ
                  </div>
                  <div style={{ paddingLeft: 8 }}>
                    {parsed.agendaItems?.filter(a => a.status === "pending").map((a, i) => (
                      <div key={i} style={{ fontSize: 13, color: C.textSub, marginBottom: 4, display: "flex", gap: 8 }}>
                        <span style={{ color: C.warn }}>▸</span>
                        <span>{a.topic}（継続）</span>
                      </div>
                    ))}
                    {parsed.todos?.filter(t => !t.status || t.status === "pending").length > 0 && (
                      <div style={{ fontSize: 13, color: C.textSub, marginBottom: 4, display: "flex", gap: 8 }}>
                        <span style={{ color: C.warn }}>▸</span>
                        <span>未完了タスクの進捗確認（{parsed.todos.filter(t => !t.status || t.status === "pending").length}件）</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* エクスポートボタン */}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button onClick={() => copyClip(buildExportText(parsed))} style={btnGhost}>📋 クリップボードコピー</button>
                <button onClick={() => dlJSON(parsed, "minutes")} style={btnGhost}>💾 JSON保存</button>
                <button onClick={async () => {
                  if (!serverStatus) { setErr("DOCXダウンロードにはサーバー接続が必要です"); return; }
                  setDocxLoading(true);
                  try {
                    const res = await apiFetch(`${API_BASE}/api/generate-docx`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ parsed, rawTranscript })
                    });
                    if (!res.ok) throw new Error("DOCX生成に失敗しました");
                    const blob = await res.blob();
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `議事録_${parsed.basicInfo?.date || today()}.docx`;
                    a.click();
                    URL.revokeObjectURL(url);
                  } catch (e) { setErr(e.message); }
                  setDocxLoading(false);
                }} disabled={docxLoading} style={{ ...btnPrimary, opacity: docxLoading ? 0.5 : 1 }}>
                  {docxLoading ? "⏳ 生成中..." : "📄 DOCX ダウンロード"}
                </button>
                <button onClick={async () => {
                  const url = await modal.prompt("Slack Webhook URLを入力", { placeholder: "https://hooks.slack.com/services/..." });
                  if (!url) return;
                  apiFetch(`${API_BASE}/api/notify/slack`, {
                    method: "POST", headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      webhookUrl: url,
                      title: parsed.basicInfo?.title || "会議議事録",
                      summary: parsed.summary || "",
                      decisions: parsed.decisions || [],
                      todos: parsed.todos || [],
                      participants: parsed.basicInfo?.participants || [],
                    }),
                  }).then(r => r.json()).then(d => {
                    if (d.success) setCopyToast("Slackに送信しました ✅");
                    else setErr("Slack送信失敗: " + (d.error || ""));
                  }).catch(e => setErr("Slack送信失敗: " + e.message));
                }} style={btnGhost}>💬 Slack共有</button>
                <button onClick={async () => {
                  const url = await modal.prompt("Teams Webhook URLを入力", { placeholder: "https://outlook.office.com/webhook/..." });
                  if (!url) return;
                  apiFetch(`${API_BASE}/api/notify/teams`, {
                    method: "POST", headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      webhookUrl: url,
                      title: parsed.basicInfo?.title || "会議議事録",
                      summary: parsed.summary || "",
                      decisions: parsed.decisions || [],
                      todos: parsed.todos || [],
                      participants: parsed.basicInfo?.participants || [],
                    }),
                  }).then(r => r.json()).then(d => {
                    if (d.success) setCopyToast("Teamsに送信しました ✅");
                    else setErr("Teams送信失敗: " + (d.error || ""));
                  }).catch(e => setErr("Teams送信失敗: " + e.message));
                }} style={btnGhost}>🟦 Teams共有</button>
              </div>
            </div>
          )}

          {/* ── 発言録タブ ── */}
          {resultTab === "transcript" && rawTranscript && (() => {
            const fmtTime = (sec) => { const m = Math.floor(sec / 60), s = Math.floor(sec % 60); return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`; };

            // コピーヘルパー（トースト付き）
            const copyWithFeedback = (text, label) => {
              try {
                if (navigator.clipboard && window.isSecureContext) {
                  navigator.clipboard.writeText(text);
                } else {
                  const ta = document.createElement("textarea");
                  ta.value = text; ta.style.cssText = "position:fixed;left:-9999px";
                  document.body.appendChild(ta); ta.select(); document.execCommand("copy"); document.body.removeChild(ta);
                }
                setCopyToast(label);
                setTimeout(() => setCopyToast(null), 2000);
              } catch { setCopyToast("コピーに失敗しました"); setTimeout(() => setCopyToast(null), 2000); }
            };

            // 話者情報の分析
            const speakerColors = { A: "#d32f2f", B: "#2e7d32", C: "#1565c0", D: "#f57c00", E: "#00838f", F: "#5e35b1", G: "#c62828", "?": "#999" };
            const allSpeakers = [...new Set(rawTranscript.map(s => s.speaker || "?"))];
            const knownSpeakers = allSpeakers.filter(sp => sp !== "?" && sp);
            const hasMultipleSpeakers = knownSpeakers.length > 1;
            const allUnknown = knownSpeakers.length === 0;
            const getSpeakerDisplayName = (sp) => {
              if (!sp || sp === "?") return "?";
              return speakerNames[sp] || sp;
            };
            const getSpeakerColor = (sp) => speakerColors[sp] || "#888";

            return (
              <div style={{ marginTop: 16 }}>
                {/* コピー完了トースト */}
                {copyToast && (
                  <div style={{ position: "fixed", bottom: 24, right: 24, padding: "10px 20px", borderRadius: 8, background: C.success, color: "#000", fontSize: 13, fontWeight: 600, zIndex: 9999, boxShadow: "0 4px 12px rgba(0,0,0,0.3)" }}>
                    ✅ {copyToast}
                  </div>
                )}

                {/* ====== 話者サマリーカード（話者が判明している場合） ====== */}
                {hasMultipleSpeakers && (() => {
                  const bySpeaker = {};
                  knownSpeakers.forEach(sp => { bySpeaker[sp] = rawTranscript.filter(s => s.speaker === sp); });
                  return (
                    <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
                      {knownSpeakers.map(sp => {
                        const segs = bySpeaker[sp];
                        const col = getSpeakerColor(sp);
                        const totalSec = segs.reduce((sum, s) => sum + (s.end - s.start), 0);
                        return (
                          <div key={sp} style={{ ...cardStyle, padding: "10px 16px", minWidth: 140, flex: "1 1 0" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                              <span style={{ fontSize: 14, fontWeight: 700, padding: "2px 10px", borderRadius: 6, background: `${col}20`, color: col }}>{sp}</span>
                              <input
                                value={speakerNames[sp] || ""}
                                onChange={e => setSpeakerNames(prev => ({ ...prev, [sp]: e.target.value }))}
                                placeholder="名前を入力"
                                style={{ flex: 1, background: "#f5f5f5", border: `1px solid ${C.cardBd}`, borderRadius: 4, padding: "2px 6px", fontSize: 11, color: C.text, outline: "none", minWidth: 60 }}
                              />
                              <span style={{ fontSize: 11, color: C.textDim, whiteSpace: "nowrap" }}>{segs.length}発言</span>
                            </div>
                            <div style={{ fontSize: 11, color: C.textDim }}>
                              {fmtTime(segs[0]?.start || 0)} 〜 {fmtTime(segs[segs.length - 1]?.end || 0)}
                              <span style={{ marginLeft: 8 }}>計 {Math.round(totalSec / 60)}分</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}

                {/* メンバーから一括マッチング（参加者がいて、話者名が未設定の場合） */}
                {members.length > 0 && knownSpeakers.length > 0 && Object.keys(speakerNames).length === 0 && (
                  <div style={{ marginBottom: 12, display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 11, color: C.textDim }}>💡 メンバーから自動割当:</span>
                    <button onClick={() => {
                      const mapping = {};
                      knownSpeakers.forEach((sp, i) => { if (members[i]) mapping[sp] = members[i].name; });
                      setSpeakerNames(mapping);
                    }} style={{ ...btnGhost, padding: "3px 10px", fontSize: 11 }}>適用</button>
                  </div>
                )}

                {/* 話者未判定の警告バー + 再推定ボタン */}
                {allUnknown && (
                  <div style={{ marginBottom: 12, padding: "10px 14px", borderRadius: 8, background: `${C.warning}10`, border: `1px solid ${C.warning}30`, display: "flex", alignItems: "center", gap: 10, fontSize: 12, flexWrap: "wrap" }}>
                    <span>⚠️</span>
                    <span style={{ color: C.warning, fontWeight: 600 }}>話者が未判定です。</span>
                    <span style={{ color: C.textDim, flex: 1 }}>{members.length > 0 ? `参加者: ${members.map(m => m.name).join("・")}` : ""}</span>
                    <button onClick={reDiarize} disabled={diarizeLoading} style={{
                      ...btnPrimary, padding: "6px 16px", fontSize: 12,
                      opacity: diarizeLoading ? 0.6 : 1,
                      background: `linear-gradient(135deg, ${C.info}, ${C.primary})`
                    }}>
                      {diarizeLoading ? "🔄 推定中..." : "🧠 話者推定を実行"}
                    </button>
                  </div>
                )}

                {/* ====== 発言録ヘッダー ====== */}
                <div style={{ marginBottom: 8, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ fontSize: 12, color: C.textSub }}>
                    📝 {rawTranscript.length}件の発言
                    {knownSpeakers.length > 0 && <span style={{ marginLeft: 8 }}>（{knownSpeakers.length}名検出）</span>}
                    <span style={{ marginLeft: 8, color: C.textDim }}>{fmtTime(rawTranscript[0]?.start || 0)} 〜 {fmtTime(rawTranscript[rawTranscript.length - 1]?.end || 0)}</span>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    {/* 話者再推定ボタン（話者判定済みでも再実行可能） */}
                    {!allUnknown && (
                      <button onClick={reDiarize} disabled={diarizeLoading} style={{ ...btnGhost, padding: "6px 10px", fontSize: 11, opacity: diarizeLoading ? 0.6 : 1 }}>
                        {diarizeLoading ? "🔄 推定中..." : "🔄 話者再推定"}
                      </button>
                    )}
                    <button onClick={() => {
                      const lines = rawTranscript.map(s => {
                        const sp = getSpeakerDisplayName(s.speaker);
                        return `[${fmtTime(s.start)}] ${sp}: ${s.text}`;
                      });
                      copyWithFeedback(lines.join("\n"), "全文コピーしました");
                    }} style={{ ...btnPrimary, padding: "6px 12px", fontSize: 11 }}>📋 全文コピー</button>
                    {hasMultipleSpeakers && (
                      <button onClick={() => {
                        const lines = knownSpeakers.flatMap(sp => {
                          const segs = rawTranscript.filter(s => s.speaker === sp);
                          const name = getSpeakerDisplayName(sp);
                          return [`\n【${name}】(${segs.length}発言)`, ...segs.map(s => `  [${fmtTime(s.start)}] ${s.text}`)];
                        });
                        copyWithFeedback(lines.join("\n").trim(), "人別コピーしました");
                      }} style={{ ...btnPrimary, padding: "6px 12px", fontSize: 11 }}>👥 人別コピー</button>
                    )}
                  </div>
                </div>

                {/* ====== 時系列発言録（常に話者ラベル付き） ====== */}
                <div style={{ ...cardStyle, padding: 0, overflow: "hidden" }}>
                  <div style={{ maxHeight: 500, overflowY: "auto" }}>
                    {rawTranscript.map((seg, i) => {
                      const sp = seg.speaker || "?";
                      const col = getSpeakerColor(sp);
                      const displayName = getSpeakerDisplayName(sp);
                      const prevSpeaker = i > 0 ? (rawTranscript[i - 1].speaker || "?") : null;
                      const speakerChanged = sp !== prevSpeaker;
                      return (
                        <div key={i} className="hovRow" style={{
                          display: "flex", borderBottom: `1px solid ${C.cardBd}`, alignItems: "flex-start",
                          borderTop: speakerChanged && i > 0 ? `2px solid ${col}30` : "none"
                        }}>
                          <div style={{ width: 50, minWidth: 50, padding: "6px 8px", fontSize: 10, color: C.textDim, fontFamily: "monospace", textAlign: "right" }}>
                            {fmtTime(seg.start)}
                          </div>
                          <div style={{
                            width: 44, minWidth: 44, padding: "5px 4px", textAlign: "center",
                            fontSize: 11, fontWeight: 700, color: col,
                            background: speakerChanged ? `${col}12` : "transparent",
                            borderRadius: 4
                          }}>
                            {displayName}
                          </div>
                          <div style={{ flex: 1, padding: "6px 12px", fontSize: 13, lineHeight: 1.6 }}>
                            {seg.text}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {history.length > 0 && (
        <div style={{ marginTop: 32 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 12, color: C.textSub }}>解析履歴</h3>
          {history.slice(0, 5).map((h, i) => (
            <div key={i} className="hovRow" onClick={() => setParsed(h)} style={{ ...cardStyle, padding: "12px 16px", marginBottom: 6, cursor: "pointer", transition: "background .15s" }}>
              <div style={{ fontSize: 13, fontWeight: 500 }}>{h.basicInfo?.title || "無題"}</div>
              <div style={{ fontSize: 11, color: C.textDim }}>{h.basicInfo?.date} — {(h.basicInfo?.participants || []).join(", ")}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================
// P2-1: ToDo リスト
// ============================================================
function TodoPage({ tasks, setTasks, members }) {
  const [filter, setFilter] = useState("all");
  const [sortBy, setSortBy] = useState("deadline");
  const [assigneeFilter, setAssigneeFilter] = useState("all");
  const [editingId, setEditingId] = useState(null);
  const [commentingId, setCommentingId] = useState(null);
  const [commentText, setCommentText] = useState("");
  const [viewMode, setViewMode] = useState("list"); // list | kanban
  const assignees = [...new Set(tasks.map(t => t.assignee).filter(Boolean))];

  // ステータス定義（B-4-1: 4段階）
  const STATUS_DEF = {
    pending: { label: "未着手", color: C.textDim, icon: "⬜", bg: "#f5f5f5" },
    inProgress: { label: "着手中", color: C.info, icon: "🔵", bg: "#e3f2fd" },
    review: { label: "レビュー", color: C.purple, icon: "🟣", bg: "#f3e5f5" },
    completed: { label: "完了", color: C.success, icon: "✅", bg: "#e8f5e9" },
  };
  const STATUS_ORDER = ["pending", "inProgress", "review", "completed"];
  const nextStatus = (s) => { const i = STATUS_ORDER.indexOf(s); return STATUS_ORDER[Math.min(i + 1, STATUS_ORDER.length - 1)]; };

  const filtered = useMemo(() => {
    let t = [...tasks];
    if (filter !== "all") t = t.filter(x => x.status === filter);
    if (assigneeFilter !== "all") t = t.filter(x => x.assignee === assigneeFilter);
    t.sort((a, b) => {
      if (sortBy === "deadline") return (a.deadline || "9999") < (b.deadline || "9999") ? -1 : 1;
      if (sortBy === "priority") { const o = { "高": 0, "中": 1, "低": 2 }; return (o[a.priority] ?? 1) - (o[b.priority] ?? 1); }
      if (sortBy === "assignee") return (a.assignee || "").localeCompare(b.assignee || "");
      if (sortBy === "status") return STATUS_ORDER.indexOf(a.status || "pending") - STATUS_ORDER.indexOf(b.status || "pending");
      return 0;
    });
    return t;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, filter, sortBy, assigneeFilter]);

  const cycleStatus = (id) => setTasks(prev => prev.map(t => t.id === id ? { ...t, status: nextStatus(t.status || "pending") } : t));
  const updateTask = (id, f, v) => setTasks(prev => prev.map(t => t.id === id ? { ...t, [f]: v } : t));
  const addComment = (id) => {
    if (!commentText.trim()) return;
    setTasks(prev => prev.map(t => t.id === id ? { ...t, comments: [...(t.comments || []), { text: commentText.trim(), ts: new Date().toISOString() }] } : t));
    setCommentText(""); setCommentingId(null);
  };
  const addTask = () => { const id = Date.now(); setTasks(prev => [...prev, { id, task: "", name: "", assignee: "", deadline: nextWeek(), priority: "中", status: "pending", startDate: today(), estimatedDays: 3, sourceText: "手動追加", comments: [] }]); setEditingId(id); };

  // B-4-2: 期限統計
  const todayStr = today();
  const overdueTasks = tasks.filter(t => t.deadline && t.deadline < todayStr && t.status !== "completed");
  const dueTodayTasks = tasks.filter(t => t.deadline === todayStr && t.status !== "completed");
  const completedCount = tasks.filter(t => t.status === "completed").length;
  const rate = tasks.length > 0 ? Math.round((completedCount / tasks.length) * 100) : 0;

  // B-4-2: 残日数表示
  const daysLeft = (deadline) => {
    if (!deadline) return null;
    const d = diffDays(todayStr, deadline);
    if (d < 0) return { text: `${Math.abs(d)}日超過`, color: C.error };
    if (d === 0) return { text: "本日", color: C.warn };
    if (d <= 3) return { text: `あと${d}日`, color: C.warn };
    return { text: `あと${d}日`, color: C.textDim };
  };

  return (
    <div className="fi">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}><span style={{ color: C.primary }}>☑️</span> To Doリスト</h2>
        <div style={{ display: "flex", gap: 4, background: C.tableBg, borderRadius: 6, padding: 2 }}>
          {[["list", "📋 リスト"], ["kanban", "📊 カンバン"]].map(([v, label]) => (
            <button key={v} onClick={() => setViewMode(v)} style={{ padding: "4px 12px", borderRadius: 4, border: "none", background: viewMode === v ? C.card : "transparent", color: viewMode === v ? C.primary : C.textDim, fontSize: 11, fontWeight: viewMode === v ? 600 : 400, cursor: "pointer", boxShadow: viewMode === v ? "0 1px 3px rgba(0,0,0,0.08)" : "none" }}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* B-4-4: タスク完了率ダッシュボード */}
      <div className="kpi-grid-4" style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12, marginBottom: 20 }}>
        <div style={{ ...cardStyle, padding: "14px", textAlign: "center", borderLeft: `3px solid ${C.purple}` }}>
          <div style={{ fontSize: 22, fontWeight: 700, color: C.purple }}>{rate}%</div>
          <div style={{ fontSize: 10, color: C.textDim }}>完了率</div>
          <div style={{ height: 4, borderRadius: 2, background: "#eee", marginTop: 6, overflow: "hidden" }}><div style={{ height: "100%", width: `${rate}%`, background: C.success, borderRadius: 2 }} /></div>
        </div>
        <div style={{ ...cardStyle, padding: "14px", textAlign: "center", borderLeft: `3px solid ${C.error}` }}>
          <div style={{ fontSize: 22, fontWeight: 700, color: overdueTasks.length > 0 ? C.error : C.textDim }}>{overdueTasks.length}</div>
          <div style={{ fontSize: 10, color: C.textDim }}>期限超過</div>
        </div>
        <div style={{ ...cardStyle, padding: "14px", textAlign: "center", borderLeft: `3px solid ${C.warn}` }}>
          <div style={{ fontSize: 22, fontWeight: 700, color: dueTodayTasks.length > 0 ? C.warn : C.textDim }}>{dueTodayTasks.length}</div>
          <div style={{ fontSize: 10, color: C.textDim }}>本日期限</div>
        </div>
        <div style={{ ...cardStyle, padding: "14px", textAlign: "center", borderLeft: `3px solid ${C.success}` }}>
          <div style={{ fontSize: 22, fontWeight: 700, color: C.success }}>{completedCount}/{tasks.length}</div>
          <div style={{ fontSize: 10, color: C.textDim }}>完了/全体</div>
        </div>
      </div>

      {/* フィルター */}
      <div style={{ display: "flex", gap: 6, marginBottom: 16, flexWrap: "wrap", alignItems: "center" }}>
        {[["all", "すべて", null], ...STATUS_ORDER.map(k => [k, STATUS_DEF[k].label, STATUS_DEF[k].color])].map(([k, l, c]) => (
          <button key={k} onClick={() => setFilter(k)} style={{ ...btnGhost, fontSize: 11, padding: "5px 10px", background: filter === k ? `${c || C.primary}20` : "transparent", color: filter === k ? (c || C.primary) : C.textSub, borderColor: filter === k ? `${c || C.primary}40` : C.cardBd }}>
            {STATUS_DEF[k]?.icon || "📋"} {l}
            {k !== "all" && <span style={{ marginLeft: 4, fontSize: 10, opacity: 0.7 }}>({tasks.filter(t => (t.status || "pending") === k).length})</span>}
          </button>
        ))}
        <span style={{ width: 1, height: 24, background: C.cardBd }} />
        <select value={sortBy} onChange={e => setSortBy(e.target.value)} style={{ ...inputSm, width: "auto" }}>
          <option value="deadline">期限順</option><option value="priority">優先度順</option><option value="assignee">担当者順</option><option value="status">ステータス順</option>
        </select>
        <select value={assigneeFilter} onChange={e => setAssigneeFilter(e.target.value)} style={{ ...inputSm, width: "auto" }}>
          <option value="all">全担当者</option>{assignees.map(a => <option key={a} value={a}>{a}</option>)}
        </select>
      </div>

      {/* #23 カンバンビュー / リストビュー */}
      {viewMode === "kanban" ? (
        <MobileKanban tasks={filtered} setTasks={setTasks} />
      ) : (
      /* タスクリスト */
      <div style={cardStyle}>
        <div style={{ display: "grid", gridTemplateColumns: "36px 1fr 100px 110px 60px 60px", gap: 0, fontSize: 10, color: C.textDim, fontWeight: 600, padding: "8px 12px", borderBottom: `1px solid ${C.cardBd}`, textTransform: "uppercase", letterSpacing: "0.5px" }}>
          <div>状態</div><div>タスク</div><div>担当者</div><div>期限</div><div>優先</div><div></div>
        </div>
        {filtered.map(t => {
          const s = STATUS_DEF[t.status || "pending"] || STATUS_DEF.pending;
          const dl = daysLeft(t.deadline);
          const isOverdue = t.deadline && t.deadline < todayStr && t.status !== "completed";
          return (
            <div key={t.id}>
              <div className="hovRow" style={{ display: "grid", gridTemplateColumns: "36px 1fr 100px 110px 60px 60px", gap: 4, padding: "8px 12px", borderBottom: commentingId === t.id ? "none" : `1px solid ${C.cardBd}`, alignItems: "center", background: isOverdue ? `${C.error}06` : "transparent" }}>
                <button onClick={() => cycleStatus(t.id)} title={`${s.label} → 次のステータスへ`} style={{ background: s.bg, border: `1px solid ${s.color}40`, borderRadius: 6, width: 28, height: 28, cursor: "pointer", fontSize: 12, display: "flex", alignItems: "center", justifyContent: "center" }}>
                  {s.icon}
                </button>
                {editingId === t.id ? (
                  <input value={t.task} onChange={e => updateTask(t.id, "task", e.target.value)} onBlur={() => setEditingId(null)} autoFocus style={{ ...inputSm, fontWeight: 500 }} />
                ) : (
                  <div onClick={() => setEditingId(t.id)} style={{ fontSize: 13, cursor: "pointer", textDecoration: t.status === "completed" ? "line-through" : "none", opacity: t.status === "completed" ? 0.5 : 1 }}>
                    {t.task || "(クリックして入力)"}
                    {(t.comments?.length > 0) && <span style={{ marginLeft: 6, fontSize: 10, color: C.info }}>💬{t.comments.length}</span>}
                  </div>
                )}
                <select value={t.assignee || ""} onChange={e => updateTask(t.id, "assignee", e.target.value)} style={{ ...inputSm, width: "100%", fontSize: 11 }}>
                  <option value="">未割当</option>{members.map(m => <option key={m.id} value={cleanName(m.name).split(" ")[0]}>{m.name}</option>)}
                </select>
                <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                  <input type="date" value={t.deadline || ""} onChange={e => updateTask(t.id, "deadline", e.target.value)} style={{ ...inputSm, width: "100%", colorScheme: "light", color: isOverdue ? C.error : C.textSub, fontSize: 11 }} />
                  {dl && <span style={{ fontSize: 9, color: dl.color, fontWeight: 600 }}>{dl.text}</span>}
                </div>
                <select value={t.priority || "中"} onChange={e => updateTask(t.id, "priority", e.target.value)} style={{ ...inputSm, width: "100%", color: t.priority === "高" ? C.error : t.priority === "低" ? C.success : C.warn, fontSize: 11 }}>
                  <option value="高">🔴 高</option><option value="中">🟡 中</option><option value="低">🟢 低</option>
                </select>
                <div style={{ display: "flex", gap: 4, justifyContent: "center" }}>
                  <button onClick={() => setCommentingId(commentingId === t.id ? null : t.id)} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 12, opacity: 0.5 }} title="コメント">💬</button>
                  <button onClick={() => setTasks(prev => prev.filter(x => x.id !== t.id))} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 12, opacity: 0.3 }} title="削除">🗑</button>
                </div>
              </div>
              {/* B-4-3: コメント欄 */}
              {commentingId === t.id && (
                <div style={{ padding: "8px 12px 12px 48px", background: "#fafafa", borderBottom: `1px solid ${C.cardBd}` }}>
                  {(t.comments || []).map((c, ci) => (
                    <div key={ci} style={{ fontSize: 11, color: C.textSub, padding: "3px 0", borderBottom: ci < (t.comments || []).length - 1 ? `1px dashed ${C.cardBd}` : "none" }}>
                      <span style={{ fontSize: 9, color: C.textDim }}>{new Date(c.ts).toLocaleString("ja-JP", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span> {c.text}
                    </div>
                  ))}
                  <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                    <input value={commentText} onChange={e => setCommentText(e.target.value)} onKeyDown={e => e.key === "Enter" && addComment(t.id)} placeholder="コメントを入力..." style={{ ...inputSm, flex: 1 }} />
                    <button onClick={() => addComment(t.id)} style={{ ...btnGhost, fontSize: 11, padding: "4px 10px" }}>追加</button>
                  </div>
                  <div style={{ display: "flex", gap: 4, marginTop: 4 }}>
                    {["対応しました", "確認待ち", "要相談"].map(q => (
                      <button key={q} onClick={() => { setCommentText(q); }} style={{ background: "#eee", border: "none", borderRadius: 4, padding: "2px 8px", fontSize: 10, cursor: "pointer", color: C.textSub }}>{q}</button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {filtered.length === 0 && <div style={{ padding: 24, textAlign: "center", color: C.textDim, fontSize: 13 }}>タスクがありません</div>}
      </div>
      )}
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button onClick={addTask} style={btnPrimary}>＋ タスク追加</button>
        <button onClick={() => copyClip(tasks.filter(t => t.status !== "completed").map(t => `${STATUS_DEF[t.status || "pending"]?.icon || "⬜"} ${t.task} (${t.assignee || "未割当"}, ${t.deadline || "期限なし"})`).join("\n"))} style={btnGhost}>📋 コピー</button>
      </div>
    </div>
  );
}

// ============================================================
// P2-2: 実行スケジュール
// ============================================================
function SchedulePage({ tasks }) {
  const pending = tasks.filter(t => t.status === "pending");
  const completed = tasks.filter(t => t.status === "completed");
  const total = tasks.length;
  const rate = total > 0 ? Math.round((completed.length / total) * 100) : 0;
  const latest = tasks.filter(t => t.deadline).sort((a, b) => b.deadline.localeCompare(a.deadline))[0]?.deadline || "-";
  const bottleneck = [...pending].sort((a, b) => { const o = { "高": 0, "中": 1, "低": 2 }; return (o[a.priority] ?? 1) - (o[b.priority] ?? 1); })[0];
  const noDeadline = tasks.filter(t => !t.deadline);
  const allDates = tasks.filter(t => t.startDate || t.deadline).flatMap(t => [t.startDate, t.deadline].filter(Boolean));
  const minDate = allDates.length > 0 ? allDates.sort()[0] : today();
  const maxDate = allDates.length > 0 ? allDates.sort().pop() : nextWeek();
  const totalDays = Math.max(diffDays(minDate, maxDate), 7);
  const todayStr = today();
  const assignees = [...new Set(tasks.map(t => t.assignee).filter(Boolean))];

  return (
    <div className="fi">
      <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 20 }}><span style={{ color: C.primary }}>📊</span> 実行スケジュール</h2>
      <div className="kpi-grid-5" style={{ display: "grid", gridTemplateColumns: "repeat(5,1fr)", gap: 12, marginBottom: 24 }}>
        <KPICard label="完了予定日" value={latest} color={C.success} />
        <KPICard label="残タスク数" value={`${pending.length}件`} color={C.warn} />
        <KPICard label="完了済み" value={`${completed.length}件`} color={C.success} />
        <KPICard label="ボトルネック" value={bottleneck?.task?.slice(0, 12) || "-"} color={C.error} small />
        <KPICard label="進捗率" value={`${rate}%`} color={C.purple} />
      </div>
      <div style={cardStyle}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 16 }}>ガントチャート</div>
        <div style={{ overflowX: "auto" }}>
          {/* 日付ヘッダー: 画面幅いっぱいに均等配置 */}
          <div style={{ display: "grid", gridTemplateColumns: `100px 1fr`, marginBottom: 4 }}>
            <div />
            <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(totalDays + 1, 60)}, 1fr)` }}>
              {Array.from({ length: Math.min(totalDays + 1, 60) }, (_, i) => {
                const d = new Date(minDate); d.setDate(d.getDate() + i);
                const ds = d.toISOString().split("T")[0];
                const isToday = ds === todayStr;
                const isMonday = d.getDay() === 1;
                const showMonth = i === 0 || d.getDate() === 1;
                return <div key={i} style={{ fontSize: 10, color: isToday ? C.primary : d.getDay() === 0 ? C.error : d.getDay() === 6 ? C.info : C.textDim, textAlign: "center", fontWeight: isToday ? 700 : 400, borderBottom: isToday ? `2px solid ${C.primary}` : isMonday ? `1px solid ${C.cardBd}` : "none", paddingBottom: 2, lineHeight: "14px" }}>
                  {showMonth && <div style={{ fontSize: 8, color: C.textDim }}>{d.getMonth() + 1}月</div>}
                  <div>{d.getDate()}</div>
                </div>;
              })}
            </div>
          </div>
          {/* タスクバー: 1タスク1行で表示（重なり解消） */}
          {tasks.filter(t => t.startDate || t.deadline).map(t => {
            const start = diffDays(minDate, t.startDate || t.deadline);
            const dur = t.estimatedDays || diffDays(t.startDate || t.deadline, t.deadline || t.startDate) || 1;
            const left = Math.max(0, (start / totalDays) * 100);
            const width = Math.max(5, (dur / totalDays) * 100);
            const color = t.priority === "高" ? C.error : t.priority === "中" ? C.warn : C.success;
            return (
              <div key={t.id} style={{ display: "grid", gridTemplateColumns: "100px 1fr", alignItems: "center", marginBottom: 3 }}>
                <div style={{ fontSize: 11, color: C.textSub, paddingRight: 8, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={`${t.assignee || "未割当"}`}>{t.assignee || "未割当"}</div>
                <div style={{ position: "relative", height: 26, background: `${C.cardBd}30`, borderRadius: 4 }}>
                  <div title={`${t.task}\n${t.startDate || "?"}→${t.deadline || "?"}\n担当: ${t.assignee || "-"}`} style={{ position: "absolute", left: `${left}%`, width: `${width}%`, height: 20, top: 3, borderRadius: 4, background: `${color}20`, border: `1px solid ${color}60`, fontSize: 10, color: color, paddingLeft: 6, overflow: "hidden", whiteSpace: "nowrap", lineHeight: "20px", fontWeight: 600, cursor: "default" }}>{t.task?.slice(0, 25)}</div>
                  {(() => { const p = (diffDays(minDate, todayStr) / totalDays) * 100; return p >= 0 && p <= 100 ? <div style={{ position: "absolute", left: `${p}%`, top: 0, bottom: 0, width: 2, background: C.error, opacity: 0.6, zIndex: 1 }} /> : null; })()}
                </div>
              </div>
            );
          })}
        </div>
        {noDeadline.length > 0 && (
          <div style={{ marginTop: 16, padding: "10px 14px", borderRadius: 8, background: `${C.warn}10`, border: `1px solid ${C.warn}25` }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: C.warn, marginBottom: 4 }}>⚠️ 期限未設定 ({noDeadline.length}件)</div>
            {noDeadline.map(t => <div key={t.id} style={{ fontSize: 12, color: C.textSub }}>{t.task} — {t.assignee || "未割当"}</div>)}
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================
// P2-3: 次回アジェンダ
// ============================================================
function AgendaPage({ items, setItems, parsed, tasks: _tasks, members }) {
  const { authFetch: apiFetch } = useAuth();
  const [template, setTemplate] = useState("");
  const [integrations, setIntegrations] = useState({ google: false, slack: false, teams: false });
  const loadTemplate = (key) => { if (!AGENDA_TEMPLATES[key]) return; setItems(AGENDA_TEMPLATES[key].items.map(i => ({ id: uid(), ...i, details: [], included: true }))); setTemplate(key); };
  const addItem = () => setItems(prev => [...prev, { id: uid(), topic: "", duration: "10", presenter: "", details: [], included: true }]);
  const toggleInclude = (id) => setItems(prev => prev.map(i => i.id === id ? { ...i, included: !i.included } : i));
  const updateItem = (id, f, v) => setItems(prev => prev.map(i => i.id === id ? { ...i, [f]: v } : i));
  const totalMin = items.filter(i => i.included).reduce((s, i) => s + (parseInt(i.duration) || 0), 0);

  // 連携設定を読み込み
  useEffect(() => {
    apiFetch(`${API_BASE}/api/settings`).then(r => r.json()).then(data => {
      setIntegrations({
        google: !!(data.googleClientId && data.googleClientSecret),
        slack: !!data.slackWebhookUrl,
        teams: !!data.teamsWebhookUrl,
      });
    }).catch(() => { /* silent */ });
  }, [apiFetch]);

  const exportAgenda = () => {
    const lines = [`【${parsed?.basicInfo?.title || "次回会議"} アジェンダ】`, "", "■ 会議情報", `日時：（設定してください）`, `場所：（設定してください）`, `参加者：${(parsed?.basicInfo?.participants || members.map(m => m.name.split(" ")[0])).join("、")}`, "", `■ アジェンダ（合計 ${totalMin}分）`];
    items.filter(i => i.included).forEach((item, idx) => {
      lines.push(`${idx + 1}. ${item.topic}（${item.duration}分）- 担当: ${item.presenter || "-"}`);
      if (item.details) item.details.forEach(d => lines.push(`  ・${d.text}`));
    });
    copyClip(lines.join("\n"));
  };

  return (
    <div className="fi">
      <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 20 }}><span style={{ color: C.primary }}>📋</span> 次回アジェンダ作成</h2>
      <div style={{ display: "flex", gap: 8, marginBottom: 16, alignItems: "center" }}>
        <span style={{ fontSize: 12, color: C.textSub }}>テンプレート:</span>
        {Object.entries(AGENDA_TEMPLATES).map(([k, v]) => (
          <button key={k} onClick={() => loadTemplate(k)} style={{ ...btnGhost, background: template === k ? `${C.primary}20` : "transparent", color: template === k ? C.primary : C.textSub }}>{v.name}</button>
        ))}
        <button onClick={() => { setItems([]); setTemplate(""); }} style={btnGhost}>クリア</button>
      </div>
      <div style={{ fontSize: 13, color: C.textSub, marginBottom: 12 }}>合計: <strong style={{ color: C.text }}>{totalMin}分</strong></div>
      <div style={cardStyle}>
        {items.map((item, idx) => (
          <div key={item.id} style={{ padding: "14px 0", borderBottom: idx < items.length - 1 ? `1px solid ${C.cardBd}` : "none", opacity: item.included ? 1 : 0.35, display: "flex", gap: 12, alignItems: "flex-start" }}>
            <div style={{ fontSize: 16, color: C.textDim, paddingTop: 2 }}>⋮⋮</div>
            <input type="checkbox" checked={item.included} onChange={() => toggleInclude(item.id)} style={{ marginTop: 4, accentColor: C.primary }} />
            <div style={{ flex: 1 }}>
              <div style={{ display: "flex", gap: 8, marginBottom: 6, alignItems: "center" }}>
                <input value={item.topic} onChange={e => updateItem(item.id, "topic", e.target.value)} style={{ ...inputSm, flex: 1, fontWeight: 600 }} placeholder="議題名" />
                <div style={{ display: "flex", alignItems: "center", gap: 2, background: `${C.primary}08`, borderRadius: 6, padding: "2px 4px", border: `1px solid ${C.primary}20` }}>
                  <span style={{ fontSize: 10, color: C.textDim, whiteSpace: "nowrap" }}>⏱</span>
                  <input value={item.duration} onChange={e => updateItem(item.id, "duration", e.target.value)} style={{ ...inputSm, width: 36, textAlign: "center", border: "none", background: "transparent", padding: "2px" }} placeholder="10" />
                  <span style={{ fontSize: 10, color: C.textDim }}>分</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 2, background: `${C.info}08`, borderRadius: 6, padding: "2px 4px", border: `1px solid ${C.info}20` }}>
                  <span style={{ fontSize: 10, color: C.textDim, whiteSpace: "nowrap" }}>👤</span>
                  <input value={item.presenter || ""} onChange={e => updateItem(item.id, "presenter", e.target.value)} style={{ ...inputSm, width: 80, border: "none", background: "transparent", padding: "2px" }} placeholder="担当者" />
                </div>
              </div>
              {item.details?.map((d, di) => (
                <div key={d.id || di} style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 3, paddingLeft: 8 }}>
                  <span style={{ color: C.textDim, fontSize: 12 }}>・</span>
                  <span style={{ fontSize: 12, color: C.textSub }}>{d.text}</span>
                </div>
              ))}
            </div>
            <button onClick={() => setItems(prev => prev.filter(i => i.id !== item.id))} style={{ background: "none", border: "none", color: C.textDim, cursor: "pointer", fontSize: 16 }}>×</button>
          </div>
        ))}
        {items.length === 0 && <div style={{ padding: 24, textAlign: "center", color: C.textDim, fontSize: 13 }}>テンプレートを選択するか、議題を追加してください</div>}
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
        <button onClick={addItem} style={btnPrimary}>＋ 議題追加</button>
        <button onClick={exportAgenda} style={btnGhost}>📋 クリップボードコピー</button>
        <button onClick={async () => {
          try {
            const res = await apiFetch(`${API_BASE}/api/generate-ics`, {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                title: parsed?.basicInfo?.title || "次回会議",
                date: "", time: "10:00", duration: totalMin || 60,
                description: items.filter(i => i.included).map((i, idx) => `${idx + 1}. ${i.topic}`).join("\\n"),
                attendees: members.filter(m => m.email).map(m => ({ name: m.name, email: m.email })),
              }),
            });
            if (!res.ok) throw new Error("ICS生成失敗");
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a"); a.href = url; a.download = "meeting.ics"; a.click(); URL.revokeObjectURL(url);
          } catch (e) {
            const dt = new Date(); dt.setDate(dt.getDate() + 7); dt.setHours(10, 0, 0, 0);
            const end = new Date(dt.getTime() + (totalMin || 60) * 60000);
            const fmt = d => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
            const ics = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//MeetingOS//JA","BEGIN:VEVENT",
              `UID:${Date.now()}@meetingos`,`DTSTART:${fmt(dt)}`,`DTEND:${fmt(end)}`,
              `SUMMARY:${parsed?.basicInfo?.title || "次回会議"}`,
              `DESCRIPTION:${items.filter(i => i.included).map((i, idx) => `${idx + 1}. ${i.topic}`).join("\\n")}`,
              `DTSTAMP:${fmt(new Date())}`,"END:VEVENT","END:VCALENDAR"].join("\r\n");
            const blob = new Blob([ics], { type: "text/calendar" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a"); a.href = url; a.download = "meeting.ics"; a.click(); URL.revokeObjectURL(url);
          }
        }} style={btnGhost}>📅 カレンダーに登録(.ics)</button>

        {/* Googleカレンダー: 未連携時グレーアウト */}
        <button
          disabled={!integrations.google}
          title={integrations.google ? "Googleカレンダーにイベントを作成" : "⚙️ 設定ページでGoogle連携を設定してください"}
          onClick={async () => {
            if (!integrations.google) return;
            try {
              const res = await apiFetch(`${API_BASE}/api/calendar/create`, {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  title: parsed?.basicInfo?.title || "次回会議",
                  time: "10:00", duration: totalMin || 60,
                  description: items.filter(i => i.included).map((i, idx) => `${idx + 1}. ${i.topic}`).join("\n"),
                  attendees: members.filter(m => m.email).map(m => ({ name: m.name, email: m.email })),
                }),
              });
              const data = await res.json();
              if (data.success) {
                if (data.htmlLink) window.open(data.htmlLink, "_blank");
                modal.alert("✅ Googleカレンダーに登録しました");
              } else modal.alert("❌ " + (data.error || "登録失敗"));
            } catch { modal.alert("❌ Googleカレンダー連携でエラーが発生しました。設定ページで再連携してください。"); }
          }}
          style={{ ...btnGhost, opacity: integrations.google ? 1 : 0.4, cursor: integrations.google ? "pointer" : "not-allowed" }}
        >📆 Googleカレンダー{!integrations.google && <span style={{ fontSize: 9, marginLeft: 4, color: C.textDim }}>（未連携）</span>}</button>

        {/* Slack: 未連携時グレーアウト */}
        <button
          disabled={!integrations.slack}
          title={integrations.slack ? "Slackにアジェンダを送信" : "⚙️ 設定ページでSlack Webhook URLを設定してください"}
          onClick={async () => {
            if (!integrations.slack) return;
            try {
              const res = await apiFetch(`${API_BASE}/api/notify/slack`, {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  title: `次回会議アジェンダ: ${parsed?.basicInfo?.title || "会議"}`,
                  summary: `合計${totalMin}分のアジェンダ`,
                  todos: items.filter(i => i.included).map(i => ({ task: i.topic, assignee: i.presenter, deadline: "" })),
                  participants: parsed?.basicInfo?.participants || members.map(m => m.name),
                }),
              });
              const d = await res.json();
              if (d.success) modal.alert("✅ Slackにアジェンダを送信しました");
              else modal.alert("❌ 送信失敗: " + (d.error || ""));
            } catch (e) { modal.alert("❌ 送信失敗: " + e.message); }
          }}
          style={{ ...btnGhost, opacity: integrations.slack ? 1 : 0.4, cursor: integrations.slack ? "pointer" : "not-allowed" }}
        >💬 Slack{!integrations.slack && <span style={{ fontSize: 9, marginLeft: 4, color: C.textDim }}>（未連携）</span>}</button>

        {/* Teams: 未連携時グレーアウト */}
        <button
          disabled={!integrations.teams}
          title={integrations.teams ? "Teamsにアジェンダを送信" : "⚙️ 設定ページでTeams Webhook URLを設定してください"}
          onClick={async () => {
            if (!integrations.teams) return;
            try {
              const res = await apiFetch(`${API_BASE}/api/notify/teams`, {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  title: `次回会議アジェンダ: ${parsed?.basicInfo?.title || "会議"}`,
                  summary: `合計${totalMin}分のアジェンダ`,
                  todos: items.filter(i => i.included).map(i => ({ task: i.topic, assignee: i.presenter, deadline: "" })),
                  participants: parsed?.basicInfo?.participants || members.map(m => m.name),
                }),
              });
              const d = await res.json();
              if (d.success) modal.alert("✅ Teamsにアジェンダを送信しました");
              else modal.alert("❌ 送信失敗: " + (d.error || ""));
            } catch (e) { modal.alert("❌ 送信失敗: " + e.message); }
          }}
          style={{ ...btnGhost, opacity: integrations.teams ? 1 : 0.4, cursor: integrations.teams ? "pointer" : "not-allowed" }}
        >🟦 Teams{!integrations.teams && <span style={{ fontSize: 9, marginLeft: 4, color: C.textDim }}>（未連携）</span>}</button>

        {/* 連携ガイド: いずれも未連携の場合 */}
        {(!integrations.google && !integrations.slack && !integrations.teams) && (
          <div style={{ width: "100%", marginTop: 8, padding: "8px 12px", borderRadius: 6, background: `${C.info}08`, border: `1px solid ${C.info}15`, fontSize: 11, color: C.textSub }}>
            💡 外部連携を利用するには <strong>⚙️ 設定</strong> ページでGoogle / Slack / Teamsの接続情報を設定してください
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================
// B-1: 議事録アーカイブ＆全文検索
// ============================================================
function ArchivePage({ setParsed, setPage }) {
  const { authFetch: apiFetch } = useAuth();
  const [meetings, setMeetings] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [allTags, setAllTags] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selectedMeeting, setSelectedMeeting] = useState(null);
  const [editingTags, setEditingTags] = useState(null);
  const [tagInput, setTagInput] = useState("");

  // 一覧読み込み
  const loadMeetings = async (query, tag) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query) params.set("search", query);
      if (tag) params.set("tag", tag);
      params.set("limit", "50");
      const res = await apiFetch(`${API_BASE}/api/meetings?${params}`);
      if (res.ok) { const data = await res.json(); setMeetings(data.meetings || []); setTotalCount(data.total || 0); }
    } catch { /* silent */ } finally { setLoading(false); }
  };

  const loadTags = async () => {
    try { const res = await apiFetch(`${API_BASE}/api/tags`); if (res.ok) { const data = await res.json(); setAllTags(data.tags || []); } } catch { /* silent */ }
  };

  useEffect(() => { loadMeetings("", ""); loadTags(); }, []); // eslint-disable-line

  const handleSearch = (e) => { e?.preventDefault(); loadMeetings(searchQuery, tagFilter); };

  // #22 検索デバウンス: 入力300ms後に自動検索
  const debouncedQuery = useDebounce(searchQuery, 300);
  useEffect(() => { if (debouncedQuery !== undefined) loadMeetings(debouncedQuery, tagFilter); }, [debouncedQuery]); // eslint-disable-line

  const deleteMeeting = async (id) => {
    if (!await modal.confirm("この議事録を削除しますか？", "削除確認", { danger: true, confirmText: "削除" })) return;
    try { await apiFetch(`${API_BASE}/api/meetings/${id}`, { method: "DELETE" }); loadMeetings(searchQuery, tagFilter); setSelectedMeeting(null); } catch { /* silent */ }
  };

  const addTag = async (meetingId) => {
    if (!tagInput.trim()) return;
    const m = meetings.find(m => m.id === meetingId);
    const newTags = [...new Set([...(m?.tags || []), tagInput.trim()])];
    try { await apiFetch(`${API_BASE}/api/meetings/${meetingId}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tags: newTags }) }); } catch { /* silent */ }
    setTagInput(""); setEditingTags(null); loadMeetings(searchQuery, tagFilter); loadTags();
  };

  const loadToInput = (meeting) => {
    if (meeting.minutesJson) { setParsed(meeting.minutesJson); setPage("input"); }
  };

  return (
    <div className="fi">
      <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 20 }}><span style={{ color: C.primary }}>📚</span> 議事録アーカイブ</h2>

      {/* 検索バー */}
      <form onSubmit={handleSearch} style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
        <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="🔍 キーワード検索（タイトル・要約・内容）" style={{ ...inputStyle, flex: 1, minWidth: 200 }} />
        <select value={tagFilter} onChange={e => { setTagFilter(e.target.value); setTimeout(() => loadMeetings(searchQuery, e.target.value), 0); }} style={{ ...inputSm, width: "auto" }}>
          <option value="">全てのタグ</option>{allTags.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <button type="submit" style={btnPrimary}>検索</button>
      </form>

      {/* 統計 */}
      <div style={{ fontSize: 12, color: C.textDim, marginBottom: 12 }}>
        {loading ? "読み込み中..." : `${totalCount}件の議事録`}
        {searchQuery && <span> — 「{searchQuery}」で検索</span>}
      </div>

      {/* 一覧テーブル */}
      <div style={cardStyle}>
        <div style={{ display: "grid", gridTemplateColumns: "120px 1fr 150px 80px 60px 80px", gap: 0, fontSize: 10, color: C.textDim, fontWeight: 600, padding: "8px 12px", borderBottom: `1px solid ${C.cardBd}`, textTransform: "uppercase", letterSpacing: "0.5px" }}>
          <div>日付</div><div>タイトル</div><div>参加者</div><div>ToDo</div><div>タグ</div><div></div>
        </div>
        {meetings.map(m => (
          <div key={m.id} className="hovRow" style={{ display: "grid", gridTemplateColumns: "120px 1fr 150px 80px 60px 80px", gap: 4, padding: "10px 12px", borderBottom: `1px solid ${C.cardBd}`, alignItems: "center", cursor: "pointer", background: selectedMeeting?.id === m.id ? `${C.primary}08` : "transparent" }}
            onClick={() => setSelectedMeeting(selectedMeeting?.id === m.id ? null : m)}>
            <div style={{ fontSize: 12, color: C.textSub }}>{m.date || "-"}</div>
            <div style={{ fontSize: 13, fontWeight: 500, color: C.text }}>{m.title || "無題"}</div>
            <div style={{ fontSize: 11, color: C.textDim, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{(m.participants || []).join("、")}</div>
            <div style={{ fontSize: 12, color: C.textSub }}>{m.minutesJson?.todos?.length || 0}件</div>
            <div style={{ display: "flex", gap: 2, flexWrap: "wrap" }}>
              {(m.tags || []).slice(0, 2).map(t => <span key={t} style={{ fontSize: 9, padding: "1px 5px", borderRadius: 3, background: `${C.info}15`, color: C.info }}>{t}</span>)}
            </div>
            <div style={{ display: "flex", gap: 4 }}>
              <button onClick={e => { e.stopPropagation(); loadToInput(m); }} style={{ ...btnGhost, fontSize: 10, padding: "3px 8px" }} title="入力画面に読み込み">📝</button>
              <button onClick={e => { e.stopPropagation(); deleteMeeting(m.id); }} style={{ ...btnGhost, fontSize: 10, padding: "3px 8px", color: C.error, borderColor: `${C.error}30` }} title="削除">🗑</button>
            </div>
          </div>
        ))}
        {meetings.length === 0 && (
          <div style={{ padding: 24, textAlign: "center", color: C.textDim, fontSize: 13 }}>
            {loading ? <SkeletonTable rows={5} /> : "議事録がありません。AI解析を実行すると自動的にアーカイブされます。"}
          </div>
        )}
      </div>

      {/* 選択した議事録のプレビュー */}
      {selectedMeeting && (
        <div style={{ ...cardStyle, marginTop: 16, padding: "20px 24px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <h3 style={{ fontSize: 15, fontWeight: 700, color: C.text, margin: 0 }}>{selectedMeeting.title}</h3>
            <div style={{ display: "flex", gap: 6 }}>
              {editingTags === selectedMeeting.id ? (
                <div style={{ display: "flex", gap: 4 }}>
                  <input value={tagInput} onChange={e => setTagInput(e.target.value)} onKeyDown={e => e.key === "Enter" && addTag(selectedMeeting.id)} placeholder="タグ名" style={{ ...inputSm, width: 100 }} />
                  <button onClick={() => addTag(selectedMeeting.id)} style={{ ...btnGhost, fontSize: 10, padding: "2px 8px" }}>追加</button>
                  <button onClick={() => setEditingTags(null)} style={{ ...btnGhost, fontSize: 10, padding: "2px 6px" }}>×</button>
                </div>
              ) : (
                <button onClick={() => setEditingTags(selectedMeeting.id)} style={{ ...btnGhost, fontSize: 10, padding: "3px 8px" }}>🏷️ タグ追加</button>
              )}
              <button onClick={() => loadToInput(selectedMeeting)} style={{ ...btnPrimary, fontSize: 11, padding: "4px 12px" }}>📝 入力画面に読み込み</button>
              <button onClick={async () => {
                try {
                  const res = await apiFetch(`${API_BASE}/api/meetings/${selectedMeeting.id}/share`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: "7d" }) });
                  const data = await res.json();
                  if (data.token) {
                    const url = `${window.location.origin}/shared/${data.token}`;
                    if (navigator.clipboard) await navigator.clipboard.writeText(url);
                    modal.alert(`共有リンクをコピーしました（7日間有効）\n${url}`, "✅ 成功");
                  }
                } catch { modal.alert("❌ 共有リンクの生成に失敗しました"); }
              }} style={{ ...btnGhost, fontSize: 11, padding: "4px 12px" }}>🔗 共有リンク</button>
              <button onClick={() => window.print()} style={{ ...btnGhost, fontSize: 11, padding: "4px 12px" }} className="no-print" aria-label="この議事録を印刷">🖨️ 印刷</button>
            </div>
          </div>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
            <span style={{ fontSize: 12, color: C.textDim }}>📅 {selectedMeeting.date}</span>
            <span style={{ fontSize: 12, color: C.textDim }}>👥 {(selectedMeeting.participants || []).join("、")}</span>
            {(selectedMeeting.tags || []).map(t => <span key={t} style={{ fontSize: 10, padding: "2px 8px", borderRadius: 4, background: `${C.info}15`, color: C.info }}>{t}</span>)}
          </div>
          {selectedMeeting.summary && (
            <div style={{ fontSize: 13, lineHeight: 1.7, color: C.textSub, padding: "12px 0", borderTop: `1px solid ${C.cardBd}` }}>
              {selectedMeeting.summary}
              <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8, fontSize: 11, color: C.textDim }}>
                AI要約の精度: <AIFeedbackButton meetingId={selectedMeeting.id} field="summary" original={selectedMeeting.summary} />
              </div>
            </div>
          )}
          {selectedMeeting.minutesJson?.decisions?.length > 0 && (
            <div style={{ paddingTop: 12, borderTop: `1px solid ${C.cardBd}` }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: C.primary, marginBottom: 6 }}>決定事項</div>
              {selectedMeeting.minutesJson.decisions.map((d, i) => <div key={i} style={{ fontSize: 12, color: C.text, padding: "2px 0" }}>• {d.content}</div>)}
            </div>
          )}
          {selectedMeeting.minutesJson?.todos?.length > 0 && (
            <div style={{ paddingTop: 12, borderTop: `1px solid ${C.cardBd}` }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: C.warn, marginBottom: 6 }}>ToDo ({selectedMeeting.minutesJson.todos.length}件)</div>
              {selectedMeeting.minutesJson.todos.map((t, i) => <div key={i} style={{ fontSize: 12, color: C.text, padding: "2px 0" }}>• {t.task} → {t.assignee || "未割当"} ({t.deadline || "期限なし"})</div>)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================
// メンバー管理
// ============================================================
function MembersPage({ members, setMembers }) {
  const addMember = () => setMembers(prev => [...prev, { id: `member_${uid()}`, name: "", nameKana: "", department: "", role: "", isExternal: false }]);
  const update = (id, f, v) => setMembers(prev => prev.map(m => m.id === id ? { ...m, [f]: v } : m));
  const remove = (id) => setMembers(prev => prev.filter(m => m.id !== id));
  const confirmAutoAdded = (id) => setMembers(prev => prev.map(m => m.id === id ? { ...m, autoAdded: false } : m));
  const confirmAll = () => setMembers(prev => prev.map(m => m.autoAdded ? { ...m, autoAdded: false } : m));
  const autoAddedCount = members.filter(m => m.autoAdded).length;
  return (
    <div className="fi">
      <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 20 }}><span style={{ color: C.primary }}>👥</span> メンバー管理</h2>

      {/* 自動追加メンバー通知 */}
      {autoAddedCount > 0 && (
        <div style={{ marginBottom: 16, padding: "12px 16px", borderRadius: 10, background: `${C.success}10`, border: `1px solid ${C.success}30`, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontSize: 12, color: C.success }}>🔄 議事録から{autoAddedCount}名の新しいメンバーが自動追加されました。部門・ロールを設定してください。</span>
          <button onClick={confirmAll} style={{ ...btnGhost, fontSize: 11, padding: "4px 12px", borderColor: `${C.success}40`, color: C.success }}>✓ 全て確認済み</button>
        </div>
      )}

      <div style={cardStyle}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 120px 160px 100px 100px 70px 36px", gap: 0, fontSize: 10, color: C.textDim, fontWeight: 600, padding: "8px 12px", borderBottom: `1px solid ${C.cardBd}`, textTransform: "uppercase", letterSpacing: "0.5px" }}>
          <div>名前</div><div>カナ</div><div>メール</div><div>部門</div><div>ロール</div><div>外部</div><div></div>
        </div>
        {members.map(m => (
          <div key={m.id} style={{ display: "grid", gridTemplateColumns: "1fr 120px 160px 100px 100px 70px 36px", gap: 4, padding: "8px 12px", borderBottom: `1px solid ${C.cardBd}`, alignItems: "center", background: m.autoAdded ? `${C.success}08` : "transparent" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input value={m.name} onChange={e => update(m.id, "name", e.target.value)} style={inputSm} placeholder="氏名" />
              {m.autoAdded && <span onClick={() => confirmAutoAdded(m.id)} title="議事録から自動追加（クリックで確認）" style={{ cursor: "pointer", fontSize: 10, color: C.success, background: `${C.success}20`, padding: "1px 6px", borderRadius: 4, whiteSpace: "nowrap" }}>NEW</span>}
            </div>
            <input value={m.nameKana || ""} onChange={e => update(m.id, "nameKana", e.target.value)} style={{ ...inputSm, fontSize: 11 }} placeholder="カナ" />
            <input value={m.email || ""} onChange={e => update(m.id, "email", e.target.value)} style={{ ...inputSm, fontSize: 11 }} placeholder="email@example.com" type="email" />
            <input value={m.department || ""} onChange={e => update(m.id, "department", e.target.value)} style={{ ...inputSm, fontSize: 11 }} placeholder="部門" />
            <input value={m.role || ""} onChange={e => update(m.id, "role", e.target.value)} style={{ ...inputSm, fontSize: 11 }} placeholder="ロール" />
            <label style={{ fontSize: 11, color: C.textSub, display: "flex", alignItems: "center", gap: 4 }}>
              <input type="checkbox" checked={m.isExternal} onChange={e => update(m.id, "isExternal", e.target.checked)} style={{ accentColor: C.primary }} />外部
            </label>
            <button onClick={() => remove(m.id)} style={{ background: "none", border: "none", color: C.error, cursor: "pointer", fontSize: 14 }}>×</button>
          </div>
        ))}
      </div>
      <button onClick={addMember} style={{ ...btnPrimary, marginTop: 12 }}>＋ メンバー追加</button>
    </div>
  );
}

// ============================================================
// Shared Components
// ============================================================
// ============================================================
// 設定ページ (B-3-3, B-3-4, B-5-5)
// ============================================================
function SettingsPage({ members, tasks, history }) {
  const { authFetch: apiFetch } = useAuth();
  const [settings, setSettings] = useState({ slackWebhookUrl: "", teamsWebhookUrl: "" });
  const [migrateResult, setMigrateResult] = useState(null);
  const [loading, setLoading] = useState(false);

  // 設定読み込み
  useEffect(() => {
    apiFetch(`${API_BASE}/api/settings`).then(r => r.json()).then(data => {
      if (data.slackWebhookUrl || data.teamsWebhookUrl) setSettings(prev => ({ ...prev, ...data }));
    }).catch(() => { /* silent */ });
  }, [apiFetch]);

  const saveSettings = async () => {
    setLoading(true);
    try {
      await apiFetch(`${API_BASE}/api/settings`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) });
      modal.alert("✅ 設定を保存しました");
    } catch { modal.alert("❌ 保存に失敗しました"); }
    setLoading(false);
  };

  // B-5-5: localStorage → DB マイグレーション
  const runMigration = async () => {
    if (!await modal.confirm("localStorageのデータをサーバーDBに移行します。\n既存のDBデータは上書きされません。実行しますか？", "データ移行")) return;
    setLoading(true);
    try {
      const res = await apiFetch(`${API_BASE}/api/migrate`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ members, tasks, history }),
      });
      const data = await res.json();
      setMigrateResult(data);
    } catch (e) { setMigrateResult({ error: e.message }); }
    setLoading(false);
  };

  // DB Export
  const exportDB = async () => {
    try {
      const res = await apiFetch(`${API_BASE}/api/db/export`);
      const data = await res.json();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = `meetingos-backup-${new Date().toISOString().split("T")[0]}.json`; a.click();
      URL.revokeObjectURL(url);
    } catch { modal.alert("❌ エクスポートに失敗しました"); }
  };

  // DB Import
  const importDB = () => {
    const input = document.createElement("input"); input.type = "file"; input.accept = ".json";
    input.onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      const text = await file.text();
      try {
        const data = JSON.parse(text);
        if (!await modal.confirm(`${data.meetings?.length || 0}件の議事録、${data.tasks?.length || 0}件のタスク、${data.members?.length || 0}件のメンバーをインポートしますか？`, "DBインポート")) return;
        const res = await apiFetch(`${API_BASE}/api/db/import`, { method: "POST", headers: { "Content-Type": "application/json" }, body: text });
        const result = await res.json();
        modal.alert(`インポート完了: 議事録${result.imported.meetings}件、タスク${result.imported.tasks}件、メンバー${result.imported.members}件`, "✅ 成功");
      } catch { modal.alert("❌ JSONの解析に失敗しました"); }
    };
    input.click();
  };

  return (
    <div className="fi">
      <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 20 }}><span style={{ color: C.primary }}>⚙️</span> 設定</h2>

      {/* Webhook設定 */}
      <div style={{ ...cardStyle, padding: "20px 24px", marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 16 }}>📡 通知連携</div>
        <div style={{ marginBottom: 12 }}>
          <label style={{ fontSize: 12, fontWeight: 600, color: C.textSub, display: "block", marginBottom: 4 }}>Slack Webhook URL</label>
          <input value={settings.slackWebhookUrl || ""} onChange={e => setSettings(p => ({ ...p, slackWebhookUrl: e.target.value }))} placeholder="https://hooks.slack.com/services/..." style={{ ...inputStyle, width: "100%" }} />
          <div style={{ fontSize: 10, color: C.textDim, marginTop: 2 }}>Slack Appの「Incoming Webhooks」で取得できます</div>
        </div>
        <div style={{ marginBottom: 12 }}>
          <label style={{ fontSize: 12, fontWeight: 600, color: C.textSub, display: "block", marginBottom: 4 }}>Microsoft Teams Webhook URL</label>
          <input value={settings.teamsWebhookUrl || ""} onChange={e => setSettings(p => ({ ...p, teamsWebhookUrl: e.target.value }))} placeholder="https://outlook.office.com/webhook/..." style={{ ...inputStyle, width: "100%" }} />
          <div style={{ fontSize: 10, color: C.textDim, marginTop: 2 }}>Teamsチャネルの「コネクタ」→「Incoming Webhook」で取得</div>
        </div>
        <button onClick={saveSettings} disabled={loading} style={{ ...btnPrimary, opacity: loading ? 0.5 : 1 }}>💾 設定を保存</button>
      </div>

      {/* Googleカレンダー連携 (B-2-2) */}
      <div style={{ ...cardStyle, padding: "20px 24px", marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 16 }}>📅 Googleカレンダー連携</div>
        <div style={{ fontSize: 12, color: C.textSub, lineHeight: 1.7, marginBottom: 12 }}>
          Google Cloud ConsoleでOAuth 2.0クライアントIDを作成し、以下に設定してください。
        </div>
        <div style={{ marginBottom: 10 }}>
          <label style={{ fontSize: 12, fontWeight: 600, color: C.textSub, display: "block", marginBottom: 4 }}>Google Client ID</label>
          <input value={settings.googleClientId || ""} onChange={e => setSettings(p => ({ ...p, googleClientId: e.target.value }))} placeholder="xxxx.apps.googleusercontent.com" style={{ ...inputStyle, width: "100%" }} />
        </div>
        <div style={{ marginBottom: 12 }}>
          <label style={{ fontSize: 12, fontWeight: 600, color: C.textSub, display: "block", marginBottom: 4 }}>Google Client Secret</label>
          <input value={settings.googleClientSecret || ""} onChange={e => setSettings(p => ({ ...p, googleClientSecret: e.target.value }))} placeholder="GOCSPX-..." type="password" style={{ ...inputStyle, width: "100%" }} />
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button onClick={saveSettings} disabled={loading} style={{ ...btnPrimary, opacity: loading ? 0.5 : 1 }}>💾 保存</button>
          <button onClick={() => {
            if (!settings.googleClientId) { modal.alert("Client IDを先に設定してください", "⚠️ 設定が必要"); return; }
            window.open(`https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(settings.googleClientId)}&redirect_uri=${encodeURIComponent(window.location.origin + "/api/auth/google/callback")}&response_type=code&scope=https://www.googleapis.com/auth/calendar&access_type=offline&prompt=consent`, "_blank", "width=500,height=600");
          }} style={btnGhost}>🔗 Googleアカウント連携</button>
        </div>
        <div style={{ marginTop: 10, padding: "8px 12px", borderRadius: 6, background: `${C.info}08`, fontSize: 11, color: C.textDim, lineHeight: 1.6 }}>
          <strong>セットアップ手順:</strong><br />
          1. <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer" style={{ color: C.info }}>Google Cloud Console</a> → OAuth 2.0 クライアントID作成<br />
          2. リダイレクトURI: <code style={{ background: "#f0f0f0", padding: "1px 4px", borderRadius: 2 }}>{window.location.origin}/api/auth/google/callback</code><br />
          3. Calendar API を有効化<br />
          4. Client ID/Secret を上記に入力
        </div>
      </div>

      {/* データ管理 */}
      <div style={{ ...cardStyle, padding: "20px 24px", marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 16 }}>💾 データ管理</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
          <button onClick={runMigration} disabled={loading} style={{ ...btnPrimary, opacity: loading ? 0.5 : 1 }}>
            🔄 localStorageからDBに移行
          </button>
          <button onClick={exportDB} style={btnGhost}>📥 DBエクスポート</button>
          <button onClick={importDB} style={btnGhost}>📤 DBインポート</button>
          <button onClick={async () => {
            try {
              const res = await apiFetch(`${API_BASE}/api/export/tasks-csv`, { method: "POST" });
              const blob = await res.blob();
              const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `tasks-${new Date().toISOString().split("T")[0]}.csv`; a.click(); URL.revokeObjectURL(url);
            } catch { modal.alert("CSV出力に失敗しました"); }
          }} style={btnGhost}>📊 タスクCSV</button>
          <button onClick={async () => {
            try {
              const res = await apiFetch(`${API_BASE}/api/export/meetings-csv`, { method: "POST" });
              const blob = await res.blob();
              const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `meetings-${new Date().toISOString().split("T")[0]}.csv`; a.click(); URL.revokeObjectURL(url);
            } catch { modal.alert("CSV出力に失敗しました"); }
          }} style={btnGhost}>📊 議事録CSV</button>
        </div>
        {migrateResult && (
          <div style={{ padding: "10px 14px", borderRadius: 8, background: migrateResult.error ? `${C.error}10` : `${C.success}10`, fontSize: 12, color: migrateResult.error ? C.error : C.success }}>
            {migrateResult.error ? `❌ ${migrateResult.error}` : `✅ ${migrateResult.message}`}
          </div>
        )}
        <div style={{ marginTop: 12, fontSize: 11, color: C.textDim }}>
          現在のlocalStorage: メンバー {members.length}件 / タスク {tasks.length}件 / 議事録履歴 {history.length}件
        </div>
      </div>

      {/* 言語設定 */}
      <div style={{ ...cardStyle, padding: "20px 24px", marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 16 }}>🌐 言語</div>
        <div style={{ display: "flex", gap: 8 }}>
          {Object.entries(LANG).map(([code, label]) => (
            <button key={code} onClick={() => { localStorage.setItem("meetingos_lang", code); modal.alert(`言語を${label}に設定しました。一部のUI要素は再読み込み後に反映されます。`, "🌐 言語設定"); }}
              style={{ flex: 1, padding: "10px", borderRadius: 8, border: `2px solid ${(localStorage.getItem("meetingos_lang") || "ja") === code ? C.primary : C.cardBd}`, background: C.card, color: C.text, cursor: "pointer", fontSize: 13, fontWeight: 600, textAlign: "center" }}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* #12 外観設定 */}
      <div style={{ ...cardStyle, padding: "20px 24px", marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 16 }}>🎨 外観</div>
        <div style={{ display: "flex", gap: 8 }}>
          {["light", "dark"].map(t => (
            <button key={t} onClick={() => { localStorage.setItem("meetingos_theme", t); window.location.reload(); }}
              style={{ flex: 1, padding: "12px", borderRadius: 8, border: `2px solid ${localStorage.getItem("meetingos_theme") === t ? C.primary : C.cardBd}`, background: t === "dark" ? "#1f2937" : "#ffffff", color: t === "dark" ? "#f3f4f6" : "#1a1a1a", cursor: "pointer", fontSize: 13, fontWeight: 600, textAlign: "center" }}>
              {t === "light" ? "☀️ ライト" : "🌙 ダーク"}
            </button>
          ))}
        </div>
      </div>

      {/* #21 キーボードショートカット */}
      <div style={{ ...cardStyle, padding: "20px 24px", marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 16 }}>⌨️ キーボードショートカット</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px 24px", fontSize: 12 }}>
          {[["Ctrl+1", "議事録入力"], ["Ctrl+2", "ToDoリスト"], ["Ctrl+3", "スケジュール"], ["Ctrl+4", "アジェンダ"], ["Ctrl+5", "アーカイブ"], ["Ctrl+/", "検索"], ["Esc", "サイドバー閉じる"]].map(([key, desc]) => (
            <div key={key} style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
              <span style={{ color: C.textSub }}>{desc}</span>
              <kbd style={{ padding: "1px 6px", borderRadius: 3, background: C.tableBg, border: `1px solid ${C.cardBd}`, fontSize: 11, fontFamily: "monospace" }}>{key}</kbd>
            </div>
          ))}
        </div>
      </div>

      {/* システム情報 */}
      <div style={{ ...cardStyle, padding: "20px 24px" }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 16 }}>ℹ️ システム情報</div>
        <div style={{ display: "grid", gridTemplateColumns: "120px 1fr", gap: "6px 12px", fontSize: 12 }}>
          <span style={{ color: C.textDim }}>バージョン</span><span>v9.5</span>
          <span style={{ color: C.textDim }}>APIサーバー</span><span>{API_BASE}</span>
          <span style={{ color: C.textDim }}>フロントエンド</span><span>React {React.version}</span>
          <span style={{ color: C.textDim }}>AI (話者推定)</span><span>Claude Sonnet 4.5 / GPT-4o-mini (フォールバック)</span>
          <span style={{ color: C.textDim }}>AI (議事録)</span><span>GPT-4o-mini</span>
          <span style={{ color: C.textDim }}>文字起こし</span><span>OpenAI Whisper + AssemblyAI</span>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// Shared Components
// ============================================================
// eslint-disable-next-line no-unused-vars
function SectionTitle({ children }) { return <div style={{ fontSize: 13, fontWeight: 700, color: C.primary, marginBottom: 10 }}>{children}</div>; }
// eslint-disable-next-line no-unused-vars
function InfoCell({ label, value }) { return <div><div style={{ fontSize: 10, color: C.textDim, textTransform: "uppercase", letterSpacing: ".5px", marginBottom: 2 }}>{label}</div><div style={{ fontSize: 13, color: value ? C.text : C.textDim }}>{value || "-"}</div></div>; }
function PriorityBadge({ p }) { const c = p === "高" ? C.error : p === "中" ? C.warn : C.success; return <span style={{ fontSize: 10, fontWeight: 600, padding: "2px 8px", borderRadius: 4, background: `${c}18`, color: c, border: `1px solid ${c}30` }}>{p || "中"}</span>; }
function StatusBadge({ status }) { const ok = status === "completed"; return <span style={{ fontSize: 10, fontWeight: 600, padding: "2px 8px", borderRadius: 4, background: ok ? `${C.success}18` : `${C.warn}18`, color: ok ? C.success : C.warn, border: `1px solid ${ok ? C.success : C.warn}30` }}>{ok ? "完了" : "継続"}</span>; }
function KPICard({ label, value, color, small }) { return <div style={cardStyle}><div style={{ fontSize: 10, color: C.textDim, textTransform: "uppercase", letterSpacing: "1px", marginBottom: 6 }}>{label}</div><div style={{ fontSize: small ? 13 : 22, fontWeight: 700, color }}>{value}</div></div>; }

// ============================================================
// Utilities
// ============================================================
function copyClip(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).catch(() => {
        const t = document.createElement("textarea"); t.value = text; t.style.cssText = "position:fixed;left:-9999px;opacity:0";
        document.body.appendChild(t); t.select(); document.execCommand("copy"); document.body.removeChild(t);
      });
    } else {
      const t = document.createElement("textarea"); t.value = text; t.style.cssText = "position:fixed;left:-9999px;opacity:0";
      document.body.appendChild(t); t.select(); document.execCommand("copy"); document.body.removeChild(t);
    }
  } catch { /* silently fail */ }
}
function dlJSON(data, prefix) { const b = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }); const u = URL.createObjectURL(b); const a = document.createElement("a"); a.href = u; a.download = `${prefix}_${today()}.json`; a.click(); URL.revokeObjectURL(u); }

// 分析プロンプトはサーバー側 /api/analyze-minutes に統合済み


// ============================================================
// #26 i18n 多言語基盤（スタブ）
// ============================================================
const LANG = { ja: "日本語", en: "English", zh: "中文" };
const TRANSLATIONS = {
  ja: { dashboard: "ダッシュボード", input: "議事録入力", todo: "ToDoリスト", archive: "アーカイブ", settings: "設定", login: "ログイン", logout: "ログアウト", save: "保存", cancel: "キャンセル", delete: "削除", search: "検索", loading: "読み込み中...", noData: "データがありません" },
  en: { dashboard: "Dashboard", input: "Meeting Input", todo: "To Do List", archive: "Archive", settings: "Settings", login: "Login", logout: "Logout", save: "Save", cancel: "Cancel", delete: "Delete", search: "Search", loading: "Loading...", noData: "No data" },
  zh: { dashboard: "仪表盘", input: "会议输入", todo: "待办事项", archive: "档案", settings: "设置", login: "登录", logout: "退出", save: "保存", cancel: "取消", delete: "删除", search: "搜索", loading: "加载中...", noData: "暂无数据" },
};
// eslint-disable-next-line no-unused-vars
function useI18n() {
  const lang = localStorage.getItem("meetingos_lang") || "ja";
  const t = (key) => TRANSLATIONS[lang]?.[key] || TRANSLATIONS.ja[key] || key;
  return { lang, t, setLang: (l) => { localStorage.setItem("meetingos_lang", l); window.location.reload(); } };
}

// ============================================================
// #29 組織ダッシュボード（管理者ページ）
// ============================================================
function AdminPage() {
  const { authFetch: apiFetch } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch(`${API_BASE}/api/admin/dashboard`);
        if (res.ok) setData(await res.json());
      } catch { /* silent */ } finally { setLoading(false); }
    })();
  }, []); // eslint-disable-line

  if (loading) return <div style={{ padding: 20 }}><SkeletonTable rows={8} /></div>;
  if (!data) return <div style={{ padding: 20, color: C.textDim }}>管理者権限が必要です。</div>;

  const { overview: o, userStats } = data;
  const kpi = { padding: "16px 20px", background: C.card, borderRadius: 8, border: `1px solid ${C.cardBd}`, textAlign: "center" };

  return (
    <div>
      <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 20 }}><span style={{ color: C.primary }}>📊</span> 組織ダッシュボード</h2>

      {/* KPIグリッド */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 12, marginBottom: 20 }} className="kpi-grid-5">
        <div style={kpi}>
          <div style={{ fontSize: 22, fontWeight: 800, color: C.primary }}>{o.totalUsers}</div>
          <div style={{ fontSize: 11, color: C.textDim }}>総ユーザー</div>
          <div style={{ fontSize: 10, color: C.success }}>{o.activeUsers} アクティブ(7日)</div>
        </div>
        <div style={kpi}>
          <div style={{ fontSize: 22, fontWeight: 800, color: C.info }}>{o.totalMeetings}</div>
          <div style={{ fontSize: 11, color: C.textDim }}>総議事録</div>
          <div style={{ fontSize: 10, color: o.meetingGrowth > 0 ? C.success : C.textDim }}>
            今月 {o.meetingsThisMonth} {o.meetingGrowth !== null ? `(${o.meetingGrowth > 0 ? "+" : ""}${o.meetingGrowth}%)` : ""}
          </div>
        </div>
        <div style={kpi}>
          <div style={{ fontSize: 22, fontWeight: 800, color: C.success }}>{o.completionRate}%</div>
          <div style={{ fontSize: 11, color: C.textDim }}>タスク完了率</div>
          <div style={{ fontSize: 10 }}>{o.tasksCompleted}/{o.totalTasks}</div>
        </div>
        <div style={kpi}>
          <div style={{ fontSize: 22, fontWeight: 800, color: o.tasksOverdue > 0 ? C.error : C.success }}>{o.tasksOverdue}</div>
          <div style={{ fontSize: 11, color: C.textDim }}>期限超過</div>
        </div>
        <div style={kpi}>
          <div style={{ fontSize: 22, fontWeight: 800, color: C.purple }}>{o.aiAccuracy || "-"}</div>
          <div style={{ fontSize: 11, color: C.textDim }}>AI精度評価</div>
          <div style={{ fontSize: 10 }}>{o.totalFeedback} 件FB</div>
        </div>
      </div>

      {/* ユーザー一覧 */}
      <div style={{ padding: 20, background: C.card, borderRadius: 8, border: `1px solid ${C.cardBd}`, marginBottom: 16 }}>
        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 12 }}>👥 ユーザー一覧</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 80px 80px 100px", gap: "4px 8px", fontSize: 11 }}>
          <div style={{ fontWeight: 600, color: C.textDim, borderBottom: `1px solid ${C.cardBd}`, padding: 4 }}>名前</div>
          <div style={{ fontWeight: 600, color: C.textDim, borderBottom: `1px solid ${C.cardBd}`, padding: 4 }}>メール</div>
          <div style={{ fontWeight: 600, color: C.textDim, borderBottom: `1px solid ${C.cardBd}`, padding: 4 }}>議事録</div>
          <div style={{ fontWeight: 600, color: C.textDim, borderBottom: `1px solid ${C.cardBd}`, padding: 4 }}>タスク</div>
          <div style={{ fontWeight: 600, color: C.textDim, borderBottom: `1px solid ${C.cardBd}`, padding: 4 }}>最終ログイン</div>
          {userStats.map(u => (
            <React.Fragment key={u.id}>
              <div style={{ padding: 4 }}>{u.name} <span style={{ fontSize: 9, color: u.role === "admin" ? C.primary : C.textDim }}>({u.role})</span></div>
              <div style={{ padding: 4, color: C.textSub }}>{u.email}</div>
              <div style={{ padding: 4 }}>{u.meetingCount}</div>
              <div style={{ padding: 4 }}>{u.taskCount}</div>
              <div style={{ padding: 4, color: C.textDim }}>{u.lastLoginAt?.split("T")[0] || "-"}</div>
            </React.Fragment>
          ))}
        </div>
      </div>
    </div>
  );
}

// ============================================================
// #28 AI精度フィードバックUI
// ============================================================
function AIFeedbackButton({ meetingId, field, original }) {
  const { authFetch: apiFetch } = useAuth();
  const [rating, setRating] = useState(0);
  const [sent, setSent] = useState(false);
  if (sent) return <span style={{ fontSize: 10, color: C.success }}>✓ 送信済み</span>;
  return (
    <span style={{ display: "inline-flex", gap: 2, alignItems: "center" }}>
      {[1,2,3,4,5].map(s => (
        <button key={s} onClick={async () => {
          setRating(s);
          try {
            await apiFetch(`${API_BASE}/api/feedback/minutes`, {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ meetingId, field, original: original?.slice(0, 200), rating: s }),
            });
            setSent(true);
          } catch { /* silent */ }
        }} style={{ border: "none", background: "transparent", cursor: "pointer", fontSize: 12, padding: 0, color: s <= rating ? C.warn : C.cardBd }}>
          ★
        </button>
      ))}
    </span>
  );
}

// ============================================================
// #23 モバイルカンバンビュー（タスクスワイプ）
// ============================================================
function MobileKanban({ tasks, setTasks }) {
  const STATUS_ORDER = ["pending", "inProgress", "review", "completed"];
  const STATUS_LABEL = { pending: "📋 未着手", inProgress: "🔨 着手中", review: "👀 レビュー", completed: "✅ 完了" };
  const STATUS_COLOR = { pending: C.textDim, inProgress: C.info, review: C.warn, completed: C.success };

  const advanceStatus = (id) => {
    setTasks(prev => prev.map(t => {
      if (t.id !== id) return t;
      const idx = STATUS_ORDER.indexOf(t.status || "pending");
      const next = STATUS_ORDER[Math.min(idx + 1, STATUS_ORDER.length - 1)];
      return { ...t, status: next };
    }));
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8, overflow: "auto" }} className="kpi-grid-4">
      {STATUS_ORDER.map(status => (
        <div key={status} style={{ minWidth: 160 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: STATUS_COLOR[status], marginBottom: 8, textAlign: "center" }}>
            {STATUS_LABEL[status]} ({tasks.filter(t => (t.status || "pending") === status).length})
          </div>
          {tasks.filter(t => (t.status || "pending") === status).map(t => (
            <div key={t.id} onClick={() => advanceStatus(t.id)}
              style={{ padding: "8px 10px", background: C.card, borderRadius: 6, border: `1px solid ${C.cardBd}`, marginBottom: 6, cursor: "pointer", fontSize: 11, transition: "all .15s" }}>
              <div style={{ fontWeight: 600, marginBottom: 2, color: C.text }}>{t.task || t.name}</div>
              <div style={{ color: C.textDim, fontSize: 10 }}>{t.assignee || "未割当"} {t.deadline ? `〜${t.deadline.slice(5)}` : ""}</div>
              <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
                <span style={{ fontSize: 9, padding: "1px 4px", borderRadius: 2, background: { "高": `${C.error}15`, "中": `${C.warn}15`, "低": `${C.success}15` }[t.priority] || `${C.textDim}10`, color: { "高": C.error, "中": C.warn, "低": C.success }[t.priority] || C.textDim }}>{t.priority || "中"}</span>
                {status !== "completed" && <span style={{ fontSize: 9, color: C.info }}>タップで進行 →</span>}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function buildExportText(parsed) {
  if (!parsed) return "";
  const l = [];
  l.push(`【${parsed.basicInfo?.title || "会議議事録"}】`);
  l.push(`日付: ${parsed.basicInfo?.date || "-"}`);
  l.push(`参加者: ${(parsed.basicInfo?.participants || []).join("、")}`);
  if (parsed.basicInfo?.facilitator) l.push(`進行役: ${parsed.basicInfo.facilitator}`);
  if (parsed.basicInfo?.location) l.push(`場所: ${parsed.basicInfo.location}`);
  l.push("");
  if (parsed.summary) { l.push("■ 要約"); l.push(parsed.summary); l.push(""); }
  if (parsed.agendaItems?.length) {
    l.push("■ 議題");
    parsed.agendaItems.forEach((a, i) => l.push(`${i + 1}. ${a.topic}${a.status === "completed" ? " [完了]" : " [継続]"}`));
    l.push("");
  }
  if (parsed.decisions?.length) {
    l.push("■ 決定事項");
    parsed.decisions.forEach((d, i) => l.push(`${i + 1}. ${d.content}（担当: ${d.responsible || "-"}${d.deadline ? ` / 期限: ${d.deadline}` : ""}）`));
    l.push("");
  }
  if (parsed.todos?.length) {
    l.push("■ ToDo");
    parsed.todos.forEach((t, i) => l.push(`${i + 1}. □ ${t.task}  担当: ${t.assignee || "-"}  期限: ${t.deadline || "未定"}  優先度: ${t.priority || "中"}`));
    l.push("");
  }
  if (parsed.minutesContent) { l.push("■ 議事詳細"); l.push(parsed.minutesContent); l.push(""); }
  l.push(`--- 出力日時: ${new Date().toLocaleString("ja-JP")} ---`);
  return l.join("\n");
}
