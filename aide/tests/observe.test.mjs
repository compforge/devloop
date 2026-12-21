import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { apply } from '../adapters/dsh.mjs';

const adapter = fileURLToPath(new URL('../adapters/codex.mts', import.meta.url));

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'aide-dialogue-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const workspace = join(dir, 'workspace2');
  mkdirSync(workspace);
  const log = join(dir, 'inputs');
  writeFileSync(log, '');
  writeFileSync(join(dir, 'aidecli'), `#!/usr/bin/env node
const fs = require('node:fs');
if (process.argv.slice(2).join(' ') !== 'input submit --stdin') process.exit(2);
fs.appendFileSync(process.env.INPUT_LOG, fs.readFileSync(0, 'utf8') + '\\n');
if (process.env.AIDE_TEST_REJECT) {
  console.error('aidecli: HTTP 400: private response');
  process.exit(1);
}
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
  return { run, prompt, final, dir, log, env,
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
  assert.deepEqual(events.map(e => [e.sender, e.receiver, e.text]), [
    ['me', 'codex', prompt.prompt], ['me', 'codex', prompt.prompt],
    ['codex', 'me', final['last-assistant-message']],
  ]);
  assert.equal(new Set(events.map(e => e.id)).size, 3);
  for (const event of events) {
    assert.deepEqual(Object.keys(event).sort(), ['id','receiver','sender','text','topicKey','topicName']);
    assert.match(event.topicKey, /^workspace:[0-9a-f]{64}$/);
    assert.equal(event.topicKey, events[0].topicKey);
    assert.equal(event.topicName, 'workspace2');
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

function harness(t) {
  const f = fixture(t);
  const original = process.env;
  process.env = f.env;
  t.after(() => { process.env = original; });
  const session = { id: 'session-private', header: { cwd: f.prompt.cwd } };
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args.join(' ')));
  let onEvent, drain;
  apply({
    on(event, callback) { assert.equal(event, 'session/event'); onEvent = callback; },
    effect(start) { drain = start(); },
    get() { return undefined; },
  });
  const emit = (type, data, owner = session) => onEvent(owner, { type, data });
  const user = (id, source = { kind: 'user' }, owner) =>
    emit('user/message', { id, source, content: [{ type: 'text', text: 'question' }, { type: 'image', data: 'private' }] }, owner);
  const answer = (id, text, blocks = [], owner) => emit('assistant/message', { message: { id,
    content: [{ type: 'reasoning', text: 'private' }, { type: 'text', text }, ...blocks] } }, owner);
  const end = (kind = 'completed', owner) => emit('turn/end', { reason: { kind } }, owner);
  return { ...f, drain, emit, user, answer, end, warnings };
}

test('DSH and Codex share a workspace and send only the human text and final reply', async t => {
  const { run, prompt, emit, user, answer, end, drain, inputs } = harness(t);
  const alias = join(prompt.cwd, '..', 'alias');
  symlinkSync(prompt.cwd, alias, 'dir');
  run('prompt', { ...prompt, cwd: alias });
  emit('turn/start');
  user('q1');
  user('internal', { kind: 'devloop' });
  answer('step1', 'working', [{ type: 'tool-call' }]);
  emit('tool/result', { text: 'private' });
  emit('step/start');
  answer('a1', 'done', [{ type: 'text', text: '!' }]);
  end();
  end();
  await drain();
  const [codex, ...events] = inputs();
  assert.deepEqual(events.map(e => [e.sender, e.receiver, e.text]), [
    ['me', 'dsh', 'question'], ['dsh', 'me', 'done!'],
  ]);
  for (const event of events) {
    assert.deepEqual(Object.keys(event).sort(), ['id','receiver','sender','text','topicKey','topicName']);
    assert.equal(event.topicKey, codex.topicKey);
    assert.equal(event.topicName, codex.topicName);
    assert.match(event.id, /^[0-9a-f]{64}$/);
  }
});

test('DSH isolates sessions, drops non-owner and automatic turns and never promotes partial replies', async t => {
  const { user, answer, end, drain, inputs } = harness(t);
  for (const header of [{ origin: 'subagent' }, { delegationDepth: 1 }, { origin: 'side' }]) {
    const child = { id: 'child', header };
    user('child', undefined, child);
    answer('child-a', 'child', [], child);
    end('completed', child);
  }
  for (const source of [{ kind: 'user', principal: {} }, { kind: 'skill-invocation' }, { kind: 'retry' }]) {
    user('other', source);
    answer('other-a', 'private');
    end();
  }
  const parallel = { id: 'parallel', header: {} };
  user('q1');
  user('q1', undefined, parallel);
  answer('a1', 'partial');
  end('aborted');
  user('q2');
  answer('step', 'tool only', [{ type: 'tool-call' }]);
  end();
  answer('final', 'ok', [], parallel);
  end('completed', parallel);
  await drain();
  const events = inputs();
  assert.equal(new Set(events.map(e => e.id)).size, 4);
  assert.deepEqual(events.map(e => e.text).sort(), ['ok', 'question', 'question', 'question']);
});

test('DSH logs a missing CLI without exposing the prompt or session', async t => {
  const { user, dir, drain, warnings } = harness(t);
  process.env.PATH = join(dir, 'missing');
  user('secret');
  await drain();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /ENOENT/);
  assert.doesNotMatch(warnings[0], /question|secret|session-private/);
});

test('DSH reports a rejected input once and keeps the response private', async t => {
  const { user, drain, inputs, warnings } = harness(t);
  process.env.AIDE_TEST_REJECT = '1';
  user('secret');
  await drain();
  assert.equal(inputs().length, 1);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /HTTP 400/);
  assert.doesNotMatch(warnings[0], /private|question|secret/);
});
