#!/usr/bin/env python3
"""Antigravity -> cc-otel usage bridge (PostInvocation / Stop hook).

Antigravity (App, IDE, and `agy` CLI) has no built-in OTLP exporter, and its
hook payloads carry no token counts. This script registers on Antigravity's
passive `PostInvocation` and `Stop` lifecycle events, validates that the caller
matches Antigravity's hook contract and `.gemini/antigravity*` brain layout,
strips prompt/tool text immediately, and spawns a detached background worker to
incrementally sweep `transcript_full.jsonl` (or `transcript.jsonl`) and ship
usage-only `api_request` OTLP/HTTP JSON records to cc-otel (`:4318/v1/logs`).

Usage:
  python scripts/antigravity-usage-hook.py --install       # register in ~/.gemini/config/hooks.json
  python scripts/antigravity-usage-hook.py --uninstall     # remove registration (keeps backup)
  python scripts/antigravity-usage-hook.py --replay-failed # retry failed spools
  python scripts/antigravity-usage-hook.py --backfill      # backfill unsent transcripts

Environment overrides:
  CC_OTEL_OTLP_URL              Target logs endpoint (default: http://127.0.0.1:4318/v1/logs)
  CC_OTEL_ANTIGRAVITY_SERVICE   Resource service.name (default: antigravity; never "codex")
  CC_OTEL_HOOK_DEBUG            Set to "1" for stderr diagnostics during CLI/manual runs

Design invariants:
  - Antigravity-only: rejects non-Antigravity payloads (e.g. Claude Code / CodeBuddy
    snake_case schemas, vanilla Gemini CLI paths, or paths outside ~/.gemini/antigravity*).
  - Privacy-first: never persists `lastUserInput`, prompts, or tool results.
  - Model identity: thinking-level suffixes Antigravity bakes into the model id
    (`gemini-3.8-flash-high`, `gemini-4-neon-xhigh`) are stripped before export,
    so one model stays one dashboard row (`normalize_model`).
  - Fail-open: hook mode always outputs `{}` and exits 0 so it never blocks a turn.
  - At-least-once safe: per-conversation cursor commits ONLY after HTTP 2xx with
    zero rejected records; cc-otel deduplicates on deterministic `request_id`.
"""

from contextlib import contextmanager
from datetime import datetime, timezone
import glob
import gzip
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlparse, urlunparse
import uuid

HOOK_KEY = "cc-otel-antigravity"
HOOK_EVENTS = ("PostInvocation", "Stop")
ANTIGRAVITY_DIR_NAMES = ("antigravity", "antigravity-cli", "antigravity-ide")
TRANSCRIPT_FILENAMES = ("transcript_full.jsonl", "transcript.jsonl")

# Thinking-level segments Antigravity appends to a model id in transcripts and
# hook payloads. They describe the request, not the model's identity: kept, they
# split one model into several dashboard rows and miss pricing lookups. Matched
# as whole trailing segments only, so name parts such as "flash" or "lite" are
# never touched (same approach as internal/cursorimport.NormalizeCursorModel).
MODEL_MODE_SEGMENTS = ("minimal", "low", "medium", "high", "xhigh")

DEFAULT_ENDPOINT = "http://127.0.0.1:4318/v1/logs"
DEFAULT_SERVICE_NAME = "antigravity"
BRIDGE_VERSION = "0.1.0"

STATE_DIR = os.path.join(os.path.expanduser("~"), ".gemini", "state", "cc-otel-hook")
CURSORS_DIR = os.path.join(STATE_DIR, "cursors")
SPOOL_DIR = os.path.join(STATE_DIR, "spool")
FAILED_DIR = os.path.join(STATE_DIR, "failed")
HOOKS_CONFIG_PATH = os.path.join(os.path.expanduser("~"), ".gemini", "config", "hooks.json")

SPOOL_MAX_AGE_S = 3600
FAILED_KEEP = 200
CHUNK_SIZE = 200


def _debug(msg: str) -> None:
    if os.environ.get("CC_OTEL_HOOK_DEBUG") == "1":
        sys.stderr.write("[cc-otel-antigravity] %s\n" % msg)


def resolve_endpoint(raw_url: str = "") -> str:
    """Return the full OTLP/HTTP /v1/logs URL."""
    val = (raw_url or os.environ.get("CC_OTEL_OTLP_URL") or DEFAULT_ENDPOINT).strip()
    if not val:
        val = DEFAULT_ENDPOINT
    if not val.startswith(("http://", "https://")):
        val = "http://" + val
    parsed = urlparse(val)
    path = parsed.path or ""
    if path in ("", "/"):
        parsed = parsed._replace(path="/v1/logs")
    return urlunparse(parsed)


def resolve_service_name(raw_name: str = "") -> str:
    """Return service.name; guard against empty or 'codex' misrouting."""
    val = (raw_name or os.environ.get("CC_OTEL_ANTIGRAVITY_SERVICE") or DEFAULT_SERVICE_NAME).strip()
    if not val or "codex" in val.lower():
        return DEFAULT_SERVICE_NAME
    return val


def _antigravity_roots() -> list:
    home_gemini = os.path.join(os.path.expanduser("~"), ".gemini")
    return [os.path.realpath(os.path.join(home_gemini, name)) for name in ANTIGRAVITY_DIR_NAMES]


def _has_parent_ref(path: str) -> bool:
    norm = path.replace("\\", "/")
    return ".." in norm.split("/")


def _is_under_root(resolved_path: str, root: str) -> bool:
    try:
        return os.path.commonpath([os.path.normcase(resolved_path), os.path.normcase(root)]) == os.path.normcase(root)
    except ValueError:
        return False


def _match_brain_conversation(path: str, conv_id: str, roots: list = None):
    """Verify `path` resides under `<agy_root>/brain/<conv_id>/...` without traversal.

    Returns the normalized `(root, brain_conv_dir)` tuple, or None when invalid.
    """
    if not path or not isinstance(path, str) or _has_parent_ref(path):
        return None
    if not conv_id or "/" in conv_id or "\\" in conv_id or conv_id in (".", ".."):
        return None
    resolved = os.path.realpath(path)
    for root in (roots if roots is not None else _antigravity_roots()):
        brain_conv = os.path.realpath(os.path.join(root, "brain", conv_id))
        if _is_under_root(resolved, brain_conv):
            return root, brain_conv
    return None


def is_antigravity_payload(payload: dict, expected_event: str = "", roots: list = None) -> bool:
    """Enforce Antigravity-only hook invocation using camelCase schema + path isolation."""
    if not isinstance(payload, dict):
        return False
    # Reject snake_case payloads from Claude Code / CodeBuddy / other hook runners.
    if any(k in payload for k in ("session_id", "transcript_path", "hook_event_name")):
        return False
    hook_event = payload.get("hookEventName")
    if hook_event not in HOOK_EVENTS:
        return False
    if expected_event and hook_event != expected_event:
        return False

    conv_id = payload.get("conversationId")
    transcript_path = payload.get("transcriptPath")
    artifact_dir = payload.get("artifactDirectoryPath")
    if not isinstance(conv_id, str) or not conv_id.strip():
        return False
    if not _match_brain_conversation(transcript_path, conv_id, roots=roots):
        return False
    if os.path.basename(transcript_path.replace("\\", "/")) not in TRANSCRIPT_FILENAMES:
        return False
    if not _match_brain_conversation(artifact_dir, conv_id, roots=roots):
        return False
    return True


def _sanitize_spool_payload(payload: dict) -> dict:
    """Retain only routing/metadata fields; strip prompts and tool content immediately."""
    out = {
        "conversationId": str(payload.get("conversationId") or ""),
        "hookEventName": str(payload.get("hookEventName") or ""),
        "transcriptPath": str(payload.get("transcriptPath") or ""),
        "artifactDirectoryPath": str(payload.get("artifactDirectoryPath") or ""),
    }
    if payload.get("modelName"):
        out["modelName"] = str(payload["modelName"])
    return out


def _read_stdin_payload() -> dict:
    """Decode hook stdin as UTF-8 bytes regardless of host console codepage."""
    try:
        if hasattr(sys.stdin, "buffer"):
            raw = sys.stdin.buffer.read().decode("utf-8", errors="replace")
        else:
            raw = sys.stdin.read()
        parsed = json.loads(raw) if raw.strip() else {}
        return parsed if isinstance(parsed, dict) else {}
    except Exception:
        return {}


@contextmanager
def file_lock(lock_path: str, timeout: float = 5.0):
    """Advisory cross-process lock using msvcrt on Windows and flock on POSIX."""
    os.makedirs(os.path.dirname(lock_path), exist_ok=True)
    fh = open(lock_path, "a+b")
    locked = False
    deadline = time.monotonic() + timeout
    try:
        fh.seek(0, os.SEEK_END)
        if fh.tell() == 0:
            fh.write(b"\0")
            fh.flush()
        while True:
            try:
                fh.seek(0)
                if os.name == "nt":
                    import msvcrt
                    msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                locked = True
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise TimeoutError("lock timeout: %s" % lock_path)
                time.sleep(0.02)
        yield
    finally:
        if locked:
            try:
                fh.seek(0)
                if os.name == "nt":
                    import msvcrt
                    msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
            except OSError:
                pass
        fh.close()


def _read_json(path: str, default):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return default


def _write_json_atomic(path: str, obj, indent=None) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = "%s.%d.%s.tmp" % (path, os.getpid(), uuid.uuid4().hex[:6])
    try:
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(obj, fh, ensure_ascii=False, indent=indent)
            if indent is not None:
                fh.write("\n")
        os.replace(tmp, path)
    except Exception:
        try:
            if os.path.exists(tmp):
                os.remove(tmp)
        except OSError:
            pass


def _norm_transcript_key(path: str) -> str:
    return os.path.normcase(os.path.normpath(path))


def _cursor_paths(transcript_path: str) -> tuple:
    digest = hashlib.sha1(_norm_transcript_key(transcript_path).encode("utf-8")).hexdigest()[:16]
    return (
        os.path.join(CURSORS_DIR, digest + ".json"),
        os.path.join(CURSORS_DIR, digest + ".lock"),
    )


def _read_cursor(cursor_path: str) -> tuple:
    state = _read_json(cursor_path, None)
    if isinstance(state, dict):
        return int(state.get("lines") or 0), state.get("last_model_ns")
    return 0, None


def parse_created_at(value):
    """Parse an ISO-8601 timestamp into unix nanoseconds, or None."""
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return int(dt.timestamp() * 1e9)
    except Exception:
        return None


def is_antigravity_step(obj: dict) -> bool:
    """Verify the transcript line matches Antigravity's step ledger structure."""
    if not isinstance(obj, dict) or "input_tokens" not in obj:
        return False
    return (
        obj.get("type") == "PLANNER_RESPONSE"
        or obj.get("source") == "MODEL"
        or "step_index" in obj
    )


def transcript_model_steps(transcript_path: str, cursor: int) -> tuple:
    """Return (steps, total_lines) beyond `cursor` for completed LF-terminated lines."""
    try:
        with open(transcript_path, "rb") as fh:
            raw = fh.read()
    except OSError:
        return [], cursor
    if not raw:
        return [], 0
    last_nl = raw.rfind(b"\n")
    if last_nl == -1:
        return [], cursor
    lines = raw[:last_nl + 1].decode("utf-8", errors="replace").split("\n")[:-1]
    total = len(lines)
    if total < cursor:
        cursor = 0
    steps = []
    for i in range(cursor, total):
        line = lines[i]
        if not line:
            continue
        try:
            obj = json.loads(line)
        except Exception:
            continue
        if not is_antigravity_step(obj):
            continue
        inp = int(obj.get("input_tokens") or 0)
        out = int(obj.get("output_tokens") or 0)
        cache_read = int(obj.get("cache_read_tokens") or 0)
        cache_create = int(obj.get("cache_creation_tokens") or 0)
        if inp == 0 and out == 0 and cache_read == 0 and cache_create == 0:
            continue
        if obj.get("status") in ("PENDING", "RUNNING") and inp == 0 and out == 0:
            continue
        steps.append({
            "step_index": obj.get("step_index", i),
            "created_ns": parse_created_at(obj.get("created_at")) or time.time_ns(),
            "model": obj.get("model") or "",
            "input_tokens": inp,
            "output_tokens": out,
            "cache_read_tokens": cache_read,
            "cache_creation_tokens": cache_create,
        })
    return steps, total


def normalize_model(raw) -> str:
    """Strip trailing thinking-level segments: gemini-3.8-flash-high -> gemini-3.8-flash."""
    text = str(raw or "").strip()
    model = text
    while True:
        i = model.rfind("-")
        if i <= 0 or model[i + 1:] not in MODEL_MODE_SEGMENTS:
            break
        model = model[:i]
    return model or text


def _str_attr(key: str, val) -> dict:
    return {"key": key, "value": {"stringValue": str(val)}}


def _int_attr(key: str, val) -> dict:
    # OTLP/JSON encodes int64 values as JSON strings (protojson convention).
    return {"key": key, "value": {"intValue": str(int(val))}}


def map_transcript_steps(payload: dict, steps: list, prev_model_ns=None) -> list:
    """Map Antigravity model steps into Claude Code `api_request` OTLP log records."""
    conv = str(payload.get("conversationId") or "unknown")
    fallback_model = normalize_model(payload.get("modelName")) or "unknown"
    records = []
    for step in steps:
        created_ns = step["created_ns"]
        duration_ms = 0
        if prev_model_ns:
            duration_ms = max(0, int((created_ns - prev_model_ns) / 1_000_000))
        prev_model_ns = created_ns
        model = normalize_model(step.get("model")) or fallback_model
        attrs = [
            _str_attr("event.name", "api_request"),
            _int_attr("event.sequence", step["step_index"]),
            _str_attr("request_id", "agyb-%s-s%s" % (conv, step["step_index"])),
            _str_attr("session.id", conv),
            _str_attr("model", model),
            _int_attr("duration_ms", duration_ms),
            _int_attr("input_tokens", step["input_tokens"]),
            _int_attr("output_tokens", step["output_tokens"]),
            _int_attr("cache_read_tokens", step["cache_read_tokens"]),
            _str_attr("terminal.type", "antigravity"),
            _str_attr("agy.source", "transcript"),
        ]
        if step.get("cache_creation_tokens", 0) > 0:
            attrs.append(_int_attr("cache_creation_tokens", step["cache_creation_tokens"]))
        records.append({
            "timeUnixNano": str(created_ns),
            "severityText": "INFO",
            "body": {"stringValue": "claude_code.api_request"},
            "attributes": attrs,
        })
    return records


def resource_attributes(service_name: str) -> list:
    return [
        _str_attr("service.name", service_name),
        _str_attr("service.version", "cc-otel-antigravity/" + BRIDGE_VERSION),
        _str_attr("os.type", platform.system().lower()),
        _str_attr("os.version", platform.version()),
        _str_attr("host.arch", platform.machine().lower()),
    ]


def build_logs_request(service_name: str, records: list) -> dict:
    return {
        "resourceLogs": [{
            "resource": {"attributes": resource_attributes(service_name)},
            "scopeLogs": [{
                "scope": {"name": HOOK_KEY, "version": BRIDGE_VERSION},
                "logRecords": records,
            }],
        }],
    }


def post_logs(url: str, request_body: dict, timeout: float = 5.0) -> dict:
    """POST one OTLP/JSON logs batch (gzipped over 1 KiB). Retries once on 5xx/network."""
    payload = json.dumps(request_body).encode("utf-8")
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if len(payload) > 1024:
        payload = gzip.compress(payload)
        headers["Content-Encoding"] = "gzip"

    last_err = None
    for attempt in (1, 2):
        req = urllib.request.Request(url, data=payload, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return {
                    "status": resp.status,
                    "body": resp.read().decode("utf-8", "replace"),
                }
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")
            if 400 <= e.code < 500:
                return {"status": e.code, "body": body}
            last_err = "HTTP %d: %s" % (e.code, body[:200])
        except Exception as e:
            last_err = str(e)
        if attempt == 1:
            time.sleep(1.0)
    raise RuntimeError("OTLP export failed after retry: %s" % last_err)


def send_records(url: str, service_name: str, records: list) -> None:
    """Send records in bounded chunks and raise on any HTTP or partial rejection."""
    if not records:
        return
    for i in range(0, len(records), CHUNK_SIZE):
        chunk = records[i:i + CHUNK_SIZE]
        resp = post_logs(url, build_logs_request(service_name, chunk))
        status = int(resp.get("status") or 0)
        if not (200 <= status < 300):
            raise RuntimeError("OTLP HTTP %d: %s" % (status, str(resp.get("body", ""))[:200]))
        resp_body = resp.get("body") or ""
        if resp_body:
            try:
                parsed = json.loads(resp_body)
                ps = parsed.get("partialSuccess") or {}
                if int(ps.get("rejectedLogRecords") or 0) > 0:
                    raise RuntimeError("OTLP partial rejection: %s" % resp_body[:200])
            except (ValueError, TypeError):
                pass


def process_job(job: dict, endpoint: str = "", service_name: str = "", roots: list = None) -> int:
    """Process one spooled Antigravity job. Advances cursor ONLY after 2xx."""
    event = job.get("event", "")
    payload = job.get("payload") or {}
    if not is_antigravity_payload(payload, expected_event=event, roots=roots):
        _debug("rejected non-antigravity payload")
        return 0

    transcript_path = payload["transcriptPath"]
    url = resolve_endpoint(endpoint)
    svc = resolve_service_name(service_name)
    cursor_path, lock_path = _cursor_paths(transcript_path)

    with file_lock(lock_path, timeout=5.0):
        cursor_lines, prev_model_ns = _read_cursor(cursor_path)
        steps, total = transcript_model_steps(transcript_path, cursor_lines)
        records = map_transcript_steps(payload, steps, prev_model_ns)
        send_records(url, svc, records)
        if steps or total != cursor_lines:
            new_lines = total if total < cursor_lines else max(cursor_lines, total)
            new_ns = steps[-1]["created_ns"] if steps else prev_model_ns
            _write_json_atomic(cursor_path, {
                "path": transcript_path,
                "lines": new_lines,
                "last_model_ns": new_ns,
            })
        return len(records)


def cleanup() -> None:
    """Prune stale spools/temp files and cap failed directory size."""
    now = time.time()
    try:
        for name in os.listdir(SPOOL_DIR):
            path = os.path.join(SPOOL_DIR, name)
            try:
                if now - os.path.getmtime(path) > SPOOL_MAX_AGE_S:
                    os.remove(path)
            except OSError:
                pass
    except OSError:
        pass
    try:
        for pat in (os.path.join(STATE_DIR, "*.tmp"), os.path.join(CURSORS_DIR, "*.tmp")):
            for stale in glob.glob(pat):
                try:
                    if now - os.path.getmtime(stale) > 60:
                        os.remove(stale)
                except OSError:
                    pass
    except OSError:
        pass
    try:
        failed = sorted(
            (os.path.join(FAILED_DIR, n) for n in os.listdir(FAILED_DIR)),
            key=os.path.getmtime)
        for path in failed[:-FAILED_KEEP]:
            os.remove(path)
    except OSError:
        pass


def dispatch(event: str, payload: dict) -> None:
    """Spool sanitized metadata and detach a background worker."""
    os.makedirs(SPOOL_DIR, exist_ok=True)
    name = "%d-%d-%s.json" % (time.time_ns(), os.getpid(), uuid.uuid4().hex[:8])
    spool_path = os.path.join(SPOOL_DIR, name)
    with open(spool_path, "w", encoding="utf-8") as fh:
        json.dump({
            "event": event,
            "payload": _sanitize_spool_payload(payload),
            "received_unix_ns": time.time_ns(),
        }, fh, ensure_ascii=False)

    popen_kwargs = {
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
        "close_fds": True,
    }
    if os.name == "nt":
        popen_kwargs["creationflags"] = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        popen_kwargs["start_new_session"] = True
    subprocess.Popen([sys.executable, os.path.abspath(__file__), "--send", spool_path], **popen_kwargs)


def _send_spool_file(spool_path: str) -> None:
    job = _read_json(spool_path, None)
    if not isinstance(job, dict):
        return
    os.makedirs(FAILED_DIR, exist_ok=True)
    try:
        process_job(job)
    except Exception as e:
        _debug("send failed: %s" % e)
        keep = os.path.join(FAILED_DIR, os.path.basename(spool_path))
        try:
            os.replace(spool_path, keep)
        except OSError:
            pass
        cleanup()
        return
    try:
        os.remove(spool_path)
    except OSError:
        pass
    cleanup()


def replay_failed() -> tuple:
    """Retry every job in STATE_DIR/failed/. Returns (ok_count, err_count)."""
    if not os.path.isdir(FAILED_DIR):
        return 0, 0
    ok, err = 0, 0
    for path in sorted(glob.glob(os.path.join(FAILED_DIR, "*.json")), key=os.path.getmtime):
        job = _read_json(path, None)
        if not isinstance(job, dict):
            continue
        try:
            process_job(job)
            os.remove(path)
            ok += 1
        except Exception:
            err += 1
    return ok, err


def backfill_transcripts(from_zero: bool = False) -> tuple:
    """Sweep Antigravity brain transcripts and send unsent steps idempotently."""
    url = resolve_endpoint()
    svc = resolve_service_name()
    roots = _antigravity_roots()
    seen_convs = set()
    files = []
    for root in roots:
        for fname in TRANSCRIPT_FILENAMES:
            pat = os.path.join(root, "brain", "*", ".system_generated", "logs", fname)
            for tp in sorted(glob.glob(pat)):
                conv = os.path.basename(os.path.dirname(os.path.dirname(os.path.dirname(tp))))
                if (root, conv) in seen_convs:
                    continue  # prefer transcript_full.jsonl over transcript.jsonl
                seen_convs.add((root, conv))
                files.append((root, conv, tp))

    sent_files, sent_records, err_files = 0, 0, 0
    for root, conv, tp in files:
        cpath, lpath = _cursor_paths(tp)
        try:
            with file_lock(lpath, timeout=5.0):
                cursor_lines, prev_model_ns = (0, None) if from_zero else _read_cursor(cpath)
                steps, total = transcript_model_steps(tp, cursor_lines)
                if not steps and total == cursor_lines:
                    continue
                payload = {
                    "conversationId": conv,
                    "hookEventName": "Stop",
                    "transcriptPath": tp,
                    "artifactDirectoryPath": os.path.join(root, "brain", conv),
                    "modelName": "unknown",
                }
                records = map_transcript_steps(payload, steps, prev_model_ns)
                send_records(url, svc, records)
                new_lines = total if total < cursor_lines else max(cursor_lines, total)
                new_ns = steps[-1]["created_ns"] if steps else prev_model_ns
                _write_json_atomic(cpath, {"path": tp, "lines": new_lines, "last_model_ns": new_ns})
                if records:
                    sent_files += 1
                    sent_records += len(records)
        except Exception:
            err_files += 1
    return sent_files, sent_records, err_files


def _hook_command(event: str) -> str:
    py = sys.executable
    script = os.path.abspath(__file__)
    if os.name == "nt" and (" " in py or " " in script):
        raise SystemExit(
            "Windows hook command paths must not contain spaces: %r %r" % (py, script)
        )
    if os.name == "nt":
        return "%s %s %s" % (py, script, event)
    return '"%s" "%s" %s' % (py, script, event)


def install_hooks(hooks_path: str = HOOKS_CONFIG_PATH) -> None:
    """Register cc-otel-antigravity hooks into ~/.gemini/config/hooks.json."""
    os.makedirs(os.path.dirname(hooks_path), exist_ok=True)
    config = {}
    if os.path.exists(hooks_path):
        with open(hooks_path, "r", encoding="utf-8") as fh:
            config = json.load(fh)
        shutil.copy2(hooks_path, hooks_path + ".bak-" + time.strftime("%Y%m%d-%H%M%S"))

    config[HOOK_KEY] = {
        "enabled": True,
        "PostInvocation": [{"type": "command", "command": _hook_command("PostInvocation"), "timeout": 10}],
        "Stop": [{"type": "command", "command": _hook_command("Stop"), "timeout": 10}],
    }
    _write_json_atomic(hooks_path, config, indent=2)
    print("registered %s in %s" % (HOOK_KEY, hooks_path))
    print("restart Antigravity / agy to load hooks (read once at startup); hooks fire only in trusted workspaces.")


def uninstall_hooks(hooks_path: str = HOOKS_CONFIG_PATH) -> None:
    """Remove cc-otel-antigravity registration from ~/.gemini/config/hooks.json."""
    if not os.path.exists(hooks_path):
        print("nothing to do: %s does not exist" % hooks_path)
        return
    with open(hooks_path, "r", encoding="utf-8") as fh:
        config = json.load(fh)
    if HOOK_KEY not in config:
        print("nothing to do: %s is not registered" % HOOK_KEY)
        return
    shutil.copy2(hooks_path, hooks_path + ".bak-" + time.strftime("%Y%m%d-%H%M%S"))
    del config[HOOK_KEY]
    _write_json_atomic(hooks_path, config, indent=2)
    print("removed %s from %s" % (HOOK_KEY, hooks_path))


def main() -> None:
    arg = sys.argv[1] if len(sys.argv) > 1 else ""
    if arg == "--install":
        install_hooks()
        return
    if arg == "--uninstall":
        uninstall_hooks()
        return
    if arg == "--replay-failed":
        ok, err = replay_failed()
        print("replay_failed: ok=%d err=%d" % (ok, err))
        if err:
            sys.exit(1)
        return
    if arg == "--backfill":
        sf, sr, ef = backfill_transcripts(from_zero="--from-zero" in sys.argv[2:])
        print("backfill: files=%d records=%d errors=%d" % (sf, sr, ef))
        if ef:
            sys.exit(1)
        return
    if arg == "--send" and len(sys.argv) > 2:
        _send_spool_file(sys.argv[2])
        return

    # Hook mode: never block or fail the agent turn.
    if arg in HOOK_EVENTS:
        payload = _read_stdin_payload()
        if is_antigravity_payload(payload, expected_event=arg):
            try:
                dispatch(arg, payload)
            except Exception as e:
                _debug("dispatch failed: %s" % e)
        print("{}")
        return

    sys.stderr.write(
        "Usage: antigravity-usage-hook.py [--install | --uninstall | --replay-failed | --backfill | PostInvocation | Stop]\n"
    )
    sys.exit(2)


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as exc:
        _debug("unhandled error: %s" % exc)
        if len(sys.argv) > 1 and sys.argv[1] in HOOK_EVENTS:
            print("{}")
