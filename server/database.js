// ============================================================
// MeetingOS v8.0 — 改良DB (#6 本番対応 + #7 原子的書き込み + #2 テナント分離)
// → server/database.js に配置
// ============================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class SafeJsonDB {
  constructor(filePath) {
    this.filePath = filePath;
    this.journalPath = filePath + '.journal';
    this.backupPath = filePath + '.bak';
    this.data = {};
    this._load();
    this._recoverJournal();
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        this.data = JSON.parse(raw);
      }
    } catch (e) {
      console.warn(`[DB] Primary load failed, trying backup:`, e.message);
      // バックアップからリカバリ
      try {
        if (fs.existsSync(this.backupPath)) {
          const raw = fs.readFileSync(this.backupPath, 'utf-8');
          this.data = JSON.parse(raw);
          this._atomicWrite(); // バックアップからリストア
          console.log('[DB] Recovered from backup');
        }
      } catch (e2) {
        console.error('[DB] Backup recovery also failed:', e2.message);
        this.data = {};
      }
    }
  }

  // #7: 原子的書き込み (tmp → rename)
  _atomicWrite() {
    const tmpPath = this.filePath + '.tmp.' + crypto.randomBytes(4).toString('hex');
    try {
      const json = JSON.stringify(this.data, null, 2);

      // 1. ジャーナル書き込み (クラッシュリカバリ用)
      fs.writeFileSync(this.journalPath, json, 'utf-8');

      // 2. 現在のファイルをバックアップ
      if (fs.existsSync(this.filePath)) {
        try { fs.copyFileSync(this.filePath, this.backupPath); } catch {}
      }

      // 3. tmpに書き込み → 原子的rename
      fs.writeFileSync(tmpPath, json, 'utf-8');
      fs.renameSync(tmpPath, this.filePath);

      // 4. ジャーナル削除
      try { fs.unlinkSync(this.journalPath); } catch {}
    } catch (e) {
      // tmpファイルの残骸を掃除
      try { fs.unlinkSync(tmpPath); } catch {}
      console.error('[DB] Atomic write failed:', e.message);
      throw e;
    }
  }

  // ジャーナルからのリカバリ
  _recoverJournal() {
    try {
      if (fs.existsSync(this.journalPath)) {
        console.log('[DB] Recovering from journal...');
        const raw = fs.readFileSync(this.journalPath, 'utf-8');
        this.data = JSON.parse(raw);
        this._atomicWrite();
        console.log('[DB] Journal recovery complete');
      }
    } catch (e) {
      console.warn('[DB] Journal recovery failed:', e.message);
      try { fs.unlinkSync(this.journalPath); } catch {}
    }
  }

  // Write throttling: 高頻度書き込みを50msにまとめる
  _scheduleSave() {
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._atomicWrite();
      this._saveTimer = null;
    }, 50);
  }

  _saveNow() {
    if (this._saveTimer) { clearTimeout(this._saveTimer); this._saveTimer = null; }
    this._atomicWrite();
  }

  // === テナント対応テーブル操作 (#2 マルチテナント) ===
  table(name) {
    if (!this.data[name]) this.data[name] = [];
    const self = this;

    return {
      // 全件取得 (テナントフィルタなし — 内部用)
      all: () => [...self.data[name]],

      // テナントスコープ付き全件取得
      allByUser: (userId) => self.data[name].filter(r => r.userId === userId),

      find: (id) => self.data[name].find(r => r.id === id),

      // テナントスコープ付き検索
      findByUser: (id, userId) => {
        const item = self.data[name].find(r => r.id === id);
        return item && item.userId === userId ? item : null;
      },

      search: (query, fields) => {
        if (!query) return [...self.data[name]];
        const q = query.toLowerCase();
        return self.data[name].filter(r =>
          fields.some(f => r[f] && String(r[f]).toLowerCase().includes(q))
        );
      },

      searchByUser: (query, fields, userId) => {
        const all = userId ? self.data[name].filter(r => r.userId === userId) : self.data[name];
        if (!query) return [...all];
        const q = query.toLowerCase();
        return all.filter(r =>
          fields.some(f => r[f] && String(r[f]).toLowerCase().includes(q))
        );
      },

      insert: (record) => {
        record.id = record.id || Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
        record.createdAt = record.createdAt || new Date().toISOString();
        record.updatedAt = new Date().toISOString();
        self.data[name].push(record);
        self._scheduleSave();
        return record;
      },

      update: (id, updates) => {
        const idx = self.data[name].findIndex(r => r.id === id);
        if (idx === -1) return null;
        self.data[name][idx] = { ...self.data[name][idx], ...updates, updatedAt: new Date().toISOString() };
        self._scheduleSave();
        return self.data[name][idx];
      },

      // テナントスコープ付きupdate
      updateByUser: (id, updates, userId) => {
        const idx = self.data[name].findIndex(r => r.id === id && r.userId === userId);
        if (idx === -1) return null;
        self.data[name][idx] = { ...self.data[name][idx], ...updates, updatedAt: new Date().toISOString() };
        self._scheduleSave();
        return self.data[name][idx];
      },

      remove: (id) => {
        const idx = self.data[name].findIndex(r => r.id === id);
        if (idx === -1) return false;
        self.data[name].splice(idx, 1);
        self._scheduleSave();
        return true;
      },

      removeByUser: (id, userId) => {
        const idx = self.data[name].findIndex(r => r.id === id && r.userId === userId);
        if (idx === -1) return false;
        self.data[name].splice(idx, 1);
        self._scheduleSave();
        return true;
      },

      count: () => self.data[name].length,
      countByUser: (userId) => self.data[name].filter(r => r.userId === userId).length,
    };
  }

  // DB全体のフラッシュ (graceful shutdown用)
  flush() {
    this._saveNow();
  }

  // Export (管理者用)
  exportAll() {
    return JSON.parse(JSON.stringify(this.data));
  }

  // Import (管理者用)
  importAll(data) {
    this.data = data;
    this._saveNow();
  }
}

module.exports = { SafeJsonDB };
