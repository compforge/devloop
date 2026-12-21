import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { basename, isAbsolute } from 'node:path';

export function hash(...parts) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/** @spec A real workspace shares one Topic across products and symlink aliases. */
export function workspaceFields(cwd) {
  if (typeof cwd !== 'string' || !isAbsolute(cwd)) return {};
  const path = existsSync(cwd) ? realpathSync(cwd) : cwd;
  const topicName = basename(path).trim();
  return { topicKey: 'workspace:' + hash(path), ...(topicName && topicName.length <= 80 ? { topicName } : {}) };
}

function send(body) {
  return new Promise(resolve => {
    const child = execFile('aidecli', ['input', 'submit', '--stdin'],
      { timeout: 3000, killSignal: 'SIGKILL' }, (error, _stdout, stderr) => {
        // Diagnostics must not contain the body or a server response.
        const status = stderr.match(/HTTP (\d{3})/)?.[1];
        resolve(error && { code: error.code ?? error.signal, status });
      });
    // If the CLI exits before reading stdin, its failure reaches the callback above.
    child.stdin.on('error', () => {});
    child.stdin.end(body);
  });
}

/** @spec Retry uncertain receipts once using the same message identity. */
export async function submit(product, { id, prompt, text, workspace }) {
  if (typeof text !== 'string' || !text.trim()) return;
  const body = JSON.stringify({
    id, sender: prompt ? 'me' : product, receiver: prompt ? product : 'me', text,
    topicKey: workspace.topicKey, topicName: workspace.topicName,
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const failure = await send(body);
    if (!failure) return;
    if (attempt || failure.code === 'ENOENT' || failure.status?.startsWith('4')) {
      const reason = failure.status ? 'HTTP ' + failure.status : failure.code;
      throw new Error('input submission failed (' + reason + ')');
    }
  }
}
