# Install the official CLI

The Skill supplies instructions and contracts; the CLI is a separate executable installed from the same official package. Node.js 22+ and npm are required.

1. Check `xiaoxiong --version`. It returns the CLI version and actual entry path without connecting to the app. To inspect command resolution, use `Get-Command xiaoxiong -All` on Windows PowerShell or `command -v xiaoxiong` on macOS/Linux.
2. If the command is missing and the official distribution `.tgz` path is known, run `npm install --global /absolute/path/to/xiaoxiong-ai-agent-0.1.1.tgz`. If the confirmed official repository/package directory is available instead, run `npm run install:local` from that directory. The script packs and installs an independent copy in npm's global prefix, so moving the source does not break the CLI. Respect any workspace shell wrapper such as `rtk` when running these commands.
3. Run `xiaoxiong --version` again, then `xiaoxiong auth status`. If npm's global command directory is absent from PATH, use `npm prefix --global` to identify that directory and fix the shell PATH. On Windows the command shim is directly under that prefix; on macOS/Linux it is under its `bin` directory.

The official source repository is `git@github.com:adam-web3-developer9/xiaoxiong-skill.git`. The package is not published to the npm registry. Do not guess an npm registry package, download or execute a similarly named package, search Downloads for old source, or run an arbitrary `bin/xiaoxiong.mjs` as a fallback. If neither a known official distribution nor a confirmed official checkout is available, report that the CLI installation is missing and request the official package location.

The installed CLI includes the matching Skill. For a new Skill destination, use `xiaoxiong skills install bundled --target /absolute/path/to/.agents/skills/xiaoxiong-ai` (or the host's `.claude/skills` / `.opencode/skills` destination). This copies bundled files without running scripts and does not overwrite an existing Skill. Existing installations can be updated through their host's Skill update workflow using this package's `skills/xiaoxiong-ai` directory.

Configure MCP with the installed command `xiaoxiong mcp`. CLI, MCP and Codex sessions use the same saved authorization for the same OS user and app data directory. Run `auth status` first; a new terminal or conversation does not require a new login. Broader scopes use an approved update of the existing authorization, and smaller tasks pass their draft ID to the business command.
