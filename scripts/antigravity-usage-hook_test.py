#!/usr/bin/env python3
"""Unit and concurrency tests for scripts/antigravity-usage-hook.py.

All fixtures use synthetic temporary directories and dummy conversation IDs;
zero personal paths, usernames, or real transcripts are referenced.
"""

import http.server
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT_PATH = os.path.join(HERE, "antigravity-usage-hook.py")

spec = importlib.util.spec_from_file_location("antigravity_usage_hook", SCRIPT_PATH)
hook = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hook)


def _make_agy_layout(base_dir: str, variant: str = "antigravity", conv_id: str = "demo-conv-001"):
    root = os.path.join(base_dir, ".gemini", variant)
    brain = os.path.join(root, "brain", conv_id)
    logs_dir = os.path.join(brain, ".system_generated", "logs")
    os.makedirs(logs_dir, exist_ok=True)
    tp = os.path.join(logs_dir, "transcript_full.jsonl")
    return root, brain, tp


class AntigravityOnlyGuardTests(unittest.TestCase):
    def test_accepts_valid_antigravity_app_cli_ide_payloads(self):
        with tempfile.TemporaryDirectory() as td:
            for variant in ("antigravity", "antigravity-cli", "antigravity-ide"):
                root, brain, tp = _make_agy_layout(td, variant=variant, conv_id="conv-" + variant)
                payload = {
                    "conversationId": "conv-" + variant,
                    "hookEventName": "PostInvocation",
                    "transcriptPath": tp,
                    "artifactDirectoryPath": brain,
                    "modelName": "gemini-4-hydrogen-xhigh",
                }
                self.assertTrue(
                    hook.is_antigravity_payload(payload, expected_event="PostInvocation", roots=[root]),
                    msg=variant,
                )

    def test_rejects_non_antigravity_clients_and_traversal(self):
        with tempfile.TemporaryDirectory() as td:
            root, brain, tp = _make_agy_layout(td, variant="antigravity", conv_id="conv-1")
            roots = [root]

            # 1. Claude Code / CodeBuddy snake_case payload
            self.assertFalse(hook.is_antigravity_payload({
                "session_id": "abc",
                "transcript_path": "/tmp/claude.jsonl",
                "hook_event_name": "Stop",
            }, expected_event="Stop", roots=roots))

            # 2. Mixed snake_case field smuggled alongside camelCase
            self.assertFalse(hook.is_antigravity_payload({
                "conversationId": "conv-1",
                "hookEventName": "Stop",
                "transcriptPath": tp,
                "artifactDirectoryPath": brain,
                "transcript_path": "/tmp/other.jsonl",
            }, expected_event="Stop", roots=roots))

            # 3. Vanilla Gemini CLI path (.gemini/tmp/...)
            gemini_cli_tp = os.path.join(td, ".gemini", "tmp", "conv-1", "transcript_full.jsonl")
            self.assertFalse(hook.is_antigravity_payload({
                "conversationId": "conv-1",
                "hookEventName": "Stop",
                "transcriptPath": gemini_cli_tp,
                "artifactDirectoryPath": os.path.dirname(gemini_cli_tp),
            }, expected_event="Stop", roots=roots))

            # 4. Path traversal via ..
            self.assertFalse(hook.is_antigravity_payload({
                "conversationId": "conv-1",
                "hookEventName": "Stop",
                "transcriptPath": os.path.join(brain, "..", "..", "secret", "transcript_full.jsonl"),
                "artifactDirectoryPath": brain,
            }, expected_event="Stop", roots=roots))

            # 5. Cross-conversation mismatch
            self.assertFalse(hook.is_antigravity_payload({
                "conversationId": "conv-other",
                "hookEventName": "Stop",
                "transcriptPath": tp,
                "artifactDirectoryPath": brain,
            }, expected_event="Stop", roots=roots))

            # 6. Unsupported event (PreToolUse / PostToolUse not accepted)
            self.assertFalse(hook.is_antigravity_payload({
                "conversationId": "conv-1",
                "hookEventName": "PreToolUse",
                "transcriptPath": tp,
                "artifactDirectoryPath": brain,
            }, expected_event="PreToolUse", roots=roots))

    def test_sanitize_spool_drops_prompts_and_tool_io(self):
        sanitized = hook._sanitize_spool_payload({
            "conversationId": "conv-1",
            "hookEventName": "Stop",
            "transcriptPath": "/home/user/.gemini/antigravity/brain/conv-1/.system_generated/logs/transcript_full.jsonl",
            "artifactDirectoryPath": "/home/user/.gemini/antigravity/brain/conv-1",
            "modelName": "gemini-4-neon-xhigh",
            "lastUserInput": "SECRET_PROMPT_MUST_NOT_PERSIST",
            "result": "SECRET_TOOL_RESULT",
        })
        self.assertNotIn("lastUserInput", sanitized)
        self.assertNotIn("result", sanitized)
        # The local spool keeps the raw id; the wire record carries the base model.
        self.assertEqual(sanitized["modelName"], "gemini-4-neon-xhigh")
        recs = hook.map_transcript_steps(sanitized, [{
            "step_index": 1, "created_ns": 1, "model": "",
            "input_tokens": 1, "output_tokens": 1,
            "cache_read_tokens": 0, "cache_creation_tokens": 0,
        }])
        wire_model = next(a["value"]["stringValue"] for a in recs[0]["attributes"] if a["key"] == "model")
        self.assertEqual(wire_model, "gemini-4-neon")

    def test_service_name_never_routes_to_codex(self):
        self.assertEqual(hook.resolve_service_name("codex-wrapper"), "antigravity")
        self.assertEqual(hook.resolve_service_name("antigravity-ide"), "antigravity-ide")


class StdinAndTranscriptTests(unittest.TestCase):
    def test_utf8_stdin_even_under_gbk_wrapper_and_no_pythonutf8(self):
        payload = {
            "conversationId": "conv-utf8",
            "hookEventName": "Stop",
            "lastUserInput": "测试中文与特殊字符\\\"引号\\反斜杠",
            "modelName": "gemini-4-hydrogen-xhigh",
        }
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        fake_stdin = io.TextIOWrapper(io.BytesIO(raw), encoding="gbk")
        with mock.patch.object(sys, "stdin", fake_stdin):
            parsed = hook._read_stdin_payload()
        self.assertEqual(parsed["lastUserInput"], payload["lastUserInput"])

        # Subprocess verification with PYTHONUTF8 stripped
        env = {k: v for k, v in os.environ.items()
               if k not in ("PYTHONUTF8", "PYTHONIOENCODING")}
        res = subprocess.run(
            [sys.executable, SCRIPT_PATH, "Stop"],
            input=raw, capture_output=True, env=env,
        )
        self.assertEqual(res.returncode, 0)
        self.assertEqual(res.stdout.strip(), b"{}")

    def test_normalize_model_strips_thinking_levels_only(self):
        cases = {
            "gemini-3.8-flash-high": "gemini-3.8-flash",
            "gemini-3.8-flash-low": "gemini-3.8-flash",
            "gemini-3.8-flash-medium": "gemini-3.8-flash",
            "gemini-4-neon-xhigh": "gemini-4-neon",
            "gemini-4-hydrogen-xhigh": "gemini-4-hydrogen",
            "gpt-5.2-minimal": "gpt-5.2",
            " claude-sonnet-4-6 ": "claude-sonnet-4-6",
            # Name parts that merely look like modes stay untouched.
            "gemini-3-flash-preview": "gemini-3-flash-preview",
            "gemini-2.5-flash-lite-preview-06-17": "gemini-2.5-flash-lite-preview-06-17",
            "gemini-flash-latest": "gemini-flash-latest",
            "auto": "auto",
            "unknown": "unknown",
            "high": "high",
            "": "",
            None: "",
        }
        for raw, want in cases.items():
            self.assertEqual(hook.normalize_model(raw), want, msg=repr(raw))

    def test_per_step_model_partial_line_and_non_antigravity_step_ignored(self):
        with tempfile.TemporaryDirectory() as td:
            _, _, tp = _make_agy_layout(td, conv_id="conv-steps")
            s1 = json.dumps({
                "step_index": 1, "type": "PLANNER_RESPONSE", "source": "MODEL",
                "status": "DONE", "created_at": "2026-12-18T06:00:00Z",
                "model": "gemini-4-neon-xhigh",
                "input_tokens": 1200, "output_tokens": 80, "cache_read_tokens": 0,
            })
            # Non-Antigravity line shape (e.g. Claude/CodeBuddy) must be ignored
            alien = json.dumps({
                "providerData": {"messageId": "m1", "model": "other"},
                "input_tokens": 999,
            })
            s2 = json.dumps({
                "step_index": 4, "type": "PLANNER_RESPONSE", "source": "MODEL",
                "status": "DONE", "created_at": "2026-12-18T06:00:05Z",
                "model": "gemini-4-hydrogen-xhigh",
                "input_tokens": 300, "output_tokens": 40, "cache_read_tokens": 1200,
            })
            partial = '{"step_index": 6, "type": "PLANNER_RESPONSE", "input_tokens": 10'
            with open(tp, "wb") as fh:
                fh.write((s1 + "\n" + alien + "\n" + s2 + "\n" + partial).encode("utf-8"))

            steps, total = hook.transcript_model_steps(tp, 0)
            self.assertEqual(total, 3)
            self.assertEqual(len(steps), 2)
            recs = hook.map_transcript_steps(
                {"conversationId": "conv-steps", "modelName": "auto"}, steps)
            models = [next(a["value"]["stringValue"] for a in r["attributes"] if a["key"] == "model")
                      for r in recs]
            # Per-step attribution survives; thinking-level suffixes do not.
            self.assertEqual(models, ["gemini-4-neon", "gemini-4-hydrogen"])
            durations = [next(int(a["value"]["intValue"]) for a in r["attributes"] if a["key"] == "duration_ms")
                         for r in recs]
            self.assertEqual(durations, [0, 5000])


class SenderAndInstallTests(unittest.TestCase):
    def test_cursor_commits_only_after_2xx_and_concurrent_hooks_dedupe(self):
        received = []
        rlock = threading.Lock()

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                n = int(self.headers.get("Content-Length", 0))
                body = self.rfile.read(n)
                with rlock:
                    received.append(body)
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b"{}")

            def log_message(self, *args):
                pass

        with tempfile.TemporaryDirectory() as td:
            root, brain, tp = _make_agy_layout(td, conv_id="conv-send")
            with open(tp, "w", encoding="utf-8") as fh:
                for idx in (1, 3, 5):
                    fh.write(json.dumps({
                        "step_index": idx, "type": "PLANNER_RESPONSE",
                        "source": "MODEL", "status": "DONE",
                        "created_at": "2026-12-18T06:00:0%dZ" % idx,
                        "model": "gemini-4-hydrogen-xhigh",
                        "input_tokens": 100 * idx, "output_tokens": 20, "cache_read_tokens": 50,
                    }) + "\n")

            state_dir = os.path.join(td, "state")
            cursors_dir = os.path.join(state_dir, "cursors")
            job = {
                "event": "PostInvocation",
                "payload": {
                    "conversationId": "conv-send",
                    "hookEventName": "PostInvocation",
                    "transcriptPath": tp,
                    "artifactDirectoryPath": brain,
                },
            }

            with mock.patch.multiple(hook, STATE_DIR=state_dir, CURSORS_DIR=cursors_dir):
                # 4xx must fail without advancing cursor
                with mock.patch.object(hook, "post_logs", return_value={"status": 400, "body": "bad"}):
                    with self.assertRaises(RuntimeError):
                        hook.process_job(job, endpoint="http://127.0.0.1:4318/v1/logs", roots=[root])
                cpath, _ = hook._cursor_paths(tp)
                self.assertFalse(os.path.exists(cpath))

                # Concurrent PostInvocation + Stop against live HTTP server: sent once
                srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
                th = threading.Thread(target=srv.serve_forever, daemon=True)
                th.start()
                try:
                    url = "http://127.0.0.1:%d/v1/logs" % srv.server_address[1]
                    errs = []

                    def run_ev(ev):
                        try:
                            j = {"event": ev, "payload": dict(job["payload"], hookEventName=ev)}
                            hook.process_job(j, endpoint=url, roots=[root])
                        except Exception as exc:
                            errs.append(exc)

                    t1 = threading.Thread(target=run_ev, args=("PostInvocation",))
                    t2 = threading.Thread(target=run_ev, args=("Stop",))
                    t1.start()
                    t2.start()
                    t1.join()
                    t2.join()

                    self.assertEqual(errs, [])
                    self.assertEqual(len(received), 1)
                    self.assertEqual(hook._read_cursor(cpath)[0], 3)
                finally:
                    srv.shutdown()
                    srv.server_close()

    def test_install_and_uninstall_preserve_other_hooks(self):
        with tempfile.TemporaryDirectory() as td:
            hooks_path = os.path.join(td, "hooks.json")
            with open(hooks_path, "w", encoding="utf-8") as fh:
                json.dump({"existing-hook": {"enabled": True}}, fh)
            hook.install_hooks(hooks_path)
            with open(hooks_path, "r", encoding="utf-8") as fh:
                cfg = json.load(fh)
            self.assertIn("existing-hook", cfg)
            self.assertIn(hook.HOOK_KEY, cfg)
            self.assertEqual(set(cfg[hook.HOOK_KEY].keys()), {"enabled", "PostInvocation", "Stop"})

            hook.uninstall_hooks(hooks_path)
            with open(hooks_path, "r", encoding="utf-8") as fh:
                cfg2 = json.load(fh)
            self.assertIn("existing-hook", cfg2)
            self.assertNotIn(hook.HOOK_KEY, cfg2)


if __name__ == "__main__":
    unittest.main()
