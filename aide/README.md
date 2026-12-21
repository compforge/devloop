# Aide

The Aide plugin lets Codex and DeepSeek Harness (DSH) consult your Aide records and contribute conversations to them. The `context` skill can look up a decision, find who owns a follow-up, or check for updates when you resume an investigation. Run `aidecli fs -h` to explore the catalogs.

## Setup

Use Aide server 0.4.29 and `aidecli` 0.1.12 or newer together with this plugin. These versions use the same authenticated conversation format. Install the CLI with `make -C cli install` in an Aide checkout. Make sure each host can find `aidecli` on PATH, including the desktop application.

Configure `~/.aide/cli.json` or set `AIDE_FS_TOKEN` and either `AIDE_PORT` (loopback, default 7433) or `AIDE_BASE_URL` (HTTPS). Both lookup and submission require the token. Check access with `aidecli fs ls /`.

### DeepSeek Harness

From a stable marketplace checkout, install the plugin in each profile you use. For Desktop, initialize and quit the app first, then use [its bundled CLI](../README.md#deepseek-harness).

```sh
dsh plugin --profile headless add ./aide
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add ./aide
```

DSH links the directory. Keep it in place and restart the profile. The plugin listens for new session events. It submits the owner's text, then sends the final reply only when the turn completes. Submissions run asynchronously in order within each session.

### Codex

Use Node.js 22.18+.

```sh
codex plugin marketplace add https://github.com/compforge/devloop.git
codex plugin add aide@devloop
```

Trust the plugin hooks in `/hooks` if prompted. Prompt capture starts when the plugin hook is active. To capture final replies, configure the top-level `notify` in `~/.codex/config.toml` once. Substitute an absolute path to the adapter in a stable devloop checkout. Restart Codex after setup.

```toml
notify = ["node", "/absolute/path/to/devloop/aide/adapters/codex.mts", "notify"]
```

If a notifier is already configured, append its original argv after `"notify"`. For example, an existing `["my-notifier", "--desktop"]` becomes:

```toml
notify = ["node", "/absolute/path/to/devloop/aide/adapters/codex.mts", "notify", "my-notifier", "--desktop"]
```

The adapter forwards the original notification payload to that command. Restore the original setting when removing the plugin.

A local marker under `$CODEX_HOME/aide/turns` pairs the final notification with the main thread's prompt hook. When upgrading, update the adapter path in `notify` and keep any existing notifier arguments.

## What reaches Aide

Each human message and each completed final reply becomes a separate Input. An interrupted turn can have only a question. Tool activity, progress, reasoning, injected context and subagent messages stay local.

The plugin sends `id`, `sender`, `receiver`, `text` and optional `topicKey` and `topicName` through `aidecli input submit --stdin`. Aide links `me` to the local user and identifies each open-source Agent/Harness product by its name (`codex` or `dsh`) across installations. It infers direction from the participants and schedules both messages as `deferred`.

A hash of the real workspace path groups both products under the same Topic. The directory basename supplies its suggested name. The plugin keeps absolute paths, host details, session IDs and turn IDs out of the message metadata.

Each submission has a three-second timeout and one retry for an uncertain receipt, using the same message ID. The plugin reports failures without logging message bodies. It skips empty text, preserves the complete submitted text and keeps no on-disk message queue.
