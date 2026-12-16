package main

import (
	"database/sql"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/young1lin/cc-otel/internal/config"
)

// TestVacuumDatabaseConvertsFileAndKeepsRollbackCopy pins the one-time
// conversion behind cc-otel vacuum: a file created WITHOUT auto_vacuum (every
// database older than 2026-12) comes back with auto_vacuum=INCREMENTAL, all
// rows intact, smaller on disk, and the original kept as the rollback copy.
func TestVacuumDatabaseConvertsFileAndKeepsRollbackCopy(t *testing.T) {
	path := filepath.Join(t.TempDir(), "v.db")
	legacy, err := sql.Open("sqlite3", "file:"+filepath.ToSlash(path)+"?_pragma=busy_timeout(5000)")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := legacy.Exec("CREATE TABLE api_requests(id INTEGER PRIMARY KEY, v BLOB)"); err != nil {
		t.Fatal(err)
	}
	tx, err := legacy.Begin()
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 6000; i++ {
		if _, err := tx.Exec("INSERT INTO api_requests(v) VALUES(randomblob(400))"); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if _, err := legacy.Exec("DELETE FROM api_requests WHERE id % 2 = 0"); err != nil {
		t.Fatal(err)
	}
	legacy.Close()
	before, _ := os.Stat(path)

	bak, err := vacuumDatabase(path, "test")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(bak); err != nil {
		t.Fatalf("rollback copy missing: %v", err)
	}
	after, _ := os.Stat(path)
	if after.Size() >= before.Size() {
		t.Fatalf("file did not shrink: %d -> %d bytes", before.Size(), after.Size())
	}
	chk, err := sql.Open("sqlite3", "file:"+filepath.ToSlash(filepath.Clean(path))+"?mode=ro")
	if err != nil {
		t.Fatal(err)
	}
	defer chk.Close()
	var mode, rows int
	if err := chk.QueryRow("PRAGMA auto_vacuum").Scan(&mode); err != nil || mode != 2 {
		t.Fatalf("auto_vacuum = %d (err %v), want 2", mode, err)
	}
	if err := chk.QueryRow("SELECT count(*) FROM api_requests").Scan(&rows); err != nil || rows != 3000 {
		t.Fatalf("rows = %d (err %v), want 3000", rows, err)
	}
}

// TestDaemonServingIsConfigAware pins the guard's scope: it must see the
// daemon serving THIS config's port and nothing else. The PID file cannot do
// that — it follows the executable's data dir, not the config, so a second
// instance launched from the same binary is invisible to it.
func TestDaemonServingIsConfigAware(t *testing.T) {
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	_, port, _ := net.SplitHostPort(lis.Addr().String())
	webPort, _ := strconv.Atoi(port)
	closedPort := webPort // a port nobody listens on: take one, then give it back
	probe, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	_, closedPortStr, _ := net.SplitHostPort(probe.Addr().String())
	probe.Close()
	closedPort, _ = strconv.Atoi(closedPortStr)

	cfg := &config.Config{BindHost: "127.0.0.1", WebPort: webPort}
	if serving, err := daemonServing(cfg); err != nil || serving {
		t.Fatalf("nothing listens yet, daemonServing = %t (err %v)", serving, err)
	}
	go http.Serve(lis, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("{}"))
	}))
	defer lis.Close()
	if serving, err := daemonServing(cfg); err != nil || !serving {
		t.Fatalf("daemon up on :%d, daemonServing = %t (err %v)", webPort, serving, err)
	}
	// 0.0.0.0 binds every interface, so the probe must go through loopback.
	if serving, err := daemonServing(&config.Config{BindHost: "0.0.0.0", WebPort: webPort}); err != nil || !serving {
		t.Fatalf("daemon up on 0.0.0.0:%d, daemonServing = %t (err %v)", webPort, serving, err)
	}
	cfg.WebPort = closedPort
	if serving, err := daemonServing(cfg); err != nil || serving {
		t.Fatalf("another instance's port: daemonServing = %t (err %v), want false", serving, err)
	}
}
