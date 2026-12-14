# Aide for Codex

Your Codex history records what you and Codex discussed. In the meantime, teammates may have agreed on a design in chat, merged a fix, or deployed a new version. Your personal agent, Aide, organizes updates from connected systems into a Topic tree that Codex can consult across workspaces.

For example, you might say “Let’s pick up yesterday’s failed import.” Through `aide:context`, Codex can find a teammate’s note that a fix was deployed overnight, then check the latest import run to see whether it succeeded.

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

When you ask what others have been working on, who owns a follow-up, or what the team decided, the skill directs Codex to check Aide first, even if you don’t mention it. It also prompts Codex to check for updates when resuming work and to consult relevant topics before design decisions, non-trivial changes, or investigations of recurring issues.

You can invoke `aide:context` directly to look up a decision or note. Run `aidecli fs -h` to explore the available catalogs and search options.

The producer sends `me → codex` as `sent` and `codex → me` as `received`. Both Inputs have `attention: "deferred"` so Aide can batch these development records under the Topic policy. Install the Aide server and CLI with support for authenticated Codex host observations before upgrading the plugin. Each Input carries the plugin host OS and hostname (IP fallback). Aide links the existing Me and a Person named `codex-{os}-{hostname or IP}`. The installation ID in `$CODEX_HOME/aide/installation-id` is shared across workspaces and survives hostname changes. The plugin derives an opaque `topicKey` from the real workspace directory and uses its basename as the suggested Topic name. A local turn marker under `$CODEX_HOME/aide/turns` pairs the user-level notification with an active main-thread plugin hook. Aide receives the workspace key and display name. Session IDs, turn IDs and transcript paths stay local.

An interrupted turn can have just a question. Submissions have a three-second timeout per attempt and retry an uncertain receipt once with the same event ID. A rejected Input (including text above Aide's size limit) or exhausted retry is reported on stderr. Message bodies are neither truncated nor queued on disk.
