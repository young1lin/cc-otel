#!/usr/bin/env node
// CodeBuddy -> cc-otel usage bridge (Stop hook).
//
// CodeBuddy's OTLP export carries no token counts, so this hook reads the ONE
// file CodeBuddy hands it (transcript_path on stdin), extracts usage numbers
// only — no prompts, no tool input/output — and posts them as standard OTLP log
// records to the local cc-otel receiver. cc-otel stays a pure OTLP endpoint and
// never touches CodeBuddy's directories itself.
//
// Wire it up in ~/.codebuddy/settings.json:
//   "hooks": { "Stop": [ { "hooks": [ {
//       "type": "command",
//       "command": "node \"C:/Users/<you>/.codebuddy/hooks/cc-otel-usage.js\"",
//       "timeout": 15
//   } ] } ] }
//
// The hook must never break a turn: every failure path exits 0 silently.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { URL } = require('url');

const ENDPOINT = process.env.CC_OTEL_OTLP_URL || 'http://127.0.0.1:4318/v1/logs';
const SERVICE_NAME = process.env.CC_OTEL_CODEBUDDY_SERVICE || 'codebuddy';
const STATE_DIR = path.join(os.homedir(), '.codebuddy', 'state', 'cc-otel-hook');
const DEBUG = process.env.CC_OTEL_HOOK_DEBUG === '1';

function debug(msg, err) {
  if (!DEBUG) return;
  process.stderr.write('[cc-otel-hook] ' + msg + (err ? ': ' + (err.message || err) : '') + '\n');
}

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function num(v) {
  return typeof v === 'number' && isFinite(v) ? Math.trunc(v) : 0;
}

// toRecord maps one transcript line to an api_request log record, or null when
// the line carries no usage (user turns, tool results, partial writes).
function toRecord(line) {
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    return null;
  }
  const p = o.providerData || {};
  const messageId = p.messageId || '';
  if (!messageId) return null;

  const u = p.rawUsage || (o.message && o.message.usage) || null;
  if (!u) return null;

  const inTotal = num(u.prompt_tokens) || num(u.input_tokens);
  let out = num(u.completion_tokens) || num(u.output_tokens);
  const cacheRead = num(u.prompt_cache_hit_tokens) || num(u.cache_read_input_tokens);
  const cacheCreate = num(u.prompt_cache_write_tokens) || num(u.cache_creation_input_tokens);

  let uncached = inTotal - cacheRead - cacheCreate;
  if (num(u.prompt_cache_miss_tokens) > 0) uncached = num(u.prompt_cache_miss_tokens);
  if (uncached < 0) uncached = inTotal;

  if (inTotal === 0 && out === 0 && cacheRead === 0 && cacheCreate === 0) return null;

  let duration = 0;
  let ttft = 0;
  const calls = Array.isArray(u.model_calls) ? u.model_calls : [];
  for (let i = 0; i < calls.length; i++) {
    duration += num(calls[i].duration_ms);
    if (i === 0) ttft = num(calls[i].time_to_first_token_ms);
  }

  const model = p.model || '';
  if (!model) return null;

  const ts = num(o.timestamp) > 0 ? num(o.timestamp) : Date.now();
  const attrs = [
    strAttr('event.name', 'api_request'),
    strAttr('model', model),
    intAttr('input_tokens', uncached),
    intAttr('output_tokens', out),
    intAttr('cache_read_tokens', cacheRead),
    intAttr('cache_creation_tokens', cacheCreate),
    intAttr('duration_ms', duration),
    intAttr('ttft_ms', ttft),
    strAttr('request_id', messageId),
  ];
  if (o.sessionId) attrs.push(strAttr('session.id', o.sessionId));

  return {
    timeUnixNano: String(ts * 1e6),
    body: { stringValue: 'api_request' },
    attributes: attrs,
  };
}

function strAttr(key, value) {
  return { key, value: { stringValue: String(value) } };
}

function intAttr(key, value) {
  return { key, value: { intValue: String(value) } };
}

function post(records, done) {
  const payload = JSON.stringify({
    resourceLogs: [
      {
        resource: { attributes: [strAttr('service.name', SERVICE_NAME)] },
        scopeLogs: [{ logRecords: records }],
      },
    ],
  });

  let url;
  try {
    url = new URL(ENDPOINT);
  } catch {
    return done(false);
  }

  const req = http.request(
    {
      hostname: url.hostname,
      port: url.port || 4318,
      path: url.pathname || '/v1/logs',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
      timeout: 2000,
    },
    (res) => {
      res.resume();
      const ok = res.statusCode >= 200 && res.statusCode < 300;
      debug('post status=' + res.statusCode);
      done(ok);
    }
  );
  req.on('timeout', () => {
    debug('post timeout');
    req.destroy();
  });
  req.on('error', (e) => {
    debug('post error', e);
    done(false);
  });
  req.end(payload);
}

function statePath(sessionId) {
  return path.join(STATE_DIR, String(sessionId).replace(/[^A-Za-z0-9._-]/g, '_') + '.json');
}

function readOffset(sessionId) {
  try {
    const st = JSON.parse(fs.readFileSync(statePath(sessionId), 'utf8'));
    return num(st.offset) > 0 ? num(st.offset) : 0;
  } catch {
    return 0;
  }
}

function writeOffset(sessionId, offset) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(statePath(sessionId), JSON.stringify({ offset }), 'utf8');
  } catch {
    /* state is an optimisation; re-sending is harmless (cc-otel dedupes) */
  }
}

function main() {
  const input = readStdin();
  if (!input) return;
  let hook;
  try {
    hook = JSON.parse(input);
  } catch {
    return;
  }

  const transcript = hook.transcript_path;
  debug('hook session=' + (hook.session_id || '') + ' transcript=' + transcript);
  const sessionId = hook.session_id || hook.sessionId || 'unknown';
  if (!transcript) return;

  let buf;
  try {
    buf = fs.readFileSync(transcript);
  } catch (e) {
    debug('read transcript failed', e);
    return;
  }

  let offset = readOffset(sessionId);
  if (buf.length < offset) offset = 0; // file was rotated/truncated

  const chunk = buf.subarray(offset);
  const lastNewline = chunk.lastIndexOf(0x0a);
  if (lastNewline === -1) return; // nothing complete to send

  const complete = chunk.subarray(0, lastNewline + 1);
  const nextOffset = offset + complete.length;

  const seen = new Set();
  const records = [];
  for (const line of complete.toString('utf8').split('\n')) {
    if (!line) continue;
    const rec = toRecord(line);
    if (!rec) continue;
    const id = rec.attributes.find((a) => a.key === 'request_id');
    if (id && seen.has(id.value.stringValue)) continue;
    if (id) seen.add(id.value.stringValue);
    records.push(rec);
  }

  if (records.length === 0) {
    writeOffset(sessionId, nextOffset);
    return;
  }

  post(records, (ok) => {
    if (ok) writeOffset(sessionId, nextOffset);
  });
}

try {
  main();
} catch {
  /* never fail the hook */
}
