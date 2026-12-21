import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { hash, submit, workspaceFields } from '../core/input.mjs';

const [mode, ...args] = process.argv.slice(2);
const state = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'aide');

function markerFor(thread: string, turn: string) {
  const dir = join(state, 'turns');
  return { dir, file: join(dir, hash(thread, turn)) };
}

function errorCode(error: unknown) {
  return error instanceof Error && 'code' in error ? String(error.code) : undefined;
}

async function observe(event: Record<string, unknown>) {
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
  await submit('codex', { id: prompt ? randomUUID() : hash(thread, turn, 'final'), prompt, text, workspace });
  if (!prompt) rmSync(file, { force: true });
}

if (!['prompt', 'interrupt', 'notify'].includes(mode)) throw new Error('expected prompt, interrupt, or notify');
const payload = mode === 'notify' ? args.pop() : readFileSync(0, 'utf8');
try {
  if (payload) await observe(JSON.parse(payload));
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
