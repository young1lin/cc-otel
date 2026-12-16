package db

import (
	"database/sql"
	"fmt"
	"time"

	"github.com/young1lin/cc-otel/internal/config"

	_ "github.com/ncruces/go-sqlite3/driver"
)

// Pooled-connection hygiene for file databases. Until 2026-12 nothing ever
// recycled a pooled SQLite connection, so one whose private wal-index copy or
// page cache had drifted from the disk lived as long as the daemon: on
// 2026-12-15 an instance up for 8 days rejected a database import and the
// Codex migration four times with SQLITE_CORRUPT ("database disk image is
// malformed") while the same file, driver and target merged cleanly from a
// fresh process; after a plain restart both succeeded (81 s / 19 s,
// live-verified 2026-12-16). Recycling bounds the lifetime of such a
// connection. database/sql closes an expired connection only once it is back
// in the pool — an in-flight batch, import or query is never interrupted.
// Package vars so tests can shorten them. NEVER applied to :memory:, where
// the connection IS the database (see the pin in Init).
var (
	connMaxLifetime = 30 * time.Minute
	connMaxIdleTime = 5 * time.Minute
)

// Init opens the SQLite database at cfg.DBPath, runs schema migrations, and enables WAL mode.
func Init(cfg *config.Config) (*sql.DB, error) {
	db, err := sql.Open("sqlite3", DSN(cfg.DBPath))
	if err != nil {
		return nil, fmt.Errorf("open db: %w", err)
	}

	if err := runMigrations(db); err != nil {
		return nil, fmt.Errorf("migrations: %w", err)
	}

	// WAL mode: allows concurrent reads while writing.
	// synchronous=NORMAL: WAL-safe; OS crash can lose last txn but DB stays consistent.
	// Skipped under CC_OTEL_TEST_NOSYNC, where the DSN already opened every
	// connection with synchronous=OFF (see dsn.go) — re-setting it here would
	// stomp the DSN pragma on this connection.
	// busy_timeout/cache_size/mmap_size/temp_store ride the DSN (dsn.go) so all
	// pooled connections agree from their first statement; not set here.
	if !nosyncEnabled() {
		db.Exec("PRAGMA synchronous=NORMAL")
	}
	db.Exec("PRAGMA journal_mode=WAL")

	// Planner stats: PRAGMA optimize runs a bounded analysis (skips when
	// sqlite_stat1 is fresh — 1ms vs a full ANALYZE's 1.4s on the 535MB
	// bin DB, which was 85-95% of every boot; R4 review A4-F1). It still
	// analyzes after schema/index changes because they bump the schema
	// cookie. Skip failures silently (e.g., empty DB on first boot).
	db.Exec("PRAGMA optimize")

	// In-memory SQLite exists PER CONNECTION: a pooled second connection
	// would open on an empty database and see no tables (2026-11-08 incident:
	// a status-poll query racing an import fanned the pool out, the import
	// then drew the blank connection and failed "no such table"). Pin
	// :memory: to one connection; file databases keep the reader pool.
	if cfg.DBPath == ":memory:" {
		db.SetMaxOpenConns(1)
	} else {
		db.SetMaxOpenConns(4) // Allow concurrent readers; SQLite internal locking serializes writes
		db.SetConnMaxLifetime(connMaxLifetime)
		db.SetConnMaxIdleTime(connMaxIdleTime)
	}
	return db, nil
}

// rebuildDailyAggSQL is the single statement every daily_model_agg rebuild runs
// — the startup service_name migration, the legacy backfill, and
// Repository.RebuildDailyAggregates. One copy so the aggregation cannot drift
// between paths. %[1]s is DefaultServiceName: rows that predate the
// service_name column fold into Claude Code, matching NormalizeServiceName.
const rebuildDailyAggSQL = `
	INSERT INTO daily_model_agg
		(date, model, service_name, input_tokens, output_tokens,
		 cache_read_tokens, cache_creation_tokens, cost_usd, request_count)
	SELECT
		date(timestamp, 'unixepoch', 'localtime'),
		model,
		COALESCE(NULLIF(service_name, ''), '%[1]s'),
		COALESCE(SUM(input_tokens), 0),
		COALESCE(SUM(output_tokens), 0),
		COALESCE(SUM(cache_read_tokens), 0),
		COALESCE(SUM(cache_creation_tokens), 0),
		COALESCE(SUM(cost_usd), 0),
		COUNT(*)
	FROM api_requests
	GROUP BY date(timestamp, 'unixepoch', 'localtime'), model,
	         COALESCE(NULLIF(service_name, ''), '%[1]s')`

func runMigrations(db *sql.DB) error {
	// 1) Create tables.
	_, err := db.Exec(`
		CREATE TABLE IF NOT EXISTS api_requests (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp INTEGER NOT NULL,
			session_id TEXT DEFAULT '',
			user_id TEXT DEFAULT '',
			prompt_id TEXT DEFAULT '',
			prompt_length INTEGER DEFAULT 0,
			model TEXT DEFAULT '',
			actual_model TEXT DEFAULT '',
			input_tokens INTEGER DEFAULT 0,
			output_tokens INTEGER DEFAULT 0,
			cache_read_tokens INTEGER DEFAULT 0,
			cache_creation_tokens INTEGER DEFAULT 0,
			cost_usd INTEGER DEFAULT 0,
			duration_ms INTEGER DEFAULT 0,
			ttft_ms INTEGER DEFAULT 0,
			request_id TEXT DEFAULT '',
			event_name TEXT DEFAULT '',
			event_sequence INTEGER DEFAULT 0,
			speed TEXT DEFAULT '',
			terminal_type TEXT DEFAULT '',
			tool_name TEXT DEFAULT '',
			decision TEXT DEFAULT '',
			source TEXT DEFAULT '',
			service_name TEXT DEFAULT '',
			service_version TEXT DEFAULT '',
			host_arch TEXT DEFAULT '',
			os_type TEXT DEFAULT '',
			os_version TEXT DEFAULT '',
			error_type TEXT DEFAULT '',
			error_message TEXT DEFAULT '',
			error_code INTEGER DEFAULT 0,
			error_retryable INTEGER DEFAULT 0
		);

		CREATE TABLE IF NOT EXISTS user_prompt_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp INTEGER NOT NULL,
			session_id TEXT DEFAULT '',
			user_id TEXT DEFAULT '',
			prompt_id TEXT DEFAULT '',
			prompt_text TEXT DEFAULT '',
			prompt_length INTEGER DEFAULT 0,
			event_sequence INTEGER DEFAULT 0,
			terminal_type TEXT DEFAULT '',
			service_name TEXT DEFAULT '',
			service_version TEXT DEFAULT '',
			host_arch TEXT DEFAULT '',
			os_type TEXT DEFAULT '',
			os_version TEXT DEFAULT ''
		);

		CREATE TABLE IF NOT EXISTS tool_decision_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp INTEGER NOT NULL,
			session_id TEXT DEFAULT '',
			user_id TEXT DEFAULT '',
			prompt_id TEXT DEFAULT '',
			event_sequence INTEGER DEFAULT 0,
			tool_name TEXT DEFAULT '',
			decision TEXT DEFAULT '',
			source TEXT DEFAULT '',
			terminal_type TEXT DEFAULT ''
		);

		CREATE TABLE IF NOT EXISTS tool_result_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp INTEGER NOT NULL,
			session_id TEXT DEFAULT '',
			user_id TEXT DEFAULT '',
			prompt_id TEXT DEFAULT '',
			event_sequence INTEGER DEFAULT 0,
			tool_name TEXT DEFAULT '',
			success INTEGER DEFAULT 0,
			duration_ms INTEGER DEFAULT 0,
			tool_result_size_bytes INTEGER DEFAULT 0,
			decision_source TEXT DEFAULT '',
			decision_type TEXT DEFAULT '',
			terminal_type TEXT DEFAULT ''
		);

		CREATE TABLE IF NOT EXISTS api_error_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp INTEGER NOT NULL,
			session_id TEXT DEFAULT '',
			user_id TEXT DEFAULT '',
			prompt_id TEXT DEFAULT '',
			event_sequence INTEGER DEFAULT 0,
			model TEXT DEFAULT '',
			duration_ms INTEGER DEFAULT 0,
			terminal_type TEXT DEFAULT '',
			error_type TEXT DEFAULT '',
			error_message TEXT DEFAULT '',
			error_code INTEGER DEFAULT 0,
			error_retryable INTEGER DEFAULT 0,
			service_name TEXT DEFAULT '',
			service_version TEXT DEFAULT ''
		);

		CREATE TABLE IF NOT EXISTS otel_metric_points (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp INTEGER NOT NULL,
			metric_name TEXT NOT NULL,
			value REAL NOT NULL,
			session_id TEXT DEFAULT '',
			user_id TEXT DEFAULT '',
			terminal_type TEXT DEFAULT '',
			model TEXT DEFAULT '',
			attr_type TEXT DEFAULT ''
		);

		CREATE TABLE IF NOT EXISTS events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp INTEGER NOT NULL,
			session_id TEXT DEFAULT '',
			user_id TEXT DEFAULT '',
			prompt_id TEXT DEFAULT '',
			prompt_length INTEGER DEFAULT 0,
			event_name TEXT DEFAULT '',
			event_sequence INTEGER DEFAULT 0,
			model TEXT DEFAULT '',
			input_tokens INTEGER DEFAULT 0,
			output_tokens INTEGER DEFAULT 0,
			cache_read_tokens INTEGER DEFAULT 0,
			cache_creation_tokens INTEGER DEFAULT 0,
			cost_usd REAL DEFAULT 0,
			duration_ms INTEGER DEFAULT 0,
			speed TEXT DEFAULT '',
			terminal_type TEXT DEFAULT '',
			tool_name TEXT DEFAULT '',
			decision TEXT DEFAULT '',
			source TEXT DEFAULT '',
			success INTEGER DEFAULT 0,
			tool_result_size_bytes INTEGER DEFAULT 0,
			service_name TEXT DEFAULT '',
			service_version TEXT DEFAULT '',
			host_arch TEXT DEFAULT '',
			os_type TEXT DEFAULT '',
			os_version TEXT DEFAULT '',
			error_type TEXT DEFAULT '',
			error_message TEXT DEFAULT '',
			error_code INTEGER DEFAULT 0,
			error_retryable INTEGER DEFAULT 0
		);

		CREATE TABLE IF NOT EXISTS raw_otlp_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp INTEGER NOT NULL,
			event_type TEXT NOT NULL,
			raw_json TEXT NOT NULL
		);

		-- Pending TTFT spans that arrived before the corresponding api_request log row.
		-- We opportunistically apply these when inserting api_requests (best-effort).
		CREATE TABLE IF NOT EXISTS pending_ttft_spans (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			created_unix INTEGER NOT NULL,
			session_id TEXT NOT NULL,
			model TEXT NOT NULL,
			span_end_unix INTEGER NOT NULL,
			ttft_ms INTEGER NOT NULL,
			raw_json TEXT NOT NULL,
			processed INTEGER NOT NULL DEFAULT 0
		);

		-- Pre-aggregated per-(local-day, model) rollup for Dashboard / Daily queries.
		-- Written alongside api_requests in InsertRequest; dashboard/daily reads hit
		-- at most O(days * models) rows instead of scanning raw requests.
		CREATE TABLE IF NOT EXISTS daily_model_agg (
			date TEXT NOT NULL,
			model TEXT NOT NULL,
			service_name TEXT NOT NULL DEFAULT '',
			input_tokens INTEGER NOT NULL DEFAULT 0,
			output_tokens INTEGER NOT NULL DEFAULT 0,
			cache_read_tokens INTEGER NOT NULL DEFAULT 0,
			cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
			cost_usd INTEGER NOT NULL DEFAULT 0,
			request_count INTEGER NOT NULL DEFAULT 0,
			PRIMARY KEY (date, model, service_name)
		) WITHOUT ROWID;
	`)
	if err != nil {
		return err
	}

	// 2) Create indexes.
	_, err = db.Exec(`
		CREATE UNIQUE INDEX IF NOT EXISTS idx_requests_request_id ON api_requests(request_id) WHERE request_id != '';
		CREATE INDEX IF NOT EXISTS idx_requests_timestamp ON api_requests(timestamp);
		-- AllClient: every Codex read filters service_name + timestamp range;
		-- without this the planner walks idx_requests_timestamp over the whole
		-- (mostly Claude) window and row-fetches each candidate to test
		-- service_name (EXPLAIN QUERY PLAN verified pre/post).
		CREATE INDEX IF NOT EXISTS idx_requests_service_time ON api_requests(service_name, timestamp);
		CREATE INDEX IF NOT EXISTS idx_requests_model ON api_requests(model);
		CREATE INDEX IF NOT EXISTS idx_requests_session ON api_requests(session_id);
		CREATE INDEX IF NOT EXISTS idx_requests_user ON api_requests(user_id);
		-- Composite indexes: range-scan by timestamp then GROUP BY model/session in-place.
		-- Without these, GetDailyStatsByModel / GetSessionStats sort after scanning.
		CREATE INDEX IF NOT EXISTS idx_requests_time_model ON api_requests(timestamp, model);
		CREATE INDEX IF NOT EXISTS idx_requests_time_session ON api_requests(timestamp, session_id);

		CREATE INDEX IF NOT EXISTS idx_user_prompt_time ON user_prompt_events(timestamp);
		CREATE INDEX IF NOT EXISTS idx_user_prompt_user ON user_prompt_events(user_id);

		CREATE INDEX IF NOT EXISTS idx_tool_decision_time ON tool_decision_events(timestamp);
		CREATE INDEX IF NOT EXISTS idx_tool_decision_user ON tool_decision_events(user_id);

		CREATE INDEX IF NOT EXISTS idx_tool_result_time ON tool_result_events(timestamp);
		CREATE INDEX IF NOT EXISTS idx_tool_result_user ON tool_result_events(user_id);

		CREATE INDEX IF NOT EXISTS idx_api_error_time ON api_error_events(timestamp);
		CREATE INDEX IF NOT EXISTS idx_api_error_user ON api_error_events(user_id);

		CREATE INDEX IF NOT EXISTS idx_metric_points_time ON otel_metric_points(timestamp);
		CREATE INDEX IF NOT EXISTS idx_metric_points_name ON otel_metric_points(metric_name);
		CREATE INDEX IF NOT EXISTS idx_metric_points_user ON otel_metric_points(user_id);

		CREATE INDEX IF NOT EXISTS idx_events_time ON events(timestamp);
		CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id);
		CREATE INDEX IF NOT EXISTS idx_events_name ON events(event_name);
		CREATE INDEX IF NOT EXISTS idx_events_prompt ON events(prompt_id);

		CREATE INDEX IF NOT EXISTS idx_raw_otlp_time ON raw_otlp_events(timestamp);

		CREATE INDEX IF NOT EXISTS idx_pending_ttft_lookup ON pending_ttft_spans(processed, session_id, model, span_end_unix);
	`)
	if err != nil {
		return err
	}
	if err := ensureColumn(db, "pending_ttft_spans", "request_id", "TEXT DEFAULT ''"); err != nil {
		return fmt.Errorf("pending ttft request_id migration: %w", err)
	}
	if _, err := db.Exec(`CREATE INDEX IF NOT EXISTS idx_pending_ttft_request ON pending_ttft_spans(processed, request_id)`); err != nil {
		return fmt.Errorf("pending ttft request_id index: %w", err)
	}

	// 2b) AllClient unified columns. Codex used to live in its own codex_*
	// table family; it now merges into the shared tables with
	// service_name='codex'. The new columns are additive (idempotent
	// ensureColumn) so Claude rows just keep their zero/'' defaults.
	unifiedColumns := []struct{ table, column, definition string }{
		{"api_requests", "reasoning_tokens", "INTEGER DEFAULT 0"},
		{"api_requests", "total_tokens", "INTEGER DEFAULT 0"},
		{"api_requests", "http_status", "INTEGER DEFAULT 0"},
		{"api_requests", "endpoint", "TEXT DEFAULT ''"},
		{"api_requests", "conversation_id", "TEXT DEFAULT ''"},
		{"user_prompt_events", "conversation_id", "TEXT DEFAULT ''"},
		{"tool_decision_events", "conversation_id", "TEXT DEFAULT ''"},
		{"tool_decision_events", "call_id", "TEXT DEFAULT ''"},
		{"tool_decision_events", "service_name", "TEXT DEFAULT ''"},
		{"tool_result_events", "conversation_id", "TEXT DEFAULT ''"},
		{"tool_result_events", "call_id", "TEXT DEFAULT ''"},
		{"tool_result_events", "arguments_length", "INTEGER DEFAULT 0"},
		{"tool_result_events", "mcp_server", "TEXT DEFAULT ''"},
		{"tool_result_events", "tool_origin", "TEXT DEFAULT ''"},
		{"tool_result_events", "error_message", "TEXT DEFAULT ''"},
		{"tool_result_events", "service_name", "TEXT DEFAULT ''"},
	}
	for _, c := range unifiedColumns {
		if err := ensureColumn(db, c.table, c.column, c.definition); err != nil {
			return fmt.Errorf("allclient column %s.%s: %w", c.table, c.column, err)
		}
	}

	// 3) Codex tables — completely independent from Claude Code tables.
	// Mirrors api_requests / daily_model_agg structure with codex-specific extras.
	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS codex_api_requests (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp INTEGER NOT NULL,
			session_id TEXT DEFAULT '',
			user_id TEXT DEFAULT '',
			model TEXT DEFAULT '',
			input_tokens INTEGER DEFAULT 0,
			output_tokens INTEGER DEFAULT 0,
			cache_read_tokens INTEGER DEFAULT 0,
			cache_creation_tokens INTEGER DEFAULT 0,
			reasoning_tokens INTEGER DEFAULT 0,
			total_tokens INTEGER DEFAULT 0,
			cost_usd INTEGER DEFAULT 0,
			duration_ms INTEGER DEFAULT 0,
			ttft_ms INTEGER DEFAULT 0,
			http_status INTEGER DEFAULT 0,
			endpoint TEXT DEFAULT '',
			conversation_id TEXT DEFAULT '',
			event_name TEXT DEFAULT '',
			event_sequence INTEGER DEFAULT 0,
			terminal_type TEXT DEFAULT '',
			service_name TEXT DEFAULT '',
			service_version TEXT DEFAULT '',
			host_arch TEXT DEFAULT '',
			os_type TEXT DEFAULT '',
			os_version TEXT DEFAULT '',
			error_message TEXT DEFAULT ''
		);

		CREATE TABLE IF NOT EXISTS codex_daily_model_agg (
			date TEXT NOT NULL,
			model TEXT NOT NULL,
			input_tokens INTEGER NOT NULL DEFAULT 0,
			output_tokens INTEGER NOT NULL DEFAULT 0,
			cache_read_tokens INTEGER NOT NULL DEFAULT 0,
			cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
			reasoning_tokens INTEGER NOT NULL DEFAULT 0,
			total_tokens INTEGER NOT NULL DEFAULT 0,
			cost_usd INTEGER NOT NULL DEFAULT 0,
			request_count INTEGER NOT NULL DEFAULT 0,
			PRIMARY KEY (date, model)
		) WITHOUT ROWID;
	`)
	if err != nil {
		return fmt.Errorf("codex tables: %w", err)
	}

	if err := ensureColumn(db, "codex_api_requests", "total_tokens", "INTEGER DEFAULT 0"); err != nil {
		return fmt.Errorf("codex api total_tokens migration: %w", err)
	}
	if err := ensureColumn(db, "codex_daily_model_agg", "total_tokens", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return fmt.Errorf("codex agg total_tokens migration: %w", err)
	}
	if hasOldTool, err := columnExists(db, "codex_api_requests", "tool_tokens"); err != nil {
		return fmt.Errorf("codex api tool_tokens check: %w", err)
	} else if hasOldTool {
		if _, err := db.Exec(`UPDATE codex_api_requests SET total_tokens = tool_tokens WHERE total_tokens = 0 AND tool_tokens > 0`); err != nil {
			return fmt.Errorf("codex api total_tokens backfill: %w", err)
		}
	}
	if hasOldTool, err := columnExists(db, "codex_daily_model_agg", "tool_tokens"); err != nil {
		return fmt.Errorf("codex agg tool_tokens check: %w", err)
	} else if hasOldTool {
		if _, err := db.Exec(`UPDATE codex_daily_model_agg SET total_tokens = tool_tokens WHERE total_tokens = 0 AND tool_tokens > 0`); err != nil {
			return fmt.Errorf("codex agg total_tokens backfill: %w", err)
		}
	}

	_, err = db.Exec(`
		CREATE INDEX IF NOT EXISTS idx_codex_requests_timestamp ON codex_api_requests(timestamp);
		CREATE INDEX IF NOT EXISTS idx_codex_requests_model     ON codex_api_requests(model);
		CREATE INDEX IF NOT EXISTS idx_codex_requests_session   ON codex_api_requests(session_id);
		CREATE INDEX IF NOT EXISTS idx_codex_requests_time_model   ON codex_api_requests(timestamp, model);
		CREATE INDEX IF NOT EXISTS idx_codex_requests_time_session ON codex_api_requests(timestamp, session_id);
		-- Correlation lookup: find newest zero-token row for (session_id, model)
		CREATE INDEX IF NOT EXISTS idx_codex_requests_pending ON codex_api_requests(session_id, model, input_tokens, output_tokens, id);
	`)
	if err != nil {
		return fmt.Errorf("codex indexes: %w", err)
	}

	// AllClient pool views — UNIFIED semantics (user-directed final state):
	// every client, Codex included, is normalized into api_requests /
	// daily_model_agg, and the generic dashboard endpoints serve ALL of it
	// through these views. The historical name claude_pool_* is kept so the
	// ~15 read queries keep working; the views are now plain mirrors of the
	// unified tables (no service_name filter). Per-source views live on in
	// the /api/codex/* mirror endpoints (service_name='codex'). Recreated on
	// every boot so schema drift can never serve mixed data.
	_, err = db.Exec(`
		DROP VIEW IF EXISTS claude_pool_requests;
		CREATE VIEW claude_pool_requests AS
			SELECT * FROM api_requests;
		DROP VIEW IF EXISTS claude_pool_agg;
		CREATE VIEW claude_pool_agg AS
			SELECT * FROM daily_model_agg;
	`)
	if err != nil {
		return fmt.Errorf("pool views: %w", err)
	}

	// 5) Codex sub-event tables — populated in Task 5 + Task 10.
	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS codex_user_prompt_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp INTEGER NOT NULL,
			session_id TEXT DEFAULT '',
			conversation_id TEXT DEFAULT '',
			prompt_text TEXT DEFAULT '',
			prompt_length INTEGER DEFAULT 0,
			event_sequence INTEGER DEFAULT 0,
			terminal_type TEXT DEFAULT '',
			service_name TEXT DEFAULT '',
			service_version TEXT DEFAULT ''
		);

		CREATE TABLE IF NOT EXISTS codex_tool_decision_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp INTEGER NOT NULL,
			session_id TEXT DEFAULT '',
			conversation_id TEXT DEFAULT '',
			tool_name TEXT DEFAULT '',
			call_id TEXT DEFAULT '',
			decision TEXT DEFAULT '',
			source TEXT DEFAULT '',
			event_sequence INTEGER DEFAULT 0,
			terminal_type TEXT DEFAULT ''
		);

		CREATE TABLE IF NOT EXISTS codex_tool_result_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp INTEGER NOT NULL,
			session_id TEXT DEFAULT '',
			conversation_id TEXT DEFAULT '',
			tool_name TEXT DEFAULT '',
			call_id TEXT DEFAULT '',
			success INTEGER DEFAULT 0,
			duration_ms INTEGER DEFAULT 0,
			arguments_length INTEGER DEFAULT 0,
			output_length INTEGER DEFAULT 0,
			tool_origin TEXT DEFAULT '',
			mcp_server TEXT DEFAULT '',
			error_message TEXT DEFAULT '',
			event_sequence INTEGER DEFAULT 0,
			terminal_type TEXT DEFAULT ''
		);

		CREATE TABLE IF NOT EXISTS codex_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp INTEGER NOT NULL,
			session_id TEXT DEFAULT '',
			conversation_id TEXT DEFAULT '',
			event_name TEXT DEFAULT '',
			event_kind TEXT DEFAULT '',
			model TEXT DEFAULT '',
			duration_ms INTEGER DEFAULT 0,
			error_message TEXT DEFAULT '',
			raw_attrs_json TEXT DEFAULT ''
		);

		CREATE TABLE IF NOT EXISTS codex_raw_otlp_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp INTEGER NOT NULL,
			event_type TEXT NOT NULL,
			raw_json TEXT NOT NULL
		);

		-- Per-token pricing for non-Claude models. Claude entries are intentionally
		-- absent: cost_usd from Claude Code is authoritative and never recomputed.
		-- Seeded from internal/pricing/embed/seed.json on first boot; edited via
		-- the Web UI Pricing Table modal (no automatic refresh).
		CREATE TABLE IF NOT EXISTS model_pricing (
			model             TEXT PRIMARY KEY,
			input_cost        REAL NOT NULL,
			output_cost       REAL NOT NULL,
			cache_read_cost   REAL NOT NULL DEFAULT 0,
			cache_create_cost REAL NOT NULL DEFAULT 0,
			aliases           TEXT NOT NULL DEFAULT '[]',
			source            TEXT NOT NULL,
			fetched_at        INTEGER NOT NULL,
			updated_at        INTEGER NOT NULL
		) WITHOUT ROWID;

		CREATE TABLE IF NOT EXISTS import_ledger (
			uuid TEXT PRIMARY KEY,
			imported_at INTEGER NOT NULL,
			source_db TEXT NOT NULL,
			table_name TEXT NOT NULL
		);
	`)
	if err != nil {
		return fmt.Errorf("codex sub-event tables: %w", err)
	}

	// 6) Codex sub-event indexes.
	_, err = db.Exec(`
		CREATE INDEX IF NOT EXISTS idx_codex_user_prompt_time ON codex_user_prompt_events(timestamp);
		CREATE INDEX IF NOT EXISTS idx_codex_tool_dec_time    ON codex_tool_decision_events(timestamp);
		CREATE INDEX IF NOT EXISTS idx_codex_tool_res_time    ON codex_tool_result_events(timestamp);
		CREATE INDEX IF NOT EXISTS idx_codex_events_time      ON codex_events(timestamp);
		CREATE INDEX IF NOT EXISTS idx_codex_events_session   ON codex_events(session_id);
		CREATE INDEX IF NOT EXISTS idx_codex_events_name      ON codex_events(event_name);
		CREATE INDEX IF NOT EXISTS idx_codex_raw_time         ON codex_raw_otlp_events(timestamp);
		CREATE INDEX IF NOT EXISTS idx_model_pricing_source   ON model_pricing(source);
		CREATE INDEX IF NOT EXISTS idx_import_ledger_table_time ON import_ledger(table_name, imported_at);
	`)
	if err != nil {
		return fmt.Errorf("codex sub-event indexes: %w", err)
	}

	// daily_model_agg: add the service_name dimension so stats can be filtered by
	// telemetry client (Claude Code / OpenCode / Codex-via-proxy / ...). The table
	// is a pure derived cache of api_requests, so a legacy (date, model) table is
	// safely dropped and rebuilt — zero data loss, reversible.
	if has, err := columnExists(db, "daily_model_agg", "service_name"); err != nil {
		return fmt.Errorf("check daily_model_agg.service_name: %w", err)
	} else if !has {
		if _, err := db.Exec(`DROP TABLE IF EXISTS daily_model_agg`); err != nil {
			return fmt.Errorf("drop legacy daily_model_agg: %w", err)
		}
		if _, err := db.Exec(`
			CREATE TABLE daily_model_agg (
				date TEXT NOT NULL,
				model TEXT NOT NULL,
				service_name TEXT NOT NULL DEFAULT '',
				input_tokens INTEGER NOT NULL DEFAULT 0,
				output_tokens INTEGER NOT NULL DEFAULT 0,
				cache_read_tokens INTEGER NOT NULL DEFAULT 0,
				cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
				cost_usd INTEGER NOT NULL DEFAULT 0,
				request_count INTEGER NOT NULL DEFAULT 0,
				PRIMARY KEY (date, model, service_name)
			) WITHOUT ROWID;`); err != nil {
			return fmt.Errorf("recreate daily_model_agg: %w", err)
		}
		if _, err := db.Exec(fmt.Sprintf(rebuildDailyAggSQL, DefaultServiceName)); err != nil {
			return fmt.Errorf("rebuild daily_model_agg from api_requests: %w", err)
		}
	}

	// Backfill: rows without a service_name (legacy data, old imports, or clients
	// that omit it) default to Claude Code. Covers imported DBs too — anything
	// merged into api_requests with an empty service_name gets normalized here on
	// the next start. The partial index below keeps this cheap: after the first
	// run it holds zero rows, so the UPDATE matches in O(rows-changed) instead of
	// scanning api_requests (which retention never prunes) on every boot.
	if _, err := db.Exec(`
		CREATE INDEX IF NOT EXISTS idx_api_requests_empty_service
		ON api_requests(service_name) WHERE service_name = ''`); err != nil {
		return fmt.Errorf("create empty-service_name index: %w", err)
	}
	if res, err := db.Exec(fmt.Sprintf(
		`UPDATE api_requests SET service_name = '%s' WHERE service_name = '' OR service_name IS NULL`, DefaultServiceName)); err != nil {
		return fmt.Errorf("backfill empty service_name: %w", err)
	} else if n, _ := res.RowsAffected(); n > 0 {
		if _, err := db.Exec(`DELETE FROM daily_model_agg`); err != nil {
			return fmt.Errorf("clear daily_model_agg for service backfill: %w", err)
		}
		if _, err := db.Exec(fmt.Sprintf(rebuildDailyAggSQL, DefaultServiceName)); err != nil {
			return fmt.Errorf("rebuild daily_model_agg after service backfill: %w", err)
		}
	}

	return nil
}

func ensureColumn(db *sql.DB, table, column, definition string) error {
	exists, err := columnExists(db, table, column)
	if err != nil {
		return err
	}
	if exists {
		return nil
	}
	_, err = db.Exec(fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s %s", table, column, definition))
	return err
}

func columnExists(db *sql.DB, table, column string) (bool, error) {
	rows, err := db.Query(fmt.Sprintf("PRAGMA table_info(%s)", table))
	if err != nil {
		return false, err
	}
	defer rows.Close()

	for rows.Next() {
		var cid int
		var name, typ string
		var notNull int
		var defaultValue interface{}
		var pk int
		if err := rows.Scan(&cid, &name, &typ, &notNull, &defaultValue, &pk); err != nil {
			return false, err
		}
		if name == column {
			return true, nil
		}
	}
	return false, rows.Err()
}
