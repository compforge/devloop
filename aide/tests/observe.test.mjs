import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const adapter = fileURLToPath(new URL('../hooks/observe.mts', import.meta.url));

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'aide-codex-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const workspace = join(dir, 'workspace2');
  mkdirSync(workspace);
  const log = join(dir, 'inputs');
  writeFileSync(log, '');
  writeFileSync(join(dir, 'aidecli'), `#!/usr/bin/env node
const fs = require('node:fs');
if (process.argv.slice(2).join(' ') !== 'input submit --stdin --authenticated') process.exit(2);
fs.appendFileSync(process.env.INPUT_LOG, fs.readFileSync(0, 'utf8') + '\\n');
if (fs.existsSync(process.env.INPUT_LOG + '.fail')) {
  fs.unlinkSync(process.env.INPUT_LOG + '.fail');
  process.exit(1);
}`, { mode: 0o700 });

  const env = { ...process.env, CODEX_HOME: dir, INPUT_LOG: log, PATH: dir + ':' + process.env.PATH };
  const prompt = { hook_event_name: 'UserPromptSubmit', session_id: 'root', turn_id: 't', cwd: workspace,
    prompt: '为何同级唯一？', transcript_path: 'private', injected_context: 'internal' };
  const final = { type: 'agent-turn-complete', 'thread-id': 'root', 'turn-id': 't', cwd: dir,
    'input-messages': ['host only'], 'last-assistant-message': '为了按名字定位。' };
  function run(mode, payload, next = []) {
    const serialized = JSON.stringify(payload);
    const result = spawnSync(process.execPath, [adapter, mode, ...next, ...(mode === 'notify' ? [serialized] : [])],
      { input: mode === 'notify' ? '' : serialized, env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
  }
  return { run, prompt, final, dir, log,
    inputs: () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) };
}

test('only top-level user text and completed final text are submitted with independent IDs', t => {
  const { run, prompt, final, inputs } = fixture(t);
  run('prompt', { ...prompt, hook_event_name: 'PostToolUse' });
  run('prompt', { ...prompt, agent_id: 'child' });
  run('notify', { ...final, 'thread-id': 'child' });
  assert.deepEqual(inputs(), []);
  run('prompt', prompt);
  run('notify', { ...final, type: 'progress' });
  run('prompt', prompt); // repeated text is an independent user action
  run('notify', final);
  run('notify', final);
  const events = inputs();
  assert.deepEqual(events.map(e => [e.sender, e.receiver, e.relation, e.text]), [
    ['me', 'codex', 'sent', prompt.prompt], ['me', 'codex', 'sent', prompt.prompt],
    ['codex', 'me', 'received', final['last-assistant-message']],
  ]);
  assert.equal(new Set(events.map(e => e.id)).size, 3);
  for (const event of events) {
    assert.deepEqual(Object.keys(event).sort(), ['attention','codexHost','id','producer','receiver','relation','sender','text','topicKey','topicName']);
    assert.match(event.codexHost.installationId, /^[a-f0-9-]{36}$/);
    assert.deepEqual(event.codexHost, { installationId: events[0].codexHost.installationId,
      os: platform() === 'darwin' ? 'macos' : platform(), hostname: hostname() });
    assert.equal(event.topicKey, events[0].topicKey);
    assert.equal(event.topicName, 'workspace2');
    assert.equal(event.attention, 'deferred');
  }
});

test('retry keeps its ID, interrupt drops the marker, and notify preserves existing argv', t => {
  const { run, prompt, final, inputs, dir, log } = fixture(t);
  writeFileSync(log + '.fail', '');
  run('prompt', prompt);
  const [attempt, retry] = inputs();
  assert.deepEqual(attempt, retry);
  run('interrupt', { ...prompt, hook_event_name: 'Interrupt' });
  const forwarded = join(dir, 'forwarded');
  const next = [process.execPath, '-e', "require('fs').writeFileSync(process.argv[1], process.argv[2])", forwarded];
  run('notify', final, next);
  assert.deepEqual(JSON.parse(readFileSync(forwarded, 'utf8')), final);
  assert.equal(inputs().length, 2);
});
