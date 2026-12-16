package db

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/young1lin/cc-otel/internal/config"
)

func TestMigrationIdempotency(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "test.db")
	cfg := &config.Config{DBPath: dbPath}

	// First Init
	db1, err := Init(cfg)
	if err != nil {
		t.Fatalf("first Init failed: %v", err)
	}
	db1.Close()

	// Second Init on the same DB file must not error
	db2, err := Init(cfg)
	if err != nil {
		t.Fatalf("second Init failed: %v", err)
	}
	db2.Close()
}

func TestInitCreatesImportLedger(t *testing.T) {
	cfg := &config.Config{DBPath: filepath.Join(t.TempDir(), "ledger.db")}
	database, err := Init(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()

	var sqlText string
	err = database.QueryRow(
		`SELECT sql FROM sqlite_master WHERE type='table' AND name='import_ledger'`,
	).Scan(&sqlText)
	if err != nil {
		t.Fatal(err)
	}
	for _, column := range []string{"uuid", "imported_at", "source_db", "table_name"} {
		if !strings.Contains(sqlText, column) {
			t.Fatalf("ledger DDL missing %s: %s", column, sqlText)
		}
	}
}

func TestWALMode(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "test.db")
	cfg := &config.Config{DBPath: dbPath}

	database, err := Init(cfg)
	if err != nil {
		t.Fatalf("Init failed: %v", err)
	}
	defer database.Close()

	var journalMode string
	err = database.QueryRow("PRAGMA journal_mode").Scan(&journalMode)
	if err != nil {
		t.Fatalf("PRAGMA journal_mode query failed: %v", err)
	}
	if journalMode != "wal" {
		t.Errorf("expected journal_mode=wal, got %q", journalMode)
	}
}

func TestInit_CreatesCodexTables(t *testing.T) {
	cfg := &config.Config{DBPath: ":memory:"}
	d, err := Init(cfg)
	if err != nil {
		t.Fatalf("init: %v", err)
	}
	defer d.Close()

	tables := []string{
		"codex_api_requests",
		"codex_daily_model_agg",
		"codex_user_prompt_events",
		"codex_tool_decision_events",
		"codex_tool_result_events",
		"codex_events",
		"codex_raw_otlp_events",
	}
	for _, name := range tables {
		var got string
		err := d.QueryRow(
			`SELECT name FROM sqlite_master WHERE type='table' AND name=?`, name,
		).Scan(&got)
		if err != nil {
			t.Errorf("table %s missing: %v", name, err)
		}
	}
}

// TestFilePoolRecyclesConnections pins the 2026-12-15 fix: a file database's
// pooled connections are recycled (SetConnMaxLifetime), so a connection whose
// in-process SQLite state has drifted cannot outlive the daemon. SQLite TEMP
// tables live per connection, so a probe table vanishing proves the connection
// was replaced. A freshly created file must also carry auto_vacuum=INCREMENTAL
// (the DSN pragma), which is what lets Compact shrink it later.
func TestFilePoolRecyclesConnections(t *testing.T) {
	oldLifetime, oldIdle := connMaxLifetime, connMaxIdleTime
	connMaxLifetime, connMaxIdleTime = 40*time.Millisecond, time.Hour
	t.Cleanup(func() { connMaxLifetime, connMaxIdleTime = oldLifetime, oldIdle })

	cfg := &config.Config{DBPath: filepath.Join(t.TempDir(), "pool.db")}
	database, err := Init(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	ctx := context.Background()

	var mode int
	if err := database.QueryRow("PRAGMA auto_vacuum").Scan(&mode); err != nil || mode != 2 {
		t.Fatalf("fresh file auto_vacuum = %d (err %v), want 2 (INCREMENTAL via DSN)", mode, err)
	}

	conn, err := database.Conn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.ExecContext(ctx, "CREATE TEMP TABLE recycle_probe(v)"); err != nil {
		t.Fatal(err)
	}
	time.Sleep(3 * connMaxLifetime) // expire while checked out: putConn closes it on return
	conn.Close()

	conn, err = database.Conn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_, err = conn.ExecContext(ctx, "SELECT * FROM temp.recycle_probe")
	if err == nil || !strings.Contains(err.Error(), "no such table") {
		t.Fatalf("TEMP table survived an expired connection: connection was not recycled (err %v)", err)
	}
}

// TestMemoryPoolNeverRecycles pins the other half: :memory: databases must not
// get a connection lifetime — there the connection IS the database, and
// recycling would drop every table (same class as the 2026-11-08 incident
// that pinned :memory: to one connection).
func TestMemoryPoolNeverRecycles(t *testing.T) {
	oldLifetime, oldIdle := connMaxLifetime, connMaxIdleTime
	connMaxLifetime, connMaxIdleTime = 40*time.Millisecond, time.Hour
	t.Cleanup(func() { connMaxLifetime, connMaxIdleTime = oldLifetime, oldIdle })

	database, err := Init(&config.Config{DBPath: ":memory:"})
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	ctx := context.Background()

	conn, err := database.Conn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.ExecContext(ctx, "CREATE TEMP TABLE probe(v)"); err != nil {
		t.Fatal(err)
	}
	time.Sleep(3 * connMaxLifetime)
	conn.Close()

	var n int
	if err := database.QueryRow("SELECT count(*) FROM temp.probe").Scan(&n); err != nil {
		t.Fatalf(":memory: connection was recycled (TEMP table gone): %v", err)
	}
}
