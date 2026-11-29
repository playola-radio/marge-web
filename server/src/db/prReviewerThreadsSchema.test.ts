import { assert } from "chai";
import { QueryTypes, Sequelize } from "sequelize";

// Checks the ask-thread tables that migration
// 20261127000000-pr-reviewer-threads.cjs creates. Runs only when DATABASE_URL
// is set, against an already-migrated database (CI's server-db job runs
// `npm run migrate` before `npm test`). It only reads the catalog.
const dbUrl = process.env.DATABASE_URL;

type Column = {
  column_name: string;
  data_type: string;
  is_nullable: string;
  column_default: string | null;
};

const expectedColumns: Record<string, Record<string, [string, boolean]>> = {
  pr_reviewer_threads: {
    id: ["uuid", false],
    run_id: ["uuid", false],
    user_email: ["text", false],
    anchor: ["jsonb", false],
    status: ["text", false],
    activity: ["text", true],
    failure: ["text", true],
    resolved_at: ["timestamp with time zone", true],
    lease_token: ["uuid", true],
    lease_expires_at: ["timestamp with time zone", true],
    attempt: ["integer", false],
    created_at: ["timestamp with time zone", false],
    updated_at: ["timestamp with time zone", false],
  },
  pr_reviewer_thread_messages: {
    id: ["uuid", false],
    thread_id: ["uuid", false],
    seq: ["integer", false],
    role: ["text", false],
    body: ["text", false],
    lookups: ["jsonb", true],
    model: ["text", true],
    created_at: ["timestamp with time zone", false],
  },
};

const foreignKeys: [string, string, string, string][] = [
  ["pr_reviewer_threads", "run_id", "pr_reviewer_runs", "id"],
  ["pr_reviewer_thread_messages", "thread_id", "pr_reviewer_threads", "id"],
];

(dbUrl ? describe : describe.skip)("PR reviewer thread schema", () => {
  let sequelize: Sequelize;

  before(() => {
    sequelize = new Sequelize(dbUrl as string, {
      dialect: "postgres",
      logging: false,
    });
  });
  after(() => sequelize.close());

  const columnsOf = (table: string) =>
    sequelize.query<Column>(
      `SELECT column_name, data_type, is_nullable, column_default
         FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = :table`,
      { replacements: { table }, type: QueryTypes.SELECT },
    );

  const indexesOf = (table: string) =>
    sequelize.query<{ name: string; unique: boolean; columns: string[] }>(
      `SELECT i.relname AS name, ix.indisunique AS unique,
              array_agg(a.attname::text ORDER BY k.ord) AS columns
         FROM pg_index ix
         JOIN pg_class t ON t.oid = ix.indrelid
         JOIN pg_class i ON i.oid = ix.indexrelid
         JOIN pg_namespace n ON n.oid = t.relnamespace
         CROSS JOIN LATERAL unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord)
         JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
        WHERE t.relname = :table AND n.nspname = current_schema()
        GROUP BY i.relname, ix.indisunique`,
      { replacements: { table }, type: QueryTypes.SELECT },
    );

  for (const [table, columns] of Object.entries(expectedColumns)) {
    it(`${table} has the expected columns`, async () => {
      const rows = await columnsOf(table);
      assert.deepEqual(
        Object.fromEntries(
          rows.map((r) => [
            r.column_name,
            [r.data_type, r.is_nullable === "YES"] as [string, boolean],
          ]),
        ),
        columns,
      );
    });

    it(`${table} defaults id to gen_random_uuid()`, async () => {
      const id = (await columnsOf(table)).find((c) => c.column_name === "id");
      assert.strictEqual(id?.column_default, "gen_random_uuid()");
    });
  }

  it("pr_reviewer_threads defaults attempt to 0", async () => {
    const col = (await columnsOf("pr_reviewer_threads")).find(
      (c) => c.column_name === "attempt",
    );
    assert.strictEqual(col?.column_default, "0");
  });

  for (const [table, column, foreignTable, foreignColumn] of foreignKeys) {
    it(`${table}.${column} references ${foreignTable}(${foreignColumn}) ON DELETE CASCADE`, async () => {
      const rows = await sequelize.query(
        `SELECT kcu.column_name, ccu.table_name AS foreign_table,
                ccu.column_name AS foreign_column, rc.delete_rule
           FROM information_schema.table_constraints tc
           JOIN information_schema.key_column_usage kcu
             ON kcu.constraint_name = tc.constraint_name
            AND kcu.table_schema = tc.table_schema
           JOIN information_schema.referential_constraints rc
             ON rc.constraint_name = tc.constraint_name
            AND rc.constraint_schema = tc.table_schema
           JOIN information_schema.constraint_column_usage ccu
             ON ccu.constraint_name = tc.constraint_name
            AND ccu.constraint_schema = tc.table_schema
          WHERE tc.table_schema = current_schema()
            AND tc.table_name = :table
            AND tc.constraint_type = 'FOREIGN KEY'`,
        { replacements: { table }, type: QueryTypes.SELECT },
      );
      assert.deepEqual(rows, [
        {
          column_name: column,
          foreign_table: foreignTable,
          foreign_column: foreignColumn,
          delete_rule: "CASCADE",
        },
      ]);
    });
  }

  const hasIndex = async (table: string, columns: string[], unique = false) => {
    const indexes = await indexesOf(table);
    const match = indexes.find(
      (ix) =>
        (!unique || ix.unique) &&
        JSON.stringify(ix.columns) === JSON.stringify(columns),
    );
    assert.exists(match, JSON.stringify(indexes));
  };

  it("pr_reviewer_threads has an index on (run_id, user_email, created_at)", () =>
    hasIndex("pr_reviewer_threads", ["run_id", "user_email", "created_at"]));

  it("pr_reviewer_threads has an index on (status, lease_expires_at)", () =>
    hasIndex("pr_reviewer_threads", ["status", "lease_expires_at"]));

  it("pr_reviewer_thread_messages has a unique index on (thread_id, seq)", () =>
    hasIndex("pr_reviewer_thread_messages", ["thread_id", "seq"], true));
});
