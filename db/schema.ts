import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

// 仅用于空数据库的可操作演示数据。接入现有 pokeyard D1 后，管理器会在运行时探测真实表结构。
export const yards = sqliteTable(
  'yards',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    status: text('status').notNull().default('draft'),
    owner: text('owner'),
    metadata: text('metadata'),
    updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
  },
  (table) => [
    check('yards_status_check', sql`${table.status} IN ('active', 'draft', 'archived')`),
    index('idx_yards_status_updated_at').on(table.status, table.updatedAt),
  ],
);
