---
name: forte-ai-uiux
description: Forté.AIのUI/UXデザインシステム・スタイルガイドスキル。Forté.AIのフロントエンド開発時に必ず参照すること。React/TypeScript/Tailwind CSSによるコンポーネント実装時のカラーパレット、タイポグラフィ、ボタン、フォーム、カード、レイアウト、アラート、モーダル、ステータスバッジ、アイコン、スペーシング、レスポンシブ対応などのデザイントークンとパターンを定義。新規ツールページの作成、UIコンポーネントの追加・修正、デザインの統一性チェック、フロントエンド実装レビューなど、Forté.AIのUI/UXに関わるすべての場面で使用する。「画面」「ページ」「コンポーネント」「デザイン」「UI」「スタイル」「見た目」「レイアウト」といったキーワードが含まれる場合にトリガーすること。
---

# Forté.AI UI/UX デザインシステム

Forté.AIのフロントエンド実装における統一されたデザイン仕様。
すべてのツールページ・コンポーネントはこのガイドに従うこと。

---

## 技術基盤

| 技術 | バージョン | 用途 |
|------|-----------|------|
| React | 19.x | UIフレームワーク |
| TypeScript | 5.x | 型安全な開発 |
| Tailwind CSS | 3.x | ユーティリティファーストCSS |
| Lucide React | 0.555.x | アイコンライブラリ |
| Recharts | 3.x | チャート・グラフ |
| Inter | 300-700 | ベースフォント |

---

## 1. カラーパレット

### ブランドカラー

| 役割 | Tailwindクラス | 用途 |
|------|---------------|------|
| **プライマリ** | `emerald-500` / `emerald-600` | メインCTA、フォーカスリング、リンク |
| **プロジェクト** | `indigo-500` / `indigo-600` | プロジェクト関連、選択状態 |
| **ダッシュボード** | `violet-500` / `violet-600` | ダッシュボード、バナーエディタ |
| **セカンダリ** | `gray-100` / `gray-200` | 背景、ボーダー |

### セマンティックカラー

| 状態 | テキスト | 背景 | 用途 |
|------|---------|------|------|
| 成功 | `text-green-600` / `text-green-700` | `bg-green-50` / `bg-green-100` | 完了メッセージ、完了バッジ |
| エラー | `text-red-600` / `text-red-700` | `bg-red-50` / `bg-red-100` | エラーメッセージ、削除ボタン |
| 警告 | `text-amber-600` | `bg-amber-100` | 処理中バッジ |
| 情報 | `text-blue-700` | `bg-blue-50` | 情報メッセージ、ヒント |
| 待機 | `text-gray-500` | `bg-gray-100` | 待機中バッジ |

### グレースケール

| 用途 | クラス |
|------|--------|
| ページ背景 | `bg-gray-50` / `bg-slate-50` |
| カード背景 | `bg-white` |
| ヘッダー背景 | `bg-white` |
| テキスト（見出し） | `text-gray-900` |
| テキスト（本文） | `text-gray-700` |
| テキスト（補助） | `text-gray-500` |
| テキスト（プレースホルダー） | `text-gray-400` |
| ボーダー（標準） | `border-gray-200` |
| ボーダー（薄い） | `border-gray-100` |
| ディバイダー | `divide-gray-100` |

---

## 2. タイポグラフィ

### ベースフォント

```html
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap" rel="stylesheet">
```

```css
body { font-family: 'Inter', sans-serif; }
```

### フォントサイズ

| 要素 | クラス | 使用場面 |
|------|--------|---------|
| ページタイトル | `text-xl font-bold` | ヘッダーのツール名 |
| セクション見出し | `text-lg font-semibold` | カード内のH2 |
| サブ見出し | `text-sm font-medium` / `font-semibold` | ラベル、リスト見出し |
| 本文 | `text-sm` | 一般テキスト |
| 補助テキスト | `text-xs` | 注釈、タイムスタンプ、バッジ |
| 極小テキスト | `text-[10px]` / `text-[9px]` | SP表示のバッジ内テキスト |

### フォントウェイト

| ウェイト | クラス | 使用場面 |
|---------|--------|---------|
| Regular (400) | `font-normal` / デフォルト | 本文、説明文 |
| Medium (500) | `font-medium` | ラベル、ナビ項目 |
| Semibold (600) | `font-semibold` | セクション見出し、カード見出し |
| Bold (700) | `font-bold` | ページタイトル、強調テキスト |

---

## 3. スペーシング

### ページレイアウト

```tsx
// ツールページの標準構造
<div className="min-h-screen bg-gray-50">
  {/* ヘッダー */}
  <div className="bg-white border-b border-gray-200 px-6 py-4">
    <div className="flex items-center gap-4">
      <button onClick={onBack} className="p-2 hover:bg-gray-100 rounded-lg transition-colors">
        <ArrowLeft size={20} />
      </button>
      <h1 className="text-xl font-bold text-gray-900">ツール名</h1>
    </div>
  </div>

  {/* メインコンテンツ */}
  <div className="max-w-4xl mx-auto p-6 space-y-6">
    {/* カード */}
  </div>
</div>
```

### コンテンツ幅

| 用途 | クラス |
|------|--------|
| ツールページ標準 | `max-w-4xl mx-auto` |
| ワイドレイアウト | `max-w-6xl mx-auto` |
| フルワイド（ダッシュボード） | `max-w-7xl mx-auto` |
| サイドバー付き | 親: `flex`, サイド: `w-64` / `w-80`, メイン: `flex-1` |

### 間隔規則

| 要素間 | クラス |
|--------|--------|
| セクション間 | `space-y-6` |
| カード内パディング | `p-6` |
| フォームフィールド間 | `space-y-4` |
| ボタン間（横並び） | `gap-2` / `gap-3` |
| アイコンとテキスト | `gap-2` |
| ラベルとフィールド | `mb-1` |
| 見出しとコンテンツ | `mb-4` |

---

## 4. コンポーネント

### 4.1 ボタン

```tsx
// プライマリCTA
<button className="px-6 py-2.5 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-2">
  <Send size={18} />
  実行
</button>

// セカンダリ
<button className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">
  キャンセル
</button>

// アイコンのみ
<button className="p-2 hover:bg-gray-100 rounded-lg transition-colors">
  <RefreshCw size={16} />
</button>

// 危険（削除）
<button className="px-4 py-2 text-red-600 hover:bg-red-50 rounded-lg">
  削除
</button>

// テキストリンク風
<button className="w-full text-center text-sm text-emerald-600 hover:text-emerald-700">
  すべて表示（{count}件）
</button>

// ローディング中
<button disabled className="px-6 py-2.5 bg-emerald-600 text-white rounded-lg disabled:opacity-50 flex items-center gap-2">
  <Loader2 size={18} className="animate-spin" />
  処理中...
</button>
```

### ボタンサイズ規則

| サイズ | パディング | テキスト | アイコン |
|--------|-----------|---------|---------|
| 小 | `px-3 py-1.5` | `text-xs` | `size={14}` |
| 中（標準） | `px-4 py-2` / `px-6 py-2.5` | `text-sm`（デフォルト） | `size={16}` / `size={18}` |
| 大 | `px-8 py-3` | `text-base` | `size={20}` |

### 4.2 カード

```tsx
// 標準カード
<div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
  <h2 className="text-lg font-semibold text-gray-900 mb-4">セクション名</h2>
  {/* コンテンツ */}
</div>

// ホバー効果付き
<div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 hover:shadow-md transition-shadow cursor-pointer">
  {/* コンテンツ */}
</div>

// ヘッダー付きカード（実行履歴など）
<div className="bg-white rounded-xl shadow-sm border border-gray-200">
  <div className="p-4 border-b border-gray-100 flex items-center justify-between">
    <h2 className="font-semibold text-gray-900">見出し</h2>
    <button className="p-2 hover:bg-gray-100 rounded-lg transition-colors">
      <RefreshCw size={16} />
    </button>
  </div>
  <div className="divide-y divide-gray-100">
    {/* リスト項目 */}
  </div>
</div>
```

### 4.3 フォーム要素

```tsx
// ラベル
<label className="block text-sm font-medium text-gray-700 mb-1">
  ラベル名 <span className="text-red-500">*</span>
</label>

// テキスト入力
<input
  type="text"
  value={value}
  onChange={(e) => setValue(e.target.value)}
  placeholder="プレースホルダー"
  className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-transparent"
/>

// テキストエリア
<textarea
  value={value}
  onChange={(e) => setValue(e.target.value)}
  rows={5}
  className="w-full px-4 py-3 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-transparent resize-none"
/>

// セレクトボックス
<select
  value={value}
  onChange={(e) => setValue(e.target.value)}
  className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
>
  <option value="">選択してください</option>
</select>

// 注釈テキスト
<p className="mt-1 text-xs text-gray-400">
  補足説明をここに記載
</p>
```

### フォーカスリング規則

| コンテキスト | フォーカスリングカラー |
|-------------|---------------------|
| 標準（ツールページ） | `focus:ring-emerald-500` |
| プロジェクト関連 | `focus:ring-indigo-500` |
| 特殊ツール（Gem等） | `focus:ring-purple-500` |

### 4.4 アラート / メッセージ

```tsx
// 成功
<div className="flex items-center gap-2 p-4 bg-green-50 text-green-700 rounded-lg">
  <Check size={18} />
  <span>正常に完了しました</span>
</div>

// エラー
<div className="flex items-center gap-2 p-4 bg-red-50 text-red-700 rounded-lg">
  <AlertCircle size={18} />
  <span>{errorMessage}</span>
</div>

// 情報
<div className="flex items-start gap-3 p-4 bg-blue-50 text-blue-700 rounded-lg">
  <Info size={18} className="flex-shrink-0 mt-0.5" />
  <p className="text-sm">補足情報をここに記載します。</p>
</div>
```

### 4.5 ステータスバッジ

```tsx
const getStatusDisplay = (status: string) => {
  switch (status) {
    case 'pending':
      return { icon: <Clock size={16} />, text: '待機中', color: 'text-gray-500 bg-gray-100' };
    case 'processing':
      return { icon: <Loader2 size={16} className="animate-spin" />, text: '処理中', color: 'text-amber-600 bg-amber-100' };
    case 'completed':
      return { icon: <Check size={16} />, text: '完了', color: 'text-green-600 bg-green-100' };
    case 'failed':
      return { icon: <AlertCircle size={16} />, text: '失敗', color: 'text-red-600 bg-red-100' };
    default:
      return { icon: null, text: status, color: 'text-gray-500 bg-gray-100' };
  }
};

// レンダリング
<span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium ${status.color}`}>
  {status.icon}
  {status.text}
</span>
```

### 4.6 モーダル / ダイアログ

```tsx
// オーバーレイ
<div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
  {/* モーダル本体 */}
  <div className="bg-white rounded-2xl shadow-xl max-w-md w-full mx-4">
    {/* ヘッダー */}
    <div className="p-6 border-b border-gray-100">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold text-gray-900">タイトル</h3>
        <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg">
          <X size={18} />
        </button>
      </div>
    </div>
    
    {/* コンテンツ */}
    <div className="p-6">
      {/* ... */}
    </div>
    
    {/* フッター */}
    <div className="p-6 border-t border-gray-100 bg-gray-50 flex justify-end gap-3">
      <button onClick={onClose} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">
        キャンセル
      </button>
      <button onClick={onConfirm} className="px-6 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50">
        確認
      </button>
    </div>
  </div>
</div>
```

### 4.7 セグメント / タブ切り替え

```tsx
// タブ型セグメント
<div className="flex bg-gray-100 rounded-lg p-1">
  <button
    onClick={() => setMode('pc')}
    className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
      mode === 'pc' ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-400 hover:text-gray-600'
    }`}
  >
    <Monitor size={12} /> PC
  </button>
  <button
    onClick={() => setMode('sp')}
    className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
      mode === 'sp' ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-400 hover:text-gray-600'
    }`}
  >
    <Smartphone size={12} /> SP
  </button>
</div>

// カード型セグメント（選択）
<button
  onClick={() => setType('option1')}
  className={`flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-lg border-2 transition-all ${
    type === 'option1'
      ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
      : 'border-gray-200 hover:border-gray-300 text-gray-600'
  }`}
>
  <Icon size={20} />
  <span className="font-medium">選択肢名</span>
</button>
```

---

## 5. アイコン規則

### Lucide React サイズ

| コンテキスト | サイズ | 例 |
|-------------|--------|-----|
| ヘッダーのナビ | `size={20}` | 戻るボタン |
| ボタン内 | `size={16}` / `size={18}` | CTA内アイコン |
| バッジ内 | `size={16}` | ステータスアイコン |
| 小ボタン | `size={14}` / `size={12}` | ミニアクション |
| インフォ | `size={18}` | アラート先頭 |

### よく使うアイコン

| 用途 | アイコン |
|------|---------|
| 戻る | `ArrowLeft` |
| 実行 | `Send` / `Play` |
| ローディング | `Loader2` (+ `className="animate-spin"`) |
| 成功 | `Check` |
| エラー | `AlertCircle` |
| 情報 | `Info` |
| 更新 | `RefreshCw` |
| 削除 | `Trash2` |
| 共有 | `Share2` |
| 閉じる | `X` |
| 設定 | `Settings` |
| 検索 | `Search` |
| コピー | `Copy` |
| ダウンロード | `Download` |
| 待機 | `Clock` |

---

## 6. レスポンシブ対応

### ブレークポイント

Forté.AIは主にデスクトップ使用だが、タブレット対応も考慮。

| ブレークポイント | 用途 |
|----------------|------|
| デフォルト | モバイル（SP） |
| `md:` (768px) | タブレット |
| `lg:` (1024px) | デスクトップ |

### PC/SP切り替えパターン

```tsx
// PC: フル表示、SP: コンパクト表示
const isPC = mode === 'pc';
<div className={isPC ? 'py-8 px-6' : 'py-4 px-4'}>
  <h1 className={`font-bold ${isPC ? 'text-2xl' : 'text-lg'}`}>
    {title}
  </h1>
</div>
```

---

## 7. スクロールバー

```css
::-webkit-scrollbar { width: 8px; height: 8px; }
::-webkit-scrollbar-track { background: #f1f5f9; }
::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
::-webkit-scrollbar-thumb:hover { background: #94a3b8; }
```

---

## 8. チャート・グラフ（Recharts）

### 共通スタイル

```tsx
// ツールチップ
<Tooltip
  contentStyle={{
    borderRadius: '8px',
    border: '1px solid #e5e7eb',
    boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)'
  }}
/>

// グリッド
<CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />

// 軸
<XAxis tick={{ fontSize: 11 }} stroke="#9ca3af" />
<YAxis tick={{ fontSize: 11 }} stroke="#9ca3af" />
```

### チャートカラー

```tsx
const COLORS = ['#6366f1', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6'];
```

---

## 9. アニメーション / トランジション

| 要素 | クラス |
|------|--------|
| ボタンホバー | `transition-colors` |
| カードホバー | `transition-shadow` |
| 全般 | `transition-all` |
| スピナー | `animate-spin` |
| フェードイン | `transition-opacity` |

---

## 10. 日本語UIテキスト規則

### ボタンラベル

| アクション | ラベル |
|-----------|--------|
| 実行 | `実行` |
| 送信 | `送信` |
| 保存 | `保存` |
| キャンセル | `キャンセル` |
| 削除 | `削除` |
| 戻る | （アイコンのみ `ArrowLeft`） |
| 更新 | （アイコンのみ `RefreshCw`） |
| 処理中 | `処理中...` |
| すべて表示 | `すべて表示（{n}件）` |
| 折りたたむ | `折りたたむ` |

### ステータスラベル

| ステータス | 日本語 |
|-----------|--------|
| pending | `待機中` |
| processing | `処理中` |
| completed | `完了` |
| failed | `失敗` |

### メッセージ

| 種類 | テンプレート |
|------|-------------|
| 成功 | `実行を開始しました` / `正常に完了しました` |
| エラー | `実行に失敗しました。もう一度お試しください。` |
| バリデーション | `必須項目を入力してください` |
| 空状態 | `実行履歴はありません` / `データがありません` |
| 共有成功 | `共有しました` |
| ユーザー未発見 | `ユーザーが見つかりません` |

### 日付フォーマット

```tsx
const formatDate = (dateString: string) => {
  return new Date(dateString).toLocaleString('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};
```

---

## 11. 禁止事項

- `localStorage` / `sessionStorage` をアーティファクト内で直接使用しない（`useFormPersistence` フックを使う）
- インラインスタイル（`style=`）は例外的な動的値のみ。基本はTailwindクラス
- `!important` は使用しない
- フォントはInter以外を使わない（バナーエディタ等の特殊ケースを除く）
- 色のハードコード（`#hex` 直書き）は避け、Tailwindのカラークラスを使う
- `className` の文字列結合には必ずテンプレートリテラルを使用
- フォーム要素に `<form>` タグを使わない（React内ではイベントハンドラで制御）

---

## 12. チェックリスト

新規コンポーネント・ページ作成時に確認：

- [ ] ページ背景は `bg-gray-50` または `bg-slate-50`
- [ ] カードは `bg-white rounded-xl shadow-sm border border-gray-200`
- [ ] プライマリCTAは `bg-emerald-600 hover:bg-emerald-700`
- [ ] フォーカスリングは `focus:ring-2 focus:ring-emerald-500 focus:border-transparent`
- [ ] アイコンはLucide Reactから選択
- [ ] 日本語テキストは規則に従う
- [ ] ステータスバッジは `getStatusDisplay` パターンに従う
- [ ] ローディング中はボタン `disabled:opacity-50` + `Loader2` スピナー
- [ ] ヘッダーに戻るボタン（`ArrowLeft`）を配置
- [ ] コンテンツ幅は `max-w-4xl mx-auto`（標準）
- [ ] セクション間は `space-y-6`
