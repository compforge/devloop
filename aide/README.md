# Aide for Codex

`aide:context` reads decisions, notes and progress from the Aide FS view available to the caller. All workspaces use that same view. The plugin also submits each human prompt and each final reply as two independent Aide Inputs. Tool activity, progress updates and subagent messages stay local.

## Setup

Use Node.js 22.18+ and install the Go client from an Aide checkout with `make -C cli install`. The binary on the Codex process's PATH must support `aidecli input submit --stdin`. Set `AIDE_PORT` for the loopback Aide endpoint (default 7433) and `AIDE_FS_TOKEN` for FS reads. An SSH tunnel can supply the local endpoint.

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

Ask Codex to look up an earlier decision in Aide or invoke `aide:context`. The skill calls `aidecli fs` on demand. To inspect the currently visible catalogs, run `aidecli fs ls /`.

The producer sends `me → codex` as `sent` and `codex → me` as `received`. Both Inputs have `attention: "deferred"` so Aide can batch these development records under the Topic policy. Install an Aide server that accepts the optional `attention` field on `POST /inputs`. The plugin derives an opaque `topicKey` from the real workspace directory and uses its basename as the suggested Topic name. A local turn marker under `$CODEX_HOME/aide/turns` pairs the user-level notification with an active main-thread plugin hook. Aide receives the workspace key and display name. Session IDs, turn IDs and transcript paths stay local.

An interrupted turn can have just a question. Submissions have a three-second timeout per attempt and retry an uncertain receipt once with the same event ID. A rejected Input (including text above Aide's size limit) or exhausted retry is reported on stderr. Message bodies are neither truncated nor queued on disk.
