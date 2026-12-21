import { hash, submit, workspaceFields } from '../core/input.mjs';

export const name = 'aide';
export const inject = ['sessions'];

function textOf(message) {
  return message.content.filter(block => block.type === 'text').map(block => block.text).join('');
}

/**
 * @spec Only live owner messages and completed replies to human turns enter Aide.
 * @case tests/observe.test.mjs
 * @why DSH uses user/message for injected context and assistant/message for tool steps too.
 */
export function apply(ctx) {
  const turns = new WeakMap();
  const pending = new Map();

  function enqueue(session, workspace, message, prompt) {
    const input = { id: hash(session.id, message.id), text: textOf(message), prompt, workspace };
    // Preserve order within a Session without blocking other Sessions or DSH's append feed.
    const task = (pending.get(session) ?? Promise.resolve())
      .then(() => submit('dsh', input))
      // Headless has no default console exporter for Cordis warnings.
      .catch(error => console.warn('aide: DSH %s: %s', prompt ? 'prompt' : 'reply', error.message))
      .finally(() => { if (pending.get(session) === task) pending.delete(session); });
    pending.set(session, task);
  }

  ctx.on('session/event', (session, { type, data }) => {
    const { origin, delegationDepth } = session.header;
    if (origin === 'subagent' || origin === 'side' || delegationDepth > 0) return;
    if (type === 'turn/start') {
      turns.delete(session);
      return;
    }
    if (type === 'user/message' && data.source.kind === 'user') {
      turns.delete(session);
      if (data.source.principal !== undefined) return;
      const workspace = workspaceFields(ctx.get('workingDirectory')?.get(session) ?? session.header.cwd);
      turns.set(session, { workspace });
      enqueue(session, workspace, data, true);
      return;
    }
    const turn = turns.get(session);
    if (!turn) return;
    if (type === 'step/start') turn.reply = undefined;
    if (type === 'assistant/message') {
      turn.reply = data.interrupted || data.message.content.some(block => block.type === 'tool-call')
        ? undefined : data.message;
    }
    if (type === 'turn/end') {
      turns.delete(session);
      if (data.reason.kind === 'completed' && turn.reply) enqueue(session, turn.workspace, turn.reply, false);
    }
  });

  // Headless can begin shutdown immediately after the final turn/end.
  ctx.effect(() => async () => { await Promise.all(pending.values()); });
}
