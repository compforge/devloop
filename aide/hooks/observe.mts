import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, hostname, networkInterfaces, platform } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';

const [mode, ...args] = process.argv.slice(2);
const state = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'aide');

/** @spec Concurrent hooks in this installation publish one identity, independent of workspace or hostname. */
function installationId(): string {
  const file = join(state, 'installation-id');
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
  }
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const id = randomUUID();
  const candidate = file + '.' + id;
  writeFileSync(candidate, id, { mode: 0o600 });
  try {
    linkSync(candidate, file);
    return id;
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error;
    return readFileSync(file, 'utf8');
  } finally {
    rmSync(candidate, { force: true });
  }
}

function codexHost() {
  const os = platform() === 'darwin' ? 'macos' : platform();
  const name = hostname();
  const id = installationId();
  if (/^[a-zA-Z0-9._-]{1,253}$/.test(name)) return { installationId: id, os, hostname: name };
  const ip = Object.values(networkInterfaces()).flat().find(address => address && !address.internal)?.address;
  if (!ip) throw new Error('Codex host has no hostname or network address');
  return { installationId: id, os, ip };
}

function hash(...parts: string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function workspaceFields(cwd: unknown) {
  if (typeof cwd !== 'string' || !isAbsolute(cwd)) return {};
  // Codex supplies the turn's cwd. Symlink aliases of the same workspace share a key.
  const path = existsSync(cwd) ? realpathSync(cwd) : cwd;
  const topicName = basename(path).trim();
  return { topicKey: 'codex:' + hash(path), ...(topicName && topicName.length <= 80 ? { topicName } : {}) };
}

function markerFor(thread: string, turn: string) {
  const dir = join(state, 'turns');
  return { dir, file: join(dir, hash(thread, turn)) };
}

function errorCode(error: unknown) {
  return error instanceof Error && 'code' in error ? String(error.code) : undefined;
}

function submit(input: object) {
  const body = JSON.stringify(input);
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = spawnSync('aidecli', ['input', 'submit', '--stdin', '--authenticated'], {
      input: body, encoding: 'utf8', timeout: 3000, stdio: ['pipe', 'ignore', 'pipe'],
    });
    if (result.status === 0) return;
    // Retrying an uncertain receipt reuses the exact producer-scoped message ID.
    const status = result.stderr?.match(/HTTP (\d{3})/)?.[1];
    if (attempt === 1 || errorCode(result.error) === 'ENOENT' || status?.startsWith('4')) {
      const failure = errorCode(result.error) ?? (status ? 'HTTP ' + status : 'exit ' + result.status);
      throw new Error('input submission failed (' + failure + ')');
    }
  }
}

function observe(event: Record<string, unknown>) {
  const prompt = mode === 'prompt';
  if (prompt && (event.hook_event_name !== 'UserPromptSubmit' || event.agent_id || event.agent_type)) return;
  if (mode === 'notify' && event.type !== 'agent-turn-complete') return;
  if (mode === 'interrupt' && event.hook_event_name !== 'Interrupt') return;
  const thread = mode === 'notify' ? event['thread-id'] : event.session_id;
  const turn = mode === 'notify' ? event['turn-id'] : event.turn_id;
  if (typeof thread !== 'string' || !thread || typeof turn !== 'string' || !turn) return;
  const { dir, file } = markerFor(thread, turn);
  if (mode === 'interrupt') {
    rmSync(file, { force: true });
    return;
  }
  // notify is a user-level callback shared by all threads. Only a top-level plugin
  // hook can admit a turn. The marker contains no prompt, reply or workspace path.
  let workspace;
  if (prompt) {
    workspace = workspaceFields(event.cwd);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = file + '.' + randomUUID();
    writeFileSync(tmp, JSON.stringify(workspace), { mode: 0o600 });
    renameSync(tmp, file);
  } else {
    try {
      workspace = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return;
      throw error;
    }
  }
  const text = prompt ? event.prompt : event['last-assistant-message'];
  if (typeof text === 'string' && text.trim()) {
    submit({
      producer: 'codex', attention: 'deferred', codexHost: codexHost(),
      id: prompt ? randomUUID() : hash(thread, turn, 'final'),
      sender: prompt ? 'me' : 'codex', receiver: prompt ? 'codex' : 'me',
      relation: prompt ? 'sent' : 'received', text, ...workspace,
    });
  }
  if (!prompt) rmSync(file, { force: true });
}

if (!['prompt', 'interrupt', 'notify'].includes(mode)) throw new Error('expected prompt, interrupt, or notify');
const payload = mode === 'notify' ? args.pop() : readFileSync(0, 'utf8');
try {
  if (payload) observe(JSON.parse(payload));
} catch (error) {
  // Never include event JSON, message text, or server response bodies in hook logs.
  console.error('aide:', error instanceof SyntaxError ? 'invalid Codex event JSON' : error instanceof Error ? error.message : 'observation failed');
}

// Codex appends its JSON as the last argument. Preserve any existing notify argv.
if (mode === 'notify' && args.length && payload) {
  const result = spawnSync(args[0], [...args.slice(1), payload], { stdio: 'inherit' });
  if (result.error) console.error('aide: existing notification command failed', errorCode(result.error));
  process.exitCode = result.status ?? 1;
}
