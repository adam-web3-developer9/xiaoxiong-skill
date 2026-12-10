#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AgentClient, ALL_SCOPES, CLIENT_VERSION } from "../src/client.mjs";
import { METHODS } from "../src/catalog.mjs";
import { prepareBatch } from "../src/batch.mjs";
import { fetchAllEntities, fetchDraftAssembled } from "../src/draft.mjs";
import { checkPromptCommands, packCreativeToCommands } from "../src/creative.mjs";
import { exportScripts } from "../src/export.mjs";
import { serveMcp } from "../src/mcp.mjs";
import { assert, publicError, secretValues } from "../src/errors.mjs";
import { stateHome, readReceipt } from "../src/storage.mjs";
export const help = {
  name: "xiaoxiong",
  version: CLIENT_VERSION,
  usage: "xiaoxiong [--data-root PATH] <command>",
  commands: [
    "auth login [--scopes read,edit] [--drafts *]",
    "auth status",
    "auth logout",
    "doctor",
    "capabilities",
    "batch prepare --file selection.json [--output batch.json] (local only)",
    "draft pack-creative DRAFT_ID --file creative.json [--output commands.json]",
    "draft check-prompts DRAFT_ID --file commands.json",
    "draft context DRAFT_ID [--episode EP_ID] [--shots id1,id2] [--no-episode-text] [--only-focused-assets]",
    "style list [--library all|global|comic]",
    "review status DRAFT_ID [--episode EP_ID] [--shots id1,id2] [--only-issues]",
    "review run --file payload.json",
    "review acknowledge --file payload.json",
    "review dismiss --file payload.json",
    ...Object.keys(METHODS).filter(
      (x) =>
        ![
          "capabilities",
          "draft context",
          "style list",
          "review status",
          "review run",
          "review acknowledge",
          "review dismiss",
        ].includes(x),
    ),
    "export script --file selection.json --output DIRECTORY",
    "export jianying --file intent.json",
    "export comic --file intent.json",
    "task wait TASK_ID",
    "call METHOD --file request.json",
    "receipt get REQUEST_ID",
    "skills list [--root DIR]",
    "skills inspect PATH",
    "skills read PATH",
    "skills resource SKILL_ROOT RELATIVE_PATH",
    "skills install SOURCE|bundled --target DIR",
    "mcp",
  ],
  notes: [
    "Run auth status first. auth login reuses sufficient saved authorization; broader access updates the same authorization after application approval.",
    "CLI, MCP and Codex sessions share saved authorization for the same OS user and app data root. Account passwords are never requested.",
    "Use --version to see the installed CLI version and entry path; install the official package rather than running a Downloads source copy.",
    "Complex payloads use UTF-8 JSON --file FILE or --file - (stdin). Do not put secrets on the command line.",
    "Use --scopes read,edit,generate,export,channels.read,channels.write,channels.credentials.write only as needed.",
    "Every mutating draft.apply/task.intent payload preserves its explicit commandId/requestId. Unknown outcomes are never automatically resubmitted.",
    "The app v2 integration is required. Legacy v1 token discovery is not used.",
  ],
};
function parse(argv) {
  const flags = {},
    pos = [];
  const values = new Set([
    "--data-root",
    "--home",
    "--file",
    "--scopes",
    "--drafts",
    "--root",
    "--target",
    "--draft",
    "--entity",
    "--episode",
    "--shots",
    "--offset",
    "--limit",
    "--view",
    "--status",
    "--type",
    "--capability",
    "--library",
    "--interval",
    "--timeout",
    "--output",
  ]);
  const booleans = new Set(["--only-issues", "--no-episode-text", "--only-focused-assets"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--version" || a === "-v") return { version: true };
    if (a === "--help" || a === "-h") return { help: true };
    if (a.startsWith("-")) {
      if (booleans.has(a)) {
        assert(!Object.hasOwn(flags, a), `Duplicate option ${a}`);
        flags[a] = true;
      } else {
        assert(values.has(a), "Unknown option; use --help");
        assert(
          argv[i + 1] !== undefined && !argv[i + 1].startsWith("--"),
          `Missing value for ${a}`,
        );
        assert(!Object.hasOwn(flags, a), `Duplicate option ${a}`);
        flags[a] = argv[++i];
      }
    } else pos.push(a);
  }
  return { flags, pos };
}
async function jsonInput(file, input) {
  assert(file, "--file is required for this operation");
  const raw =
    file === "-"
      ? await new Promise((resolve, reject) => {
          let chunks = "";
          input.setEncoding("utf8");
          input.on("data", (x) => (chunks += x));
          input.on("end", () => resolve(chunks));
          input.on("error", reject);
        })
      : await fs.readFile(file, "utf8");
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    throw Object.assign(new Error("Input must be valid UTF-8 JSON"), {
      code: "INVALID_JSON",
    });
  }
}
async function saveOutput(result, file) {
  await fs.writeFile(file, JSON.stringify(result, null, 2) + "\n", {
    flag: "wx", mode: 0o600,
  });
  return { ok: true, result: { savedTo: path.resolve(file) } };
}
export async function main(
  argv,
  {
    stdout = process.stdout,
    stderr = process.stderr,
    stdin = process.stdin,
    clientFactory = (opts) => new AgentClient(opts),
  } = {},
) {
  let client;
  let payload = {};
  try {
    const parsed = parse(argv);
    if (parsed.version) return { ok: true, result: { name: help.name, version: CLIENT_VERSION, entryPath: fileURLToPath(import.meta.url) } };
    if (parsed.help || !parsed.pos?.length) return { ok: true, result: help };
    const { flags, pos } = parsed;
    const [domain, action, id, extra] = pos;
    const candidate =
      METHODS[domain === "capabilities" ? domain : `${domain} ${action}`];
    const expected =
      domain === "skills"
        ? action === "resource"
          ? 4
          : action === "list"
            ? 2
            : 3
        : domain === "receipt" ||
            (domain === "task" && action === "wait") ||
            (domain === "draft" && ["pack-creative", "check-prompts"].includes(action))
          ? 3
          : ["mcp", "doctor", "capabilities"].includes(domain)
            ? 1
            : candidate?.id
              ? 3
              : 2;
    assert(
      pos.length === expected,
      "Unexpected or missing command arguments; use --help",
    );
    if (domain === "skills") {
      const mod = await import("../src/skills.mjs");
      let result;
      if (action === "list")
        result = await mod.discoverSkills(
          flags["--root"]
            ? [flags["--root"]]
            : [
                path.resolve(".agents/skills"),
                path.resolve(".opencode/skills"),
                path.resolve("skills"),
              ],
        );
      else if (action === "inspect") result = await mod.inspectSkill(id);
      else if (action === "read") result = await mod.readSkill(id);
      else if (action === "resource")
        result = await mod.readSkillResource(id, extra);
      else if (action === "install") {
        assert(flags["--target"], "--target is required");
        result = await mod.installSkill(id === "bundled" ? fileURLToPath(new URL("../skills/xiaoxiong-ai", import.meta.url)) : id, flags["--target"]);
      } else assert(false, "Unknown skills command");
      return { ok: true, result };
    }
    if (domain === "receipt" && action === "get")
      return {
        ok: true,
        result: await readReceipt(flags["--home"] || stateHome(), id),
      };
    if (domain === "batch" && action === "prepare") {
      payload = await jsonInput(flags["--file"], stdin);
      const result = prepareBatch(payload);
      return flags["--output"]
        ? await saveOutput(result, flags["--output"])
        : { ok: true, result };
    }
    let requestTimeoutMs;
    if (flags["--timeout"] !== undefined) {
      requestTimeoutMs = Number(flags["--timeout"]);
      assert(
        Number.isFinite(requestTimeoutMs) && requestTimeoutMs > 0,
        "--timeout must be a positive number",
      );
    }
    client = clientFactory({
      dataRoot: flags["--data-root"],
      home: flags["--home"],
      ...(domain !== "task" && requestTimeoutMs !== undefined
        ? { timeoutMs: requestTimeoutMs }
        : {}),
    });
    if (domain === "mcp") {
      await serveMcp(client, { input: stdin, output: stdout });
      return null;
    }
    let result;
    if (domain === "auth") {
      if (action === "login")
        result = await client.login({
          scopes:
            flags["--scopes"] === "all"
              ? ALL_SCOPES
              : flags["--scopes"]?.split(",") || ["read", "edit"],
          draftIds:
            flags["--drafts"] === "none"
              ? []
              : flags["--drafts"]?.split(",") || ["*"],
          onPending: (p) =>
            stderr.write(JSON.stringify({ authorization: p }) + "\n"),
        });
      else if (action === "status") result = await client.status();
      else if (action === "logout") result = await client.logout();
      else assert(false, "Unknown auth command");
    } else if (domain === "export") {
      payload = await jsonInput(flags["--file"], stdin);
      if (action === "script")
        return {
          ok: true,
          result: await exportScripts(client, payload, flags["--output"]),
        };
      assert(["jianying", "comic"].includes(action), "Unknown export command");
      assert(payload.requestId, "requestId is required");
      result = await client.call(
        "task.intent",
        {
          ...payload,
          action: action === "comic" ? "comicJianyingExport" : "jianyingExport",
        },
        { write: true },
      );
    } else if (domain === "doctor")
      result = {
        node: process.version,
        application: await client.connect(),
        session: await client.status(),
      };
    else if (domain === "task" && action === "wait") {
      assert(id, "taskId required");
      result = await client.waitTask(id, {
        intervalMs: Number(flags["--interval"] || 2000),
        timeoutMs: Number(flags["--timeout"] || 1800000),
        onProgress: (p) => stderr.write(JSON.stringify({ task: p }) + "\n"),
      });
    } else if (domain === "draft" && (action === "pack-creative" || action === "check-prompts")) {
      assert(id, "draftId is required");
      payload = await jsonInput(flags["--file"], stdin);
      if (typeof client.authorize === "function") await client.authorize();
      const fetched = await fetchAllEntities(client, id, "asset", { view: "full" });
      const draftAssets = Array.isArray(fetched?.items) ? fetched.items : [];
      if (action === "check-prompts") {
        result = checkPromptCommands(payload, draftAssets);
      } else {
        const packed = packCreativeToCommands(
          payload,
          {
            commandId: payload.commandId || `cmd-creative-${Date.now()}`,
            draftId: id,
            windowId: payload.windowId || "agent:creative",
            normalizeSyntax: payload.normalizeSyntax !== false,
          },
          draftAssets,
        );
        if (flags["--output"]) {
          await fs.writeFile(
            flags["--output"],
            JSON.stringify(packed.request, null, 2) + "\n",
            { flag: "wx", mode: 0o600 },
          );
          return {
            ok: true,
            result: {
              savedTo: path.resolve(flags["--output"]),
              commandId: packed.request.commandId,
              report: packed.report,
            },
          };
        }
        result = packed;
      }
    } else {
      const key =
        domain === "capabilities" ? "capabilities" : `${domain} ${action}`;
      const spec = METHODS[key];
      assert(spec || domain === "call", "Unknown command; use --help");
      if (flags["--file"]) payload = await jsonInput(flags["--file"], stdin);
      else if (spec?.file) assert(false, "--file is required");
      assert(
        payload && typeof payload === "object",
        "JSON input must be an object",
      );
      if (spec?.id) {
        assert(id, `${spec.id} is required`);
        if (Array.isArray(payload) && spec.method === "draft.rows")
          payload = { entities: payload };
        payload[spec.id] = id;
      }
      if (flags["--draft"]) payload.draftId = flags["--draft"];
      if (flags["--entity"]) payload.entity = flags["--entity"];
      if (flags["--episode"]) payload.episodeId = flags["--episode"];
      if (flags["--shots"] !== undefined) {
        const shots = flags["--shots"]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        assert(shots.length > 0, "--shots must contain at least one shot ID");
        payload.shotIds = shots;
      }
      if (flags["--only-issues"]) payload.onlyIssues = true;
      if (flags["--no-episode-text"]) payload.includeEpisodeText = false;
      if (flags["--only-focused-assets"]) payload.includeAllAssets = false;
      if (flags["--library"]) payload.library = flags["--library"];
      if (flags["--offset"] !== undefined) {
        const offset = Number(flags["--offset"]);
        assert(
          Number.isInteger(offset) && offset >= 0,
          "--offset must be a non-negative integer",
        );
        payload.offset = offset;
      }
      if (flags["--limit"] !== undefined) {
        const limit = Number(flags["--limit"]);
        assert(
          Number.isInteger(limit) && limit >= 1 && limit <= 200,
          "--limit must be an integer between 1 and 200",
        );
        payload.limit = limit;
      }
      if (flags["--view"]) payload.view = flags["--view"];
      if (flags["--status"]) payload.status = flags["--status"];
      if (flags["--type"]) payload.type = flags["--type"];
      if (flags["--capability"]) payload.capability = flags["--capability"];
      if ((spec?.method || action) === "draft.apply") {
        assert(payload.commandId, "commandId is required");
        assert(payload.draftId, "draftId is required");
      }
      if ((spec?.method || action) === "task.intent")
        assert(payload.requestId, "requestId is required");
      if ((spec?.method || action) === "videoReview.run") {
        assert(payload.draftId, "draftId is required");
        assert(payload.requestId, "requestId is required");
        assert(payload.mode, "mode is required");
      }
      if (
        spec?.method === "draft.get" &&
        flags["--output"] &&
        typeof client.supportsMethod === "function"
      ) {
        if (typeof client.authorize === "function") await client.authorize();
        if (
          client.supportsMethod("draft.overview") &&
          client.supportsMethod("draft.query")
        ) {
          result = await fetchDraftAssembled(client, payload.draftId, {
            onProgress: (p) =>
              stderr.write(JSON.stringify({ progress: p }) + "\n"),
          });
        } else {
          result = await client.call("draft.get", payload, { write: false });
        }
      } else {
        try {
          result = await client.call(
            spec?.method || action,
            payload,
            spec ? { write: !spec.read } : {},
          );
        } catch (e) {
          if (e?.code === "APP_TIMEOUT" && (spec?.method || action) === "draft.get") {
            e.details = {
              ...e.details,
              method: "draft.get",
              hint: "Draft may be large. Use 'xiaoxiong draft overview <id>' + 'xiaoxiong draft query <id> --entity shot', 'xiaoxiong draft get <id> --output FILE', or pass '--timeout MS'.",
            };
          }
          throw e;
        }
      }
    }
    if (flags["--output"]) {
      const saved = await saveOutput(result, flags["--output"]);
      if (client?.warnings?.length) saved.warnings = client.warnings;
      return saved;
    }
    return {
      ok: true,
      result,
      ...(client?.warnings?.length ? { warnings: client.warnings } : {}),
    };
  } catch (e) {
    return { ok: false, error: publicError(e, secretValues(payload)) };
  } finally {
    client?.close();
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(await fs.realpath(process.argv[1])).href
) {
  const result = await main(process.argv.slice(2));
  if (result) {
    process.stdout.write(JSON.stringify(result) + "\n");
    if (!result.ok) process.exitCode = 1;
  }
}
