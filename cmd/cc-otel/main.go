package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/young1lin/cc-otel/internal/api"
	"github.com/young1lin/cc-otel/internal/config"
	"github.com/young1lin/cc-otel/internal/db"
	"github.com/young1lin/cc-otel/internal/logrotate"
	"github.com/young1lin/cc-otel/internal/pricing"
	"github.com/young1lin/cc-otel/internal/receiver"

	"google.golang.org/grpc"
	_ "google.golang.org/grpc/encoding/gzip"
)

var version = "dev"

const legacyCodexEventsCleanupBatchSize = 10_000

func main() {
	if len(os.Args) < 2 {
		printUsage()
		os.Exit(1)
	}

	switch os.Args[1] {
	case "version", "-v", "--version":
		fmt.Printf("cc-otel %s\n", version)
		return
	case "start":
		cmdStart()
	case "restart":
		cmdRestart()
	case "stop":
		cmdStop()
	case "status":
		cmdStatus()
	case "serve":
		cmdServe()
	case "init":
		cmdInit()
	case "install":
		cmdInstall()
	case "cleanup":
		cmdCleanup()
	case "vacuum":
		cmdVacuum()
	default:
		fmt.Fprintf(os.Stderr, "unknown command: %s\n\n", os.Args[1])
		printUsage()
		os.Exit(1)
	}
}

func printUsage() {
	fmt.Fprintf(os.Stderr, "cc-otel %s — Multi-client Token Monitor (Claude Code / Codex / opencode / DSH)\n", version)
	fmt.Fprintln(os.Stderr, "")
	fmt.Fprintln(os.Stderr, "Usage:")
	fmt.Fprintln(os.Stderr, "  cc-otel init                   Generate default config file")
	fmt.Fprintln(os.Stderr, "  cc-otel install                Install binary to ~/.cc-otel/")
	fmt.Fprintln(os.Stderr, "  cc-otel start [-config path]   Start as background daemon")
	fmt.Fprintln(os.Stderr, "  cc-otel restart [-config path] Stop then start (upgrade / reload binary)")
	fmt.Fprintln(os.Stderr, "  cc-otel stop                   Stop the daemon")
	fmt.Fprintln(os.Stderr, "  cc-otel status                 Show daemon status")
	fmt.Fprintln(os.Stderr, "  cc-otel serve [-config path]   Run in foreground (for debugging)")
	fmt.Fprintln(os.Stderr, "  cc-otel cleanup [-config path] Delete old raw/event data per retention_days")
	fmt.Fprintln(os.Stderr, "  cc-otel vacuum [-config path]  One-time compaction; enables online compaction (daemon stopped)")
	fmt.Fprintln(os.Stderr, "")
	fmt.Fprintln(os.Stderr, "Default config: "+config.DefaultConfigPath())
	fmt.Fprintln(os.Stderr, "Default DB:     "+config.DefaultDBPath())
}

// --- start ---

func cmdStart() {
	fs := flag.NewFlagSet("start", flag.ExitOnError)
	cfgPath := fs.String("config", config.DefaultConfigPath(), "path to config file")
	fs.Parse(os.Args[2:])

	pidPath := config.DefaultPIDPath()

	if pid, err := readPID(pidPath); err == nil {
		if processAlive(pid) {
			fmt.Fprintf(os.Stderr, "cc-otel is already running (PID %d)\n", pid)
			os.Exit(1)
		}
		os.Remove(pidPath)
	}

	startDaemon(*cfgPath)
}

// startDaemon launches serve in the background using os.Executable() and writes the PID file.
func startDaemon(cfgPath string) {
	pidPath := config.DefaultPIDPath()

	self, err := os.Executable()
	if err != nil {
		log.Fatalf("failed to find executable: %v", err)
	}

	// Keep logs next to the selected config path (and therefore the data directory).
	logPath := filepath.Join(filepath.Dir(cfgPath), "cc-otel.log")
	logFile, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0644)
	if err != nil {
		log.Fatalf("failed to open log file: %v", err)
	}

	cmd := exec.Command(self, "serve", "-config", cfgPath)
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	setDetachedProcess(cmd)

	if err := cmd.Start(); err != nil {
		logFile.Close()
		log.Fatalf("failed to start daemon: %v", err)
	}
	logFile.Close()

	pid := cmd.Process.Pid
	if err := os.WriteFile(pidPath, []byte(strconv.Itoa(pid)), 0644); err != nil {
		log.Fatalf("failed to write PID file: %v", err)
	}

	time.Sleep(500 * time.Millisecond)
	if processAlive(pid) {
		fmt.Printf("cc-otel started (PID %d)\n", pid)
		fmt.Printf("Web UI: http://localhost:%d\n", defaultPort(cfgPath))
	} else {
		fmt.Fprintf(os.Stderr, "cc-otel failed to start, check logs\n")
		os.Remove(pidPath)
		os.Exit(1)
	}
}

// cmdRestart stops any running daemon, then starts using this executable (same as start).
// Use after `go build` so the new binary is what gets launched as `serve`.
func cmdRestart() {
	fs := flag.NewFlagSet("restart", flag.ExitOnError)
	cfgPath := fs.String("config", config.DefaultConfigPath(), "path to config file")
	fs.Parse(os.Args[2:])

	stopDaemonIfAny()
	time.Sleep(400 * time.Millisecond)

	pidPath := config.DefaultPIDPath()
	if pid, err := readPID(pidPath); err == nil {
		if processAlive(pid) {
			fmt.Fprintf(os.Stderr, "cc-otel is still running after stop (PID %d), try again\n", pid)
			os.Exit(1)
		}
		os.Remove(pidPath)
	}

	startDaemon(*cfgPath)
}

// killProcess sends SIGTERM (Unix) or Kill (Windows) to the given PID.
func killProcess(pid int) {
	proc, err := os.FindProcess(pid)
	if err != nil {
		return
	}
	if runtime.GOOS == "windows" {
		proc.Kill()
	} else {
		if err := proc.Signal(syscall.SIGTERM); err != nil {
			proc.Kill()
		} else {
			time.Sleep(500 * time.Millisecond)
			if processAlive(pid) {
				proc.Kill()
				time.Sleep(300 * time.Millisecond)
			}
		}
	}
}

// stopDaemonIfAny kills the daemon if PID file points to a live process; cleans stale PID file.
// Does not exit the process; used by restart.
func stopDaemonIfAny() {
	pidPath := config.DefaultPIDPath()
	pid, err := readPID(pidPath)
	if err != nil {
		return
	}
	if !processAlive(pid) {
		os.Remove(pidPath)
		return
	}
	killProcess(pid)
	os.Remove(pidPath)
	fmt.Printf("cc-otel stopped (PID %d)\n", pid)
}

// --- stop ---

func cmdStop() {
	pidPath := config.DefaultPIDPath()

	pid, err := readPID(pidPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, "cc-otel is not running (no PID file)")
		os.Exit(1)
	}

	if !processAlive(pid) {
		fmt.Println("cc-otel is not running (stale PID file)")
		os.Remove(pidPath)
		return
	}

	killProcess(pid)
	os.Remove(pidPath)
	fmt.Printf("cc-otel stopped (PID %d)\n", pid)
}

// --- status ---

func cmdStatus() {
	pidPath := config.DefaultPIDPath()

	fmt.Println("=== cc-otel status ===")
	fmt.Printf("Version: %s\n", version)

	// Local config is the fallback source of truth when the daemon is unreachable.
	localCfgPath := config.DefaultConfigPath()
	localCfg, _ := config.Load(localCfgPath)

	pid, pidErr := readPID(pidPath)
	if pidErr != nil {
		printPathsFromLocal(localCfgPath, localCfg)
		fmt.Println("Daemon: not running")
		fmt.Println("No PID file found")
		return
	}
	if !processAlive(pid) {
		printPathsFromLocal(localCfgPath, localCfg)
		fmt.Printf("Daemon: not running (stale PID %d)\n", pid)
		return
	}

	webPort := config.DefaultWebPort()
	otelPort := config.DefaultOTELPort()
	if localCfg != nil {
		if localCfg.WebPort != 0 {
			webPort = localCfg.WebPort
		}
		if localCfg.OTELPort != 0 {
			otelPort = localCfg.OTELPort
		}
	}

	// Ask the running daemon for the authoritative paths + ports. If it answers, use its values.
	remote, remoteOK := fetchDaemonStatus(webPort)
	dbPath := ""
	if remoteOK {
		if remote.WebPort != 0 {
			webPort = remote.WebPort
		}
		if remote.OTELPort != 0 {
			otelPort = remote.OTELPort
		}
		fmt.Printf("Config:  %s\n", remote.ConfigPath)
		fmt.Printf("DB:      %s\n", remote.DBPath)
		dbPath = remote.DBPath
	} else {
		printPathsFromLocal(localCfgPath, localCfg)
		if localCfg != nil {
			dbPath = localCfg.DBPath
		} else {
			dbPath = config.DefaultDBPath()
		}
	}

	fmt.Printf("Daemon PID: %d\n", pid)

	if portOpen(otelPort) {
		fmt.Printf("OTEL Receiver: :%d OK\n", otelPort)
	} else {
		fmt.Printf("OTEL Receiver: :%d NOT RESPONDING\n", otelPort)
	}

	if portOpen(webPort) {
		fmt.Printf("Web UI:        http://localhost:%d OK\n", webPort)
	} else {
		fmt.Printf("Web UI:        http://localhost:%d NOT RESPONDING\n", webPort)
		return
	}

	resp, err := http.Get(fmt.Sprintf("http://localhost:%d/api/dashboard", webPort))
	if err != nil {
		fmt.Println("Dashboard:    unavailable")
		return
	}
	defer resp.Body.Close()

	var dash db.Dashboard
	if err := json.NewDecoder(resp.Body).Decode(&dash); err != nil {
		fmt.Println("Dashboard:    parse error")
		return
	}

	fmt.Println("--- Today ---")
	fmt.Printf("Cost:         $%.4f\n", dash.TotalCostUSD)
	fmt.Printf("Input:        %s tokens\n", formatTokens(dash.TotalInputTokens))
	fmt.Printf("Output:       %s tokens\n", formatTokens(dash.TotalOutputTokens))
	fmt.Printf("Cache Hit:    %.1f%%\n", dash.CacheHitRate*100)
	fmt.Printf("Requests:     %d\n", dash.RequestCount)

	if info, err := os.Stat(dbPath); err == nil {
		fmt.Printf("DB Size:      %.1f MB\n", float64(info.Size())/1024/1024)
	}
}

// printPathsFromLocal prints Config / DB using local discovery, marking the config path
// as "(not found)" when the file is absent so users aren't misled.
func printPathsFromLocal(cfgPath string, cfg *config.Config) {
	if _, err := os.Stat(cfgPath); err != nil {
		fmt.Printf("Config:  %s (not found)\n", cfgPath)
	} else {
		fmt.Printf("Config:  %s\n", cfgPath)
	}
	dbPath := config.DefaultDBPath()
	if cfg != nil && cfg.DBPath != "" {
		dbPath = cfg.DBPath
	}
	fmt.Printf("DB:      %s\n", dbPath)
}

// fetchDaemonStatus asks the running daemon for its authoritative config/db/ports.
func fetchDaemonStatus(webPort int) (api.StatusResponse, bool) {
	var s api.StatusResponse
	client := &http.Client{Timeout: 1500 * time.Millisecond}
	resp, err := client.Get(fmt.Sprintf("http://localhost:%d/api/status", webPort))
	if err != nil {
		return s, false
	}
	defer resp.Body.Close()
	if err := json.NewDecoder(resp.Body).Decode(&s); err != nil {
		return s, false
	}
	return s, true
}

// --- serve (foreground) ---

func cmdServe() {
	fs := flag.NewFlagSet("serve", flag.ExitOnError)
	cfgPath := fs.String("config", config.DefaultConfigPath(), "path to config file")
	fs.Parse(os.Args[2:])

	cfg, err := config.Load(*cfgPath)
	if err != nil {
		log.Fatalf("failed to load config: %v", err)
	}

	// Repoint OpenRouter pricing lookups at a custom API root when configured
	// (openrouter_base_url / CC_OTEL_OPENROUTER_BASE_URL). No-op on the default.
	pricing.SetOpenRouterBaseURL(cfg.OpenRouterBaseURL)

	// Set up rotating log (5 MB cap, keep one backup). Eager open: a
	// read-only data dir must not kill the daemon, but silently discarding
	// every log line is worse — fall back to stderr so startup is diagnosable.
	logPath := filepath.Join(filepath.Dir(*cfgPath), "cc-otel.log")
	lw := logrotate.New(logPath)
	defer lw.Close()
	if err := lw.Open(); err != nil {
		fmt.Fprintf(os.Stderr, "cc-otel: cannot open log file %s: %v — logging to stderr\n", logPath, err)
		log.SetOutput(os.Stderr)
	} else {
		log.SetOutput(lw)
	}
	log.SetFlags(log.LstdFlags | log.Lmicroseconds)
	log.Printf("cc-otel serve starting, log: %s", logPath)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	database, err := db.Init(cfg)
	if err != nil {
		log.Fatalf("failed to init database: %v", err)
	}
	defer database.Close()

	repo := db.NewRepository(database)
	defer repo.Close()

	// One-shot auto-import of the legacy codex_* archive into the unified
	// pool, recorded with exact row-id ranges and purged 30 days later. Runs
	// BEFORE the servers bind so the daemon is the single writer while the
	// ranges are captured; failures log and continue (retried next boot).
	// Hard 30-minute cap, matching the HTTP-side migration ceiling: a huge
	// archive on a slow disk must not make the daemon look dead at startup
	// with no listener bound (R2 review A3-F2).
	autoCtx, autoCancel := context.WithTimeout(ctx, 30*time.Minute)
	if err := autoImportCodex(autoCtx, database, repo, cfg.RetentionDays); err != nil {
		log.Printf("codex auto-import: %v", err)
	}
	autoCancel()

	// Bootstrap daily_model_agg from existing api_requests if agg table is empty.
	if needsRebuild, err := repo.NeedsAggRebuild(ctx); err != nil {
		log.Printf("agg rebuild check error: %v", err)
	} else if needsRebuild {
		log.Println("daily_model_agg is empty or older than the detail data; rebuilding full-range from api_requests...")
		if err := repo.RebuildDailyAggregates(ctx); err != nil {
			log.Printf("agg rebuild error: %v", err)
		} else {
			log.Println("daily_model_agg rebuild complete")
		}
	}

	// Housekeeping at boot, then daily (runMaintenance). Until 2026-12 the
	// retention pass ran ONLY here, so a daemon that stayed up for weeks never
	// pruned anything (production, 8 days up: 1.21M import_ledger rows).
	runMaintenance(ctx, repo, cfg)
	go func() {
		ticker := time.NewTicker(maintenanceInterval)
		defer ticker.Stop()
		for range ticker.C {
			runMaintenance(context.Background(), repo, cfg)
		}
	}()

	// Raw event TTL: aggressive short-lived cleanup for raw_otlp_events ONLY —
	// codex_raw_otlp_events is the frozen archive the migration copies and is
	// deliberately exempt (R5 docs residue). Runs once on startup, then hourly.
	rawTTLDays := cfg.RawTTLDays
	if rawTTLDays <= 0 {
		rawTTLDays = 5
	}
	{
		cutoff := time.Now().Unix() - int64(rawTTLDays)*86400
		n, err := repo.CleanupRaw(ctx, cutoff)
		if err != nil {
			log.Printf("raw TTL cleanup error: %v", err)
		} else if n > 0 {
			log.Printf("raw TTL cleanup: deleted %d raw records older than %d days", n, rawTTLDays)
		}
	}
	go func() {
		ticker := time.NewTicker(1 * time.Hour)
		defer ticker.Stop()
		for range ticker.C {
			cutoff := time.Now().Unix() - int64(rawTTLDays)*86400
			n, err := repo.CleanupRaw(context.Background(), cutoff)
			if err != nil {
				log.Printf("periodic raw TTL cleanup error: %v", err)
			} else if n > 0 {
				log.Printf("periodic raw TTL cleanup: deleted %d raw records older than %d days", n, rawTTLDays)
			}
		}
	}()

	broker := api.NewBroker()

	// Pricing registry: layered lookup (user YAML → model_pricing table →
	// embedded seed). Initialised before the receiver so non-Claude
	// cost_usd recompute kicks in on the very first event we accept.
	priceReg, err := pricing.NewRegistry(ctx, database, cfg)
	if err != nil {
		log.Fatalf("failed to init pricing registry: %v", err)
	}

	grpcSrv := grpc.NewServer()
	otelReceiver := receiver.New(repo, cfg, broker, priceReg)
	otelReceiver.Register(grpcSrv)

	grpcLis, err := net.Listen("tcp", fmt.Sprintf("%s:%d", cfg.BindHost, cfg.OTELPort))
	if err != nil {
		log.Fatalf("failed to listen on gRPC port %d: %v", cfg.OTELPort, err)
	}
	go func() {
		log.Printf("OTEL gRPC receiver listening on :%d", cfg.OTELPort)
		if err := grpcSrv.Serve(grpcLis); err != nil {
			log.Fatalf("gRPC server error: %v", err)
		}
	}()

	// Same three OTLP services over OTLP/HTTP, for clients that cannot speak
	// gRPC (opencode and other AI-SDK apps). Separate port by OTLP convention:
	// 4317 gRPC, 4318 HTTP. Failure here is not fatal — the gRPC receiver and
	// the dashboard stay useful without it. Bind up front rather than inside the
	// goroutine so /api/status can report whether WE own the port; a port probe
	// would happily report healthy while another program squats on it.
	// `otlp_http_port: 0` disables the receiver outright (tools/otlp_dump's
	// convention) — binding ":0" would instead land on a random OS-assigned
	// port while /api/status keeps naming the default.
	var otlpHTTPSrv *http.Server
	var otlpHTTPBound atomic.Bool
	if cfg.OTLPHTTPPort == 0 {
		log.Printf("OTLP/HTTP receiver disabled by config (otlp_http_port: 0)")
	} else {
		otlpHTTPSrv = &http.Server{
			Handler: otelReceiver.HTTPHandler(),
			// Hardening: without header/idle timeouts a silent or hostile peer
			// holds a connection (and its goroutine) forever. WriteTimeout stays
			// unset — OTLP/JSON batches can be large and parsing is streamed.
			ReadHeaderTimeout: 10 * time.Second,
			IdleTimeout:       120 * time.Second,
		}
		otlpLis, err := net.Listen("tcp", fmt.Sprintf("%s:%d", cfg.BindHost, cfg.OTLPHTTPPort))
		if err != nil {
			log.Printf("OTLP/HTTP receiver DISABLED — cannot bind :%d: %v", cfg.OTLPHTTPPort, err)
		} else {
			otlpHTTPBound.Store(true)
			go func() {
				log.Printf("OTLP/HTTP receiver listening on http://localhost:%d", cfg.OTLPHTTPPort)
				if err := otlpHTTPSrv.Serve(otlpLis); err != http.ErrServerClosed {
					log.Printf("OTLP/HTTP server error: %v", err)
					otlpHTTPBound.Store(false)
				}
			}()
		}
	}

	absCfgPath, _ := filepath.Abs(*cfgPath)
	handler := api.NewHandler(repo, broker, cfg, absCfgPath)
	handler.SetVersion(version)
	handler.SetPricer(priceReg)
	handler.SetShutdownContext(ctx)
	handler.SetOTLPHTTPBound(otlpHTTPBound.Load)
	if err := handler.InitImports(); err != nil {
		log.Printf("database import disabled: %v", err)
	}
	defer handler.Close()
	// The production registry implements pricing.Writer (List/Upsert/Delete);
	// expose it to the HTTP layer so /api/pricing CRUD works. If a future
	// registry impl skips the Writer interface, the collection endpoint
	// simply returns 503 rather than crashing at startup.
	if w, ok := priceReg.(pricing.Writer); ok {
		handler.SetPricingWriter(w)
	}
	mux := http.NewServeMux()
	handler.Register(mux)
	webSrv := &http.Server{
		Addr:    fmt.Sprintf("%s:%d", cfg.BindHost, cfg.WebPort),
		Handler: api.HostAllowlistGuard(cfg.BindHost)(loggingMiddleware(api.GzipMiddleware(mux))),
		// SSE streams (dashboard refresh) hold connections open for hours,
		// so IdleTimeout must exceed the SSE heartbeat cadence; WriteTimeout
		// must cover a full SSE lifetime window between writes, hence generous.
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       10 * time.Minute,
		WriteTimeout:      24 * time.Hour,
	}
	go func() {
		log.Printf("Web UI listening on http://localhost:%d", cfg.WebPort)
		if err := webSrv.ListenAndServe(); err != http.ErrServerClosed {
			log.Fatalf("web server error: %v", err)
		}
	}()
	startLegacyCodexEventsCleanup(repo)

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	<-sigCh
	log.Println("shutting down...")

	// Cancel background contexts FIRST: the AllClient migration and import
	// manager derive their contexts from ctx, and handler.Close() joins those
	// goroutines. Without this cancel the join blocks until their own
	// deadlines fire (up to 30 minutes for a migration) before the deferred
	// ctx cancel at the top of main ever runs (LIFO puts it after the join).
	cancel()

	// Graceful stop with timeout to avoid hanging on stuck clients.
	done := make(chan struct{})
	go func() {
		grpcSrv.GracefulStop()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		log.Println("gRPC graceful stop timed out, forcing stop")
		grpcSrv.Stop()
	}

	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutdownCancel()
	if otlpHTTPSrv != nil {
		otlpHTTPSrv.Shutdown(shutdownCtx)
	}
	webSrv.Shutdown(shutdownCtx)
	log.Println("done")
}

type legacyCodexEventsCleaner interface {
	CleanupLegacyCodexEventsBatch(context.Context, int) (int64, error)
}

func cleanupLegacyCodexEvents(ctx context.Context, cleaner legacyCodexEventsCleaner) (int64, error) {
	var total int64
	for {
		deleted, err := cleaner.CleanupLegacyCodexEventsBatch(ctx, legacyCodexEventsCleanupBatchSize)
		if err != nil {
			return total, err
		}
		total += deleted
		if deleted == 0 {
			return total, nil
		}
	}
}

func startLegacyCodexEventsCleanup(cleaner legacyCodexEventsCleaner) {
	go func() {
		total, err := cleanupLegacyCodexEvents(context.Background(), cleaner)
		if err != nil {
			log.Printf("legacy Codex events cleanup failed after deleting %d rows: %v", total, err)
			return
		}
		if total > 0 {
			log.Printf("legacy Codex events cleanup complete: deleted %d rows", total)
		}
	}()
}

// --- helpers ---

func readPID(path string) (int, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return 0, err
	}
	pid, err := strconv.Atoi(string(data))
	if err != nil {
		return 0, fmt.Errorf("invalid PID: %s", data)
	}
	return pid, nil
}

// processAlive is defined in proc_windows.go / proc_unix.go

func portOpen(port int) bool {
	conn, err := net.DialTimeout("tcp", fmt.Sprintf("localhost:%d", port), 1*time.Second)
	if err != nil {
		return false
	}
	conn.Close()
	return true
}

func defaultPort(cfgPath string) int {
	cfg, err := config.Load(cfgPath)
	if err != nil {
		return config.DefaultWebPort()
	}
	return cfg.WebPort
}

func formatTokens(n int64) string {
	if n >= 1000000 {
		return fmt.Sprintf("%.1fM", float64(n)/1000000)
	}
	if n >= 1000 {
		return fmt.Sprintf("%.1fK", float64(n)/1000)
	}
	return strconv.FormatInt(n, 10)
}

// --- init ---

func cmdInit() {
	cfgPath := config.DefaultConfigPath()

	if _, err := os.Stat(cfgPath); err == nil {
		fmt.Printf("Config already exists: %s\n", cfgPath)
		fmt.Println("Delete it first if you want to regenerate.")
		os.Exit(1)
	}

	content := fmt.Sprintf(`# cc-otel configuration
# Edit this file to customize cc-otel behavior.
# Restart the daemon after changes: cc-otel restart   (or: stop && start)

# OTLP gRPC receiver port
# Claude Code sends telemetry to this port.
# Set OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:<otel_port> in Claude Code env.
otel_port: 4317

# OTLP/HTTP receiver port (same three services as otel_port, over HTTP).
# For clients that cannot speak gRPC — e.g. opencode and other AI SDK apps.
# Set OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:<otlp_http_port> in their env.
otlp_http_port: 4318

# Web UI port
# Access the dashboard at http://localhost:<web_port>
web_port: 8899

# SQLite database path (~ is expanded to home directory)
db_path: %s

# Model name mapping: map a local/proxy model name to the Claude model it uses.
# This lets you see the "actual" model name in the dashboard.
# Format: local_name: claude_model_id
# Example:
#   model_mapping:
#     my-proxy: claude-opus-4-6
#     glm-5: claude-sonnet-4-6
model_mapping: {}
`, config.DefaultDBPath())

	if err := os.MkdirAll(filepath.Dir(cfgPath), 0755); err != nil {
		log.Fatalf("failed to create config dir: %v", err)
	}
	if err := os.WriteFile(cfgPath, []byte(content), 0644); err != nil {
		log.Fatalf("failed to write config: %v", err)
	}
	fmt.Printf("Config written to: %s\n", cfgPath)
	fmt.Println("Edit it as needed, then run: cc-otel start")
}

// --- install ---
// Copies the executable to ~/.cc-otel/ and ensures the data directory exists.
// Cross-platform: works on Windows, macOS, and Linux.
func cmdInstall() {
	binDir := config.DefaultBinDir()
	if binDir == "" {
		log.Fatalf("failed to determine install dir")
	}

	// On Windows, we must not overwrite a running executable. Best effort stop
	// first. This also un-locks the legacy directory when upgrading a pre-v0.1.0
	// install: the first DefaultBinDir() above may have had to keep using it
	// because the old daemon held its files, so re-resolve afterwards and let
	// the migration to ~/.cc-otel retry now that nothing is running.
	stopDaemonIfAny()
	time.Sleep(500 * time.Millisecond)
	binDir = config.DefaultBinDir()
	if binDir == "" {
		log.Fatalf("failed to determine install dir")
	}
	if err := os.MkdirAll(binDir, 0755); err != nil {
		log.Fatalf("failed to create bin dir: %v", err)
	}

	self, err := os.Executable()
	if err != nil {
		log.Fatalf("failed to find executable: %v", err)
	}

	exeName := "cc-otel"
	if runtime.GOOS == "windows" {
		exeName = "cc-otel.exe"
	}
	dstExe := filepath.Join(binDir, exeName)

	in, err := os.Open(self)
	if err != nil {
		log.Fatalf("failed to open self: %v", err)
	}
	defer in.Close()

	out, err := os.Create(dstExe)
	if err != nil {
		log.Fatalf("failed to create %s: %v", dstExe, err)
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		log.Fatalf("failed to write %s: %v", dstExe, err)
	}
	if err := out.Close(); err != nil {
		log.Fatalf("failed to close %s: %v", dstExe, err)
	}

	// Make executable on Unix
	if runtime.GOOS != "windows" {
		os.Chmod(dstExe, 0755)
	}

	fmt.Printf("Installed: %s\n", dstExe)
	fmt.Printf("Config:    %s\n", config.DefaultConfigPath())
	fmt.Printf("DB:        %s\n", config.DefaultDBPath())
	fmt.Println("Next: cc-otel start")
}

// --- cleanup / maintenance ---

// maintenanceInterval is how often runMaintenance repeats. The boot pass runs
// at once, so the daily pass lands at the same clock time every day.
const maintenanceInterval = 24 * time.Hour

// maintenanceCompactSteps caps one pass at 50 × compactStepPages (≈200 MB at
// 4096 B pages); a larger backlog finishes over the following days.
const maintenanceCompactSteps = 50

// runMaintenance is the periodic housekeeping: retention (event tables older
// than retention_days), the import_ledger window (ledger_retention_days) and
// online compaction (Repository.Compact). Each phase logs only when it did
// something, so a quiet day is a quiet log.
func runMaintenance(ctx context.Context, repo *db.Repository, cfg *config.Config) {
	now := time.Now().Unix()
	if cfg.RetentionDays > 0 {
		n, err := repo.Cleanup(ctx, now-int64(cfg.RetentionDays)*86400)
		if err != nil {
			log.Printf("retention cleanup error: %v", err)
		} else if n > 0 {
			log.Printf("retention cleanup: deleted %d records older than %d days", n, cfg.RetentionDays)
		}
	}
	if cfg.LedgerRetentionDays > 0 {
		n, err := repo.CleanupLedger(ctx, now-int64(cfg.LedgerRetentionDays)*86400)
		if err != nil {
			log.Printf("import_ledger cleanup error: %v", err)
		} else if n > 0 {
			log.Printf("import_ledger cleanup: pruned %d rows older than %d days", n, cfg.LedgerRetentionDays)
		}
	}
	res, err := repo.Compact(ctx, maintenanceCompactSteps)
	switch {
	case err != nil:
		log.Printf("compaction error: %v", err)
	case !res.Enabled:
		log.Printf("compaction skipped: database file predates auto_vacuum (run `cc-otel vacuum` once, daemon stopped, to enable online compaction)")
	case res.FreedPages > 0 || !res.Checkpointed:
		log.Printf("compaction: freed %d pages (%.1f MB), checkpoint=%t", res.FreedPages, float64(res.FreedPages*4096)/1024/1024, res.Checkpointed)
	}
}

func cmdCleanup() {
	fs := flag.NewFlagSet("cleanup", flag.ExitOnError)
	cfgPath := fs.String("config", config.DefaultConfigPath(), "path to config file")
	fs.Parse(os.Args[2:])

	cfg, err := config.Load(*cfgPath)
	if err != nil {
		log.Fatalf("failed to load config: %v", err)
	}
	if cfg.RetentionDays <= 0 && cfg.LedgerRetentionDays <= 0 {
		fmt.Println("retention_days and ledger_retention_days are 0 (disabled), nothing to clean up")
		return
	}

	database, err := db.Init(cfg)
	if err != nil {
		log.Fatalf("failed to init database: %v", err)
	}
	defer database.Close()

	repo := db.NewRepository(database)
	defer repo.Close()
	now := time.Now().Unix()
	if cfg.RetentionDays > 0 {
		n, err := repo.Cleanup(context.Background(), now-int64(cfg.RetentionDays)*86400)
		if err != nil {
			log.Fatalf("cleanup failed: %v", err)
		}
		fmt.Printf("Cleaned up %d records older than %d days\n", n, cfg.RetentionDays)
	}
	if cfg.LedgerRetentionDays > 0 {
		n, err := repo.CleanupLedger(context.Background(), now-int64(cfg.LedgerRetentionDays)*86400)
		if err != nil {
			log.Fatalf("import_ledger cleanup failed: %v", err)
		}
		fmt.Printf("Pruned %d import_ledger rows older than %d days\n", n, cfg.LedgerRetentionDays)
	}
}

// --- vacuum ---

// cmdVacuum performs the one-time conversion that lets the daemon compact the
// database online. PRAGMA auto_vacuum=INCREMENTAL only takes effect on an
// empty file or through a VACUUM, and a live VACUUM would hold the writer for
// minutes on a 900 MB database (receiver inserts would exhaust busy_timeout),
// so the conversion is an offline VACUUM INTO + swap with the daemon stopped.
func cmdVacuum() {
	fs := flag.NewFlagSet("vacuum", flag.ExitOnError)
	cfgPath := fs.String("config", config.DefaultConfigPath(), "path to config file")
	fs.Parse(os.Args[2:])

	cfg, err := config.Load(*cfgPath)
	if err != nil {
		log.Fatalf("failed to load config: %v", err)
	}
	if serving, err := daemonServing(cfg); err != nil {
		log.Fatalf("cannot tell whether a daemon serves this config: %v", err)
	} else if serving {
		log.Fatalf("cc-otel is already answering on %s — run `cc-otel stop` first; the file is swapped by rename", webAddr(cfg))
	}
	if cfg.DBPath == ":memory:" {
		log.Fatalf("nothing to vacuum: db_path is :memory:")
	}
	backup, err := vacuumDatabase(cfg.DBPath, time.Now().Format("20060102-150405"))
	if err != nil {
		log.Fatalf("vacuum failed: %v", err)
	}
	fmt.Printf("Vacuumed %s\nRollback copy: %s\nNext: cc-otel start\n", cfg.DBPath, backup)
}

// daemonServing reports whether something already answers HTTP on this
// config's web port — i.e. whether a daemon serving THIS config is up. The PID
// file follows the executable's data dir (bin/ for a dev build, ~/.cc-otel/ for
// an installed one), not the -config, so it cannot tell two instances launched
// from the same binary apart; and since connections are recycled a quiet daemon
// can hold the file unopened, so a rename probe is no proof either. The port is
// the one thing two instances can never share.
func daemonServing(cfg *config.Config) (bool, error) {
	host := cfg.BindHost
	if ip := net.ParseIP(host); host == "" || ip.IsUnspecified() {
		host = "127.0.0.1"
	}
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get("http://" + webAddr(cfg) + "/api/health")
	if err != nil {
		return false, nil // nothing answers on the configured port
	}
	defer resp.Body.Close()
	io.Copy(io.Discard, resp.Body)
	return true, nil
}

func webAddr(cfg *config.Config) string {
	return net.JoinHostPort(cfg.BindHost, strconv.Itoa(cfg.WebPort))
}

// vacuumDatabase rewrites path in place with auto_vacuum=INCREMENTAL: VACUUM
// INTO <path>.vacuuming, verify the copy (quick_check ok, auto_vacuum=2,
// api_requests row count identical), then rename the original to
// <path>.bak-pre-vacuum-<ts> — with its -wal, which holds any un-checkpointed
// frames — and the new file into place. A rename that fails (Windows: the
// file is still open) aborts before anything moves, so the original is never
// at risk. Returns the backup path.
func vacuumDatabase(path, ts string) (string, error) {
	out := path + ".vacuuming"
	for _, stale := range []string{out, out + "-wal", out + "-shm"} {
		if err := os.Remove(stale); err != nil && !os.IsNotExist(err) {
			return "", fmt.Errorf("remove stale %s: %w", stale, err)
		}
	}
	src, err := sql.Open("sqlite3", db.DSN(path))
	if err != nil {
		return "", fmt.Errorf("open %s: %w", path, err)
	}
	src.SetMaxOpenConns(1)
	t0 := time.Now()
	if _, err := src.Exec("PRAGMA auto_vacuum=INCREMENTAL"); err != nil {
		src.Close()
		return "", fmt.Errorf("set auto_vacuum: %w", err)
	}
	outURI := strings.ReplaceAll(filepath.ToSlash(filepath.Clean(out)), "'", "''")
	if _, err := src.Exec("VACUUM INTO '" + outURI + "'"); err != nil {
		src.Close()
		return "", fmt.Errorf("vacuum into: %w", err)
	}
	// Row-count reconciliation; a database without api_requests skips it.
	var srcCount int64
	countErr := src.QueryRow("SELECT count(*) FROM api_requests").Scan(&srcCount)
	if err := src.Close(); err != nil {
		return "", fmt.Errorf("close source: %w", err)
	}
	if err := os.Remove(path + "-shm"); err != nil && !os.IsNotExist(err) {
		return "", fmt.Errorf("remove stale shm: %w", err)
	}
	chk, err := sql.Open("sqlite3", "file:"+filepath.ToSlash(filepath.Clean(out))+"?mode=ro")
	if err != nil {
		return "", fmt.Errorf("open vacuumed copy: %w", err)
	}
	defer chk.Close()
	chk.SetMaxOpenConns(1)
	var quick string
	if err := chk.QueryRow("PRAGMA quick_check").Scan(&quick); err != nil || quick != "ok" {
		return "", fmt.Errorf("vacuumed copy failed quick_check: %q (err %v)", quick, err)
	}
	var mode int
	if err := chk.QueryRow("PRAGMA auto_vacuum").Scan(&mode); err != nil || mode != 2 {
		return "", fmt.Errorf("vacuumed copy auto_vacuum=%d (err %v), want 2", mode, err)
	}
	if countErr == nil {
		var outCount int64
		if err := chk.QueryRow("SELECT count(*) FROM api_requests").Scan(&outCount); err != nil || outCount != srcCount {
			return "", fmt.Errorf("api_requests count %d in vacuumed copy, source has %d (err %v)", outCount, srcCount, err)
		}
	}
	if err := chk.Close(); err != nil {
		return "", fmt.Errorf("close copy: %w", err)
	}
	before, _ := os.Stat(path)
	after, _ := os.Stat(out)
	bak := path + ".bak-pre-vacuum-" + ts
	if err := os.Rename(path, bak); err != nil {
		return "", fmt.Errorf("move original aside: %w", err)
	}
	if _, err := os.Stat(path + "-wal"); err == nil {
		if err := os.Rename(path+"-wal", bak+"-wal"); err != nil {
			return "", fmt.Errorf("move original wal aside: %w", err)
		}
	}
	if err := os.Rename(out, path); err != nil {
		return "", fmt.Errorf("move vacuumed file into place (original kept at %s): %w", bak, err)
	}
	fmt.Printf("Vacuumed in %s: %s -> %s\n", time.Since(t0).Round(time.Millisecond), sizeMB(before), sizeMB(after))
	return bak, nil
}

func sizeMB(info os.FileInfo) string {
	if info == nil {
		return "?"
	}
	return fmt.Sprintf("%.1f MB", float64(info.Size())/1024/1024)
}

// --- middleware ---

func loggingMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// SSE is long-lived; log at connect time, not on disconnect.
		if r.URL.Path == "/api/events" {
			log.Printf("%s %s (sse)", r.Method, r.URL.Path)
			next.ServeHTTP(w, r)
			return
		}
		start := time.Now()
		next.ServeHTTP(w, r)
		log.Printf("%s %s %s", r.Method, r.URL.Path, time.Since(start))
	})
}
