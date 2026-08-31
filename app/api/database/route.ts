import { env } from 'cloudflare:workers';

type ColumnInfo = {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
};

type JsonRecord = Record<string, unknown>;

function quoteIdentifier(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}

async function ensureDemoData(db: D1Database) {
  const existing = await db
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' LIMIT 1")
    .first();

  if (existing) return;

  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS yards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('active', 'draft', 'archived')),
      owner TEXT,
      metadata TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_yards_status_updated_at ON yards(status, updated_at)'),
  ]);

  const insert = db.prepare('INSERT INTO yards (name, status, owner, metadata, updated_at) VALUES (?, ?, ?, ?, ?)');
  await db.batch([
    insert.bind('夏日花园', 'active', '林野', '{"color":"blue","featured":true}', '2026-08-31 18:42:00'),
    insert.bind('白噪声计划', 'draft', 'May', '{"color":"silver"}', '2026-08-31 17:08:00'),
    insert.bind('Pocket Archive', 'active', 'Zhou', '{"color":"green"}', '2026-08-30 22:17:00'),
    insert.bind('雨天清单', 'archived', '陈一', null, '2026-08-29 09:31:00'),
    insert.bind('Field Notes', 'active', 'Kite', '{"featured":false}', '2026-08-28 16:02:00'),
  ]);
  await db.prepare('PRAGMA optimize').run();
}

async function listTables(db: D1Database) {
  const result = await db
    .prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name")
    .all<{ name: string; sql: string }>();
  return result.results;
}

async function getTable(db: D1Database, table: string) {
  const tables = await listTables(db);
  if (!tables.some((item) => item.name === table)) throw new Error(`表 ${table} 不存在`);

  const columnsResult = await db.prepare(`PRAGMA table_info(${quoteIdentifier(table)})`).all<ColumnInfo>();
  const columns = columnsResult.results;
  const primaryKeys = columns.filter((column) => column.pk > 0).sort((a, b) => a.pk - b.pk);
  const selectPrefix = primaryKeys.length === 0 ? 'rowid AS __rowid__, *' : '*';
  const orderBy = primaryKeys.length > 0
    ? primaryKeys.map((column) => quoteIdentifier(column.name)).join(', ')
    : 'rowid';

  const [rowsResult, countResult, indexesResult] = await Promise.all([
    db.prepare(`SELECT ${selectPrefix} FROM ${quoteIdentifier(table)} ORDER BY ${orderBy} DESC LIMIT 100`).all<JsonRecord>(),
    db.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)}`).first<{ count: number }>(),
    db.prepare(`PRAGMA index_list(${quoteIdentifier(table)})`).all<JsonRecord>(),
  ]);

  return {
    table,
    columns,
    rows: rowsResult.results,
    count: Number(countResult?.count ?? 0),
    indexes: indexesResult.results,
    primaryKeys: primaryKeys.map((column) => column.name),
  };
}

function bindValue(value: unknown) {
  if (value === undefined) return null;
  if (value === null || typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return JSON.stringify(value);
}

async function getColumns(db: D1Database, table: string) {
  const tables = await listTables(db);
  if (!tables.some((item) => item.name === table)) throw new Error(`表 ${table} 不存在`);
  const result = await db.prepare(`PRAGMA table_info(${quoteIdentifier(table)})`).all<ColumnInfo>();
  return result.results;
}

export async function GET(request: Request) {
  try {
    await ensureDemoData(env.DB);
    const url = new URL(request.url);
    const tables = await listTables(env.DB);
    const requestedTable = url.searchParams.get('table');
    const selectedTable = requestedTable && tables.some((table) => table.name === requestedTable)
      ? requestedTable
      : tables[0]?.name;

    return Response.json({
      tables,
      data: selectedTable ? await getTable(env.DB, selectedTable) : null,
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '数据库读取失败' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureDemoData(env.DB);
    const body = await request.json() as {
      action?: 'query' | 'insert' | 'update' | 'delete';
      sql?: string;
      table?: string;
      values?: JsonRecord;
      identity?: JsonRecord;
    };

    if (body.action === 'query') {
      const sql = body.sql?.trim();
      if (!sql) throw new Error('请输入 SQL 语句');
      const startedAt = performance.now();
      const result = await env.DB.prepare(sql).run<JsonRecord>();
      return Response.json({
        rows: result.results ?? [],
        meta: result.meta,
        elapsed: Math.max(1, Math.round(performance.now() - startedAt)),
      });
    }

    if (!body.table) throw new Error('缺少表名');
    const columns = await getColumns(env.DB, body.table);
    const columnNames = new Set(columns.map((column) => column.name));
    const values = Object.entries(body.values ?? {}).filter(([key]) => columnNames.has(key));

    if (body.action === 'insert') {
      const insertValues = values.filter(([, value]) => value !== undefined && value !== '');
      if (insertValues.length === 0) {
        await env.DB.prepare(`INSERT INTO ${quoteIdentifier(body.table)} DEFAULT VALUES`).run();
      } else {
        const names = insertValues.map(([key]) => quoteIdentifier(key)).join(', ');
        const placeholders = insertValues.map(() => '?').join(', ');
        await env.DB.prepare(`INSERT INTO ${quoteIdentifier(body.table)} (${names}) VALUES (${placeholders})`)
          .bind(...insertValues.map(([, value]) => bindValue(value)))
          .run();
      }
      return Response.json({ ok: true });
    }

    const identity = Object.entries(body.identity ?? {}).filter(([key]) => key === '__rowid__' || columnNames.has(key));
    if (identity.length === 0) throw new Error('当前记录没有可用的主键或 rowid');
    const where = identity.map(([key]) => `${key === '__rowid__' ? 'rowid' : quoteIdentifier(key)} IS ?`).join(' AND ');
    const whereBindings = identity.map(([, value]) => bindValue(value));

    if (body.action === 'update') {
      if (values.length === 0) throw new Error('没有可更新的字段');
      const setClause = values.map(([key]) => `${quoteIdentifier(key)} = ?`).join(', ');
      await env.DB.prepare(`UPDATE ${quoteIdentifier(body.table)} SET ${setClause} WHERE ${where}`)
        .bind(...values.map(([, value]) => bindValue(value)), ...whereBindings)
        .run();
      return Response.json({ ok: true });
    }

    if (body.action === 'delete') {
      await env.DB.prepare(`DELETE FROM ${quoteIdentifier(body.table)} WHERE ${where}`).bind(...whereBindings).run();
      return Response.json({ ok: true });
    }

    throw new Error('不支持的操作');
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '数据库操作失败' }, { status: 400 });
  }
}
