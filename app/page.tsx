'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Database,
  FilePlus2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

type Row = Record<string, unknown>;
type TableSummary = { name: string; sql: string };
type Column = {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
};
type TableData = {
  table: string;
  columns: Column[];
  rows: Row[];
  count: number;
  indexes: Row[];
  primaryKeys: string[];
};

const initialSql = `SELECT *
FROM yards
ORDER BY id DESC
LIMIT 100;`;

function ToolButton({ children, primary = false, ...props }: React.ComponentProps<typeof Button> & { primary?: boolean }) {
  return <Button {...props} className="retro-button" variant={primary ? 'default' : 'outline'} size="sm">{children}</Button>;
}

function formatCell(value: unknown) {
  if (value === null) return <span className="null-value">NULL</span>;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function formValue(value: unknown) {
  if (value === null || value === undefined) return '';
  return typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
}

function FieldInput({ column, value, readOnly = false, onChange }: {
  column: Column;
  value: string;
  readOnly?: boolean;
  onChange: (value: string) => void;
}) {
  const isLongText = /JSON|BLOB/i.test(column.type) || value.length > 80;
  return (
    <label>
      <span>{column.name}<small>{column.type || 'ANY'}{column.pk ? ' · PK' : ''}{column.notnull ? ' · NOT NULL' : ''}</small></span>
      {isLongText ? (
        <textarea value={value} readOnly={readOnly} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input value={value} readOnly={readOnly} inputMode={/INT|REAL|NUM|DEC/i.test(column.type) ? 'decimal' : 'text'} onChange={(event) => onChange(event.target.value)} placeholder={column.dflt_value ? `默认：${column.dflt_value}` : undefined} />
      )}
    </label>
  );
}

export default function Home() {
  const [tables, setTables] = useState<TableSummary[]>([]);
  const [data, setData] = useState<TableData | null>(null);
  const [selectedRow, setSelectedRow] = useState<Row | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [createDraft, setCreateDraft] = useState<Record<string, string>>({});
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [tableFilter, setTableFilter] = useState('');
  const [sql, setSql] = useState(initialSql);
  const [queryRows, setQueryRows] = useState<Row[] | null>(null);
  const [queryColumns, setQueryColumns] = useState<string[]>([]);
  const [status, setStatus] = useState('正在连接 D1…');
  const [elapsed, setElapsed] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<'fields' | 'schema' | 'indexes'>('fields');
  const sqlRef = useRef<HTMLTextAreaElement>(null);

  const selectRecord = useCallback((row: Row | null, columns: Column[]) => {
    setSelectedRow(row);
    setDraft(Object.fromEntries(columns.map((column) => [column.name, formValue(row?.[column.name])])));
    setInspectorTab('fields');
  }, []);

  const loadDatabase = useCallback(async (table?: string, message = '数据已刷新') => {
    setBusy(true);
    try {
      const response = await fetch(`/api/database${table ? `?table=${encodeURIComponent(table)}` : ''}`, { cache: 'no-store' });
      const payload = await response.json() as { tables?: TableSummary[]; data?: TableData | null; error?: string };
      if (!response.ok || payload.error) throw new Error(payload.error ?? '数据库读取失败');
      setTables(payload.tables ?? []);
      setData(payload.data ?? null);
      setQueryRows(null);
      setQueryColumns([]);
      setFilter('');
      if (payload.data?.rows.length) selectRecord(payload.data.rows[0], payload.data.columns);
      else selectRecord(null, payload.data?.columns ?? []);
      setStatus(message);
    } catch (error) {
      setStatus(`错误：${error instanceof Error ? error.message : '数据库读取失败'}`);
    } finally {
      setBusy(false);
    }
  }, [selectRecord]);

  useEffect(() => { void loadDatabase(undefined, 'D1 已连接'); }, [loadDatabase]);

  const postAction = useCallback(async (body: Row) => {
    const response = await fetch('/api/database', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const payload = await response.json() as Row & { error?: string };
    if (!response.ok || payload.error) throw new Error(payload.error ?? '操作失败');
    return payload;
  }, []);

  const identityFor = useCallback((row: Row) => {
    if (!data) return {};
    if (data.primaryKeys.length) return Object.fromEntries(data.primaryKeys.map((key) => [key, row[key]]));
    return { __rowid__: row.__rowid__ };
  }, [data]);

  const runMutation = useCallback(async (action: 'insert' | 'update' | 'delete', values?: Row) => {
    if (!data) return;
    setBusy(true);
    try {
      await postAction({ action, table: data.table, values, identity: selectedRow ? identityFor(selectedRow) : undefined });
      setCreateOpen(false);
      setDeleteOpen(false);
      await loadDatabase(data.table, action === 'insert' ? '已新增 1 条记录' : action === 'update' ? '记录已保存' : '记录已删除');
    } catch (error) {
      setStatus(`错误：${error instanceof Error ? error.message : '操作失败'}`);
    } finally {
      setBusy(false);
    }
  }, [data, identityFor, loadDatabase, postAction, selectedRow]);

  const executeSql = useCallback(async () => {
    setBusy(true);
    setStatus('正在执行 SQL…');
    try {
      const result = await postAction({ action: 'query', sql }) as { rows?: Row[]; elapsed?: number; meta?: Row };
      const rows = result.rows ?? [];
      setElapsed(result.elapsed ?? null);
      if (rows.length) {
        setQueryRows(rows);
        setQueryColumns(Object.keys(rows[0]));
        setStatus(`查询完成，返回 ${rows.length} 行`);
      } else {
        await loadDatabase(data?.table, `命令执行成功 · 影响 ${String(result.meta?.changes ?? 0)} 行`);
      }
    } catch (error) {
      setStatus(`SQL 错误：${error instanceof Error ? error.message : '执行失败'}`);
    } finally {
      setBusy(false);
    }
  }, [data?.table, loadDatabase, postAction, sql]);

  const visibleTables = useMemo(() => tables.filter((table) => table.name.toLowerCase().includes(tableFilter.toLowerCase())), [tableFilter, tables]);
  const tableRows = queryRows ?? data?.rows ?? [];
  const visibleRows = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return tableRows;
    return tableRows.filter((row) => Object.values(row).some((value) => formValue(value).toLowerCase().includes(needle)));
  }, [filter, tableRows]);
  const visibleColumns = queryRows ? queryColumns : data?.columns.map((column) => column.name) ?? [];
  const lineCount = Math.max(1, sql.split('\n').length);
  const schemaSql = tables.find((table) => table.name === data?.table)?.sql ?? '';

  const openCreate = () => {
    if (!data) return;
    setCreateDraft(Object.fromEntries(data.columns.map((column) => [column.name, ''])));
    setCreateOpen(true);
  };

  return (
    <main className="app-shell">
      <header className="titlebar">
        <div className="brand"><Database aria-hidden="true" /> POKÉYARD DB</div>
        <nav aria-label="主导航">
          <a href="/" aria-current="page">表维护</a>
        </nav>
      </header>

      <div className="toolbar" role="toolbar" aria-label="数据库操作">
        <ToolButton primary onClick={() => void executeSql()} disabled={busy}><Play /> 执行 SQL</ToolButton>
        <ToolButton onClick={() => { setSql(''); setQueryRows(null); sqlRef.current?.focus(); }}><FilePlus2 /> 新建查询</ToolButton>
        <span className="toolbar-separator" />
        <ToolButton onClick={openCreate} disabled={!data || busy}><Plus /> 新增记录</ToolButton>
        <ToolButton onClick={() => setInspectorTab('fields')} disabled={!selectedRow || busy}><Pencil /> 编辑</ToolButton>
        <ToolButton onClick={() => setDeleteOpen(true)} disabled={!selectedRow || busy}><Trash2 /> 删除</ToolButton>
        <span className="toolbar-spacer" />
        <ToolButton onClick={() => void loadDatabase(data?.table)} disabled={busy}><RefreshCw className={busy ? 'spin' : ''} /> 刷新</ToolButton>
      </div>

      <section className="workspace">
        <aside className="tree-panel panel">
          <div className="panel-title"><span>数据库对象</span><button aria-label="折叠"><ChevronDown /></button></div>
          <div className="tree-search"><Search /><input value={tableFilter} onChange={(event) => setTableFilter(event.target.value)} aria-label="筛选数据库对象" placeholder="筛选表..." /></div>
          <div className="database-node"><ChevronDown /><Database /> pokeyard <span>{tables.length}</span></div>
          <p className="tree-label">表</p>
          {visibleTables.map((table) => (
            <button key={table.name} className={`tree-item ${table.name === data?.table ? 'selected' : ''}`} onClick={() => void loadDatabase(table.name, `已打开表 ${table.name}`)}>
              <Table2 /><span>{table.name}</span>{table.name === data?.table && <small>{data.count}</small>}
            </button>
          ))}
          {!visibleTables.length && <p className="empty-tree">没有匹配的表</p>}
        </aside>

        <section className="center-stack">
          <div className="data-panel panel">
            <div className="panel-title"><span>{queryRows ? '查询结果' : `表数据 — ${data?.table ?? '—'}`}</span><span className="muted">显示 {visibleRows.length} 行{!queryRows && ` / 共 ${data?.count ?? 0} 行`}</span></div>
            <div className="filter-row"><Search /><input value={filter} onChange={(event) => setFilter(event.target.value)} aria-label="筛选当前结果" placeholder="搜索当前 100 行结果..." /><button onClick={() => setFilter('')}>清除</button></div>
            <div className="table-scroll">
              {visibleColumns.length ? <table><thead><tr><th className="check">#</th>{visibleColumns.map((column) => <th key={column}>{column}</th>)}</tr></thead>
                <tbody>{visibleRows.map((row, index) => <tr key={String(row.__rowid__ ?? data?.primaryKeys.map((key) => row[key]).join(':') ?? index)} className={row === selectedRow ? 'active-row' : ''} onClick={() => !queryRows && selectRecord(row, data?.columns ?? [])}>
                  <td className="check">{index + 1}</td>{visibleColumns.map((column) => <td key={column}>{formatCell(row[column])}</td>)}
                </tr>)}</tbody></table> : <div className="empty-state">{busy ? '正在读取数据…' : '当前没有可显示的数据'}</div>}
            </div>
            <footer className="panel-footer"><span className={status.includes('错误') ? 'error-text' : ''}>{status}</span><span>{elapsed ? `查询耗时 ${elapsed} ms` : '最多显示 100 行'}</span></footer>
          </div>

          <div className="sql-panel panel">
            <div className="panel-title"><span>SQL 控制台 — query_01.sql</span><span className="shortcut">⌘ / Ctrl + Enter 执行</span></div>
            <div className="editor"><div className="line-numbers">{Array.from({ length: lineCount }, (_, index) => <div key={index}>{index + 1}</div>)}</div>
              <textarea ref={sqlRef} value={sql} spellCheck={false} aria-label="SQL 命令编辑器" onChange={(event) => setSql(event.target.value)} onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); void executeSql(); } }} />
            </div>
            <footer className="panel-footer"><span>SQLite / Cloudflare D1 · 单条语句</span><span>{sql.length} 字符</span></footer>
          </div>
        </section>

        <aside className="inspector-panel panel">
          <div className="panel-title"><span>记录检查器</span><span className="record-id">{selectedRow ? `已选记录` : '未选择'}</span></div>
          <div className="inspector-tabs">
            <button className={inspectorTab === 'fields' ? 'active' : ''} onClick={() => setInspectorTab('fields')}>字段</button>
            <button className={inspectorTab === 'schema' ? 'active' : ''} onClick={() => setInspectorTab('schema')}>结构</button>
            <button className={inspectorTab === 'indexes' ? 'active' : ''} onClick={() => setInspectorTab('indexes')}>索引</button>
          </div>
          {inspectorTab === 'fields' && (
            <>
              <form className="record-form" onSubmit={(event) => { event.preventDefault(); void runMutation('update', draft); }}>
                {data?.columns.map((column) => <FieldInput key={column.name} column={column} value={draft[column.name] ?? ''} onChange={(value) => setDraft((current) => ({ ...current, [column.name]: value }))} />)}
                {!selectedRow && <div className="empty-inspector">在表格中选择一条记录以编辑</div>}
              </form>
              <div className="inspector-actions"><Button className="retro-button" variant="outline" size="sm" onClick={() => selectRecord(selectedRow, data?.columns ?? [])} disabled={!selectedRow}>放弃</Button><Button className="retro-button" size="sm" onClick={() => void runMutation('update', draft)} disabled={!selectedRow || busy}>保存更改</Button></div>
            </>
          )}
          {inspectorTab === 'schema' && <div className="schema-view"><pre>{schemaSql || '无建表语句'}</pre><div className="schema-columns">{data?.columns.map((column) => <div key={column.name}><strong>{column.name}</strong><span>{column.type || 'ANY'}{column.pk ? ' · PRIMARY KEY' : ''}{column.notnull ? ' · NOT NULL' : ''}</span></div>)}</div></div>}
          {inspectorTab === 'indexes' && <div className="index-view">{data?.indexes.length ? data.indexes.map((index, i) => <div key={String(index.name ?? i)}><strong>{String(index.name)}</strong><span>{Number(index.unique) ? 'UNIQUE' : 'INDEX'}</span></div>) : <div className="empty-inspector">当前表没有额外索引</div>}</div>}
        </aside>
      </section>

      <footer className="statusbar"><span>Cloudflare D1 · SQLite</span><span>Designed & Engineered by Anuluca. © 2021-2026 Anuluca. All rights reserved.</span></footer>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="retro-dialog" showCloseButton>
          <DialogHeader><DialogTitle>新增记录 — {data?.table}</DialogTitle><DialogDescription>留空字段会使用数据库默认值；NOT NULL 字段须填写。</DialogDescription></DialogHeader>
          <div className="record-form dialog-form">{data?.columns.map((column) => <FieldInput key={column.name} column={column} value={createDraft[column.name] ?? ''} onChange={(value) => setCreateDraft((current) => ({ ...current, [column.name]: value }))} />)}</div>
          <DialogFooter><Button className="retro-button" variant="outline" size="sm" onClick={() => setCreateOpen(false)}>取消</Button><Button className="retro-button" size="sm" onClick={() => void runMutation('insert', createDraft)} disabled={busy}>插入记录</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent className="retro-dialog">
          <AlertDialogHeader><AlertDialogTitle>确认删除这条记录？</AlertDialogTitle><AlertDialogDescription>将从表 {data?.table} 永久删除当前记录。此操作无法撤销。</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel className="retro-button" size="sm">取消</AlertDialogCancel><AlertDialogAction className="retro-button danger-button" size="sm" onClick={() => void runMutation('delete')}>删除</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
