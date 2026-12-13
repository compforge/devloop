# Aide for Codex

Your personal agent, Aide, can organize thousands of inputs from external systems into a Topic tree. With `aide:context`, Codex can follow a topic across workspaces to learn how a related system works, why a colleague proposed a change, and what the team decided.

For example, a repository might show that a client retries a request three times. A topic about the integration might explain which limit the other service enforces and why the team chose that retry policy.

The plugin also submits each human prompt and each final reply as two independent Aide Inputs. Tool activity, progress updates and subagent messages stay local.

## Setup

Use Node.js 22.18+ and install the Go client from an Aide checkout with `make -C cli install`. The binary on the Codex process's PATH must support `aidecli input submit --stdin --authenticated`. Set `AIDE_PORT` for the loopback Aide endpoint (default 7433) and `AIDE_FS_TOKEN` for FS reads and participant attribution. The CLI also reads `~/.aide/cli.json` and supports an HTTPS endpoint. An SSH tunnel can supply the local endpoint.

```sh
codex plugin marketplace add https://github.com/compforge/devloop.git
codex plugin add aide@devloop
```

Trust the plugin hooks in `/hooks` if prompted. Prompt capture starts when the plugin hook is active. To capture final replies, configure the top-level `notify` in `~/.codex/config.toml` once. Substitute an absolute path to the adapter in a stable devloop checkout. Restart Codex after setup.

```toml
notify = ["node", "/absolute/path/to/devloop/aide/hooks/observe.mts", "notify"]
```

If a notifier is already configured, append its original argv after `"notify"`. For example, an existing `["my-notifier", "--desktop"]` becomes:

```toml
notify = ["node", "/absolute/path/to/devloop/aide/hooks/observe.mts", "notify", "my-notifier", "--desktop"]
```

The adapter forwards the original notification payload to that command. Restore the original setting when removing the plugin.

## Using it

The skill asks Codex to check Aide before making design decisions, implementing non-trivial changes, investigating recurring issues, or resuming work. It also prompts Codex to look up people, projects, and past decisions without waiting for you to mention Aide. You can also invoke `aide:context` to look up a specific decision or note. To inspect the currently visible catalogs, run `aidecli fs ls /`.

The producer sends `me → codex` as `sent` and `codex → me` as `received`. Both Inputs have `attention: "deferred"` so Aide can batch these development records under the Topic policy. Install the Aide server and CLI with support for authenticated Codex host observations before upgrading the plugin. Each Input carries the plugin host OS and hostname (IP fallback). Aide links the existing Me and a Person named `codex-{os}-{hostname or IP}`. The installation ID in `$CODEX_HOME/aide/installation-id` is shared across workspaces and survives hostname changes. The plugin derives an opaque `topicKey` from the real workspace directory and uses its basename as the suggested Topic name. A local turn marker under `$CODEX_HOME/aide/turns` pairs the user-level notification with an active main-thread plugin hook. Aide receives the workspace key and display name. Session IDs, turn IDs and transcript paths stay local.

An interrupted turn can have just a question. Submissions have a three-second timeout per attempt and retry an uncertain receipt once with the same event ID. A rejected Input (including text above Aide's size limit) or exhausted retry is reported on stderr. Message bodies are neither truncated nor queued on disk.
