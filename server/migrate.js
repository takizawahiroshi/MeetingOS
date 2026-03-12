#!/usr/bin/env node
// ============================================================
// MeetingOS v9.5 — DBマイグレーションスクリプト
// → server/migrate.js に配置
// ============================================================
// SafeJsonDB → PostgreSQL への一括マイグレーション
//
// 使い方:
//   DATABASE_URL=postgresql://... node server/migrate.js
//   DATABASE_URL=postgresql://... node server/migrate.js --rollback
//   DATABASE_URL=postgresql://... node server/migrate.js --status
// ============================================================

const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(__dirname, '..', 'data');
const JSON_DB_PATH = path.join(DATA_DIR, 'meetingos.db.json');

async function main() {
  const command = process.argv[2] || 'migrate';

  if (!process.env.DATABASE_URL) {
    console.error('❌ DATABASE_URL 環境変数が必要です');
    console.error('   例: DATABASE_URL=postgresql://user:pass@localhost:5432/meetingos node server/migrate.js');
    process.exit(1);
  }

  const { PostgresDB } = require('./database-pg');
  const pgDb = new PostgresDB(process.env.DATABASE_URL);
  await pgDb.init();

  switch (command) {
    case 'migrate':
    case '--migrate': {
      console.log('🚀 SafeJsonDB → PostgreSQL マイグレーション開始\n');

      if (!fs.existsSync(JSON_DB_PATH)) {
        console.log('ℹ️  JSON DBファイルが見つかりません:', JSON_DB_PATH);
        console.log('   新規PostgreSQL環境として初期化完了');
        await pgDb.close();
        return;
      }

      // バックアップ作成
      const backupPath = JSON_DB_PATH + `.backup-${Date.now()}`;
      fs.copyFileSync(JSON_DB_PATH, backupPath);
      console.log(`📦 バックアップ作成: ${backupPath}`);

      // マイグレーション実行
      const startTime = Date.now();
      await pgDb.migrateFromJson(JSON_DB_PATH);
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

      // 検証
      const data = JSON.parse(fs.readFileSync(JSON_DB_PATH, 'utf-8'));
      let jsonTotal = 0;
      const report = [];
      for (const [table, records] of Object.entries(data)) {
        if (!Array.isArray(records)) continue;
        const pgCount = await pgDb.table(table).count();
        report.push({ table, json: records.length, pg: pgCount, match: records.length === pgCount });
        jsonTotal += records.length;
      }

      console.log('\n📊 マイグレーション結果:');
      console.log('─'.repeat(50));
      console.log('テーブル'.padEnd(20) + 'JSON'.padStart(8) + 'PG'.padStart(8) + '  状態');
      console.log('─'.repeat(50));
      report.forEach(r => {
        const status = r.match ? '✅' : '⚠️  差異あり';
        console.log(r.table.padEnd(20) + String(r.json).padStart(8) + String(r.pg).padStart(8) + `  ${status}`);
      });
      console.log('─'.repeat(50));
      console.log(`合計: ${jsonTotal} レコード | ${elapsed}秒`);

      const allMatch = report.every(r => r.match);
      if (allMatch) {
        console.log('\n✅ マイグレーション成功！');
        console.log('   環境変数 DATABASE_URL を設定してサーバーを再起動してください。');
        console.log('   JSON DBは自動的にバイパスされます。');
      } else {
        console.log('\n⚠️  一部テーブルにデータ差異があります（ON CONFLICT DO NOTHING による重複スキップの可能性）');
      }
      break;
    }

    case '--status': {
      console.log('📊 PostgreSQL データベース状態\n');
      const { rows } = await pgDb.pool.query(`
        SELECT table_name, COUNT(*)::int as count
        FROM kv_store GROUP BY table_name ORDER BY count DESC
      `);
      if (rows.length === 0) {
        console.log('  (空のデータベース)');
      } else {
        rows.forEach(r => console.log(`  ${r.table_name}: ${r.count} レコード`));
        const total = rows.reduce((s, r) => s + r.count, 0);
        console.log(`\n  合計: ${total} レコード`);
      }

      // JSON DB状態も表示
      if (fs.existsSync(JSON_DB_PATH)) {
        const data = JSON.parse(fs.readFileSync(JSON_DB_PATH, 'utf-8'));
        let jsonTotal = 0;
        console.log('\n📄 SafeJsonDB 状態:');
        for (const [table, records] of Object.entries(data)) {
          if (!Array.isArray(records)) continue;
          console.log(`  ${table}: ${records.length} レコード`);
          jsonTotal += records.length;
        }
        console.log(`  合計: ${jsonTotal} レコード`);
      } else {
        console.log('\n📄 SafeJsonDB: ファイルなし');
      }
      break;
    }

    case '--rollback': {
      console.log('🔄 PostgreSQL → SafeJsonDB ロールバック\n');
      const allData = await pgDb.exportAll();
      const rollbackPath = JSON_DB_PATH + `.rollback-${Date.now()}`;
      if (fs.existsSync(JSON_DB_PATH)) {
        fs.copyFileSync(JSON_DB_PATH, rollbackPath);
        console.log(`📦 既存JSONバックアップ: ${rollbackPath}`);
      }
      fs.writeFileSync(JSON_DB_PATH, JSON.stringify(allData, null, 2), 'utf-8');
      let total = 0;
      for (const records of Object.values(allData)) total += records.length;
      console.log(`✅ ${total} レコードをJSONに書き出しました: ${JSON_DB_PATH}`);
      break;
    }

    case '--export-csv': {
      console.log('📊 PostgreSQL → CSV エクスポート\n');
      const exportDir = path.join(DATA_DIR, 'exports');
      fs.mkdirSync(exportDir, { recursive: true });
      const allData = await pgDb.exportAll();
      for (const [table, records] of Object.entries(allData)) {
        if (records.length === 0) continue;
        const keys = [...new Set(records.flatMap(r => Object.keys(r)))];
        const header = keys.join(',');
        const rows = records.map(r => keys.map(k => {
          const v = r[k];
          if (v === null || v === undefined) return '';
          const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
          return `"${s.replace(/"/g, '""')}"`;
        }).join(','));
        const csv = '\uFEFF' + header + '\n' + rows.join('\n');
        const filepath = path.join(exportDir, `${table}.csv`);
        fs.writeFileSync(filepath, csv, 'utf-8');
        console.log(`  ${table}: ${records.length} レコード → ${filepath}`);
      }
      console.log('\n✅ エクスポート完了');
      break;
    }

    default:
      console.log('使い方:');
      console.log('  node server/migrate.js             SafeJsonDB → PostgreSQL マイグレーション');
      console.log('  node server/migrate.js --status     データベース状態確認');
      console.log('  node server/migrate.js --rollback   PostgreSQL → SafeJsonDB ロールバック');
      console.log('  node server/migrate.js --export-csv PostgreSQL → CSV エクスポート');
  }

  await pgDb.close();
}

main().catch(err => {
  console.error('❌ エラー:', err.message);
  process.exit(1);
});
