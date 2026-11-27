import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { main } from "../bin/xiaoxiong.mjs";
import { serveMcp } from "../src/mcp.mjs";
import { redact } from "../src/errors.mjs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
function fake() {
  const calls = [];
  return {
    calls,
    call: async (...args) => {
      calls.push(args);
      return { done: true };
    },
    close() {},
    status: async () => ({ connected: true }),
  };
}
test("CLI maps routes and UTF-8 JSON via stdin without shell secrets", async () => {
  const c = fake(),
    stdin = new PassThrough();
  stdin.end(
    "\uFEFF" +
      JSON.stringify({
        providerId: "p",
        credentials: { apiKey: "secret-only-stdin" },
      }),
  );
  const result = await main(["channels", "update", "--file", "-"], {
    stdin,
    clientFactory: () => c,
  });
  assert(result.ok);
  assert.equal(c.calls[0][0], "channels.update");
  assert.equal(c.calls[0][1].credentials.apiKey, "secret-only-stdin");
  assert(!JSON.stringify(result).includes("secret-only-stdin"));
});
test("CLI refuses unknown flags and missing mutation IDs", async () => {
  assert.equal(
    (await main(["--api-key", "oops"])).error.code,
    "INVALID_ARGUMENT",
  );
  const stdin = new PassThrough();
  stdin.end('{"draftId":"d","commands":[]}');
  const c = fake();
  assert.equal(
    (
      await main(["draft", "apply", "--file", "-"], {
        stdin,
        clientFactory: () => c,
      })
    ).error.code,
    "INVALID_ARGUMENT",
  );
  assert.equal(c.calls.length, 0);
});
test("redaction covers nested credential fields and literal submitted secrets", () => {
  assert.deepEqual(
    redact(
      {
        safe: 1,
        apiKey: "abc",
        config: { refreshToken: "def", value_base64: "xyz" },
        message: "abc-value",
      },
      ["abc-value"],
    ),
    {
      safe: 1,
      apiKey: "[redacted]",
      config: { refreshToken: "[redacted]", value_base64: "[redacted]" },
      message: "[redacted]",
    },
  );
});
test("MCP initialize/list/call obey stdio JSON RPC and no raw call tool", async () => {
  const input = new PassThrough(),
    output = new PassThrough();
  let raw = "";
  output.on("data", (c) => (raw += c));
  const c = fake();
  const promise = serveMcp(c, { input, output });
  input.end(
    [
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26" },
      },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "xiaoxiong_draft_get", arguments: { draftId: "d" } },
      },
    ]
      .map((v) => JSON.stringify(v))
      .join("\n") + "\n",
  );
  await promise;
  const replies = raw.trim().split("\n").map(JSON.parse);
  assert.equal(replies[0].result.protocolVersion, "2025-03-26");
  assert(
    replies[1].result.tools.some((t) => t.name === "xiaoxiong_plugins_list"),
  );
  assert(
    replies[1].result.tools.some((t) => t.name === "xiaoxiong_draft_overview"),
  );
  assert(
    replies[1].result.tools.some((t) => t.name === "xiaoxiong_draft_query"),
  );
  assert(!replies[1].result.tools.some((t) => t.name.includes("secret_get")));
  assert.equal(c.calls[0][0], "draft.get");
  assert.equal(replies[2].result.isError, false);
});

test("CLI rejects surplus arguments before any application mutation", async () => {
  const client = fake();
  const result = await main(["task", "cancel", "task-1", "unexpected"], {
    clientFactory: () => client,
  });
  assert.equal(result.error.code, "INVALID_ARGUMENT");
  assert.equal(client.calls.length, 0);
});

test("version diagnoses the entry without discovering or authenticating the app", async () => {
  const result = await main(["--version"], {
    clientFactory: () => { throw new Error("Version must remain local"); },
  });
  const pkg = JSON.parse(await fs.readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(result.result.version, pkg.version);
  assert.equal(result.result.entryPath, fileURLToPath(new URL("../bin/xiaoxiong.mjs", import.meta.url)));
});

test("bundled Skill installs matching resources without a source checkout path", async (t) => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "xiaoxiong-bundled-"));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const target = path.join(temporary, "skill");
  const result = await main(["skills", "install", "bundled", "--target", target], {
    clientFactory: () => { throw new Error("Skill installation must remain local"); },
  });
  assert.equal(result.ok, true);
  assert.equal(result.result.installed, true);
  assert.equal(await fs.readFile(path.join(target, "references", "installation.md"), "utf8"), await fs.readFile(new URL("../skills/xiaoxiong-ai/references/installation.md", import.meta.url), "utf8"));
});

test("CLI routes draft overview/query flags and passes --timeout through", async () => {
  const createdOpts = [];
  const c = fake();
  const res = await main(
    [
      "draft",
      "query",
      "draft-486",
      "--entity",
      "shot",
      "--episode",
      "ep-1",
      "--offset",
      "50",
      "--limit",
      "25",
      "--view",
      "standard",
      "--timeout",
      "90000",
    ],
    {
      clientFactory: (opts) => {
        createdOpts.push(opts);
        return c;
      },
    },
  );
  assert.equal(res.ok, true);
  assert.equal(createdOpts[0].timeoutMs, 90000);
  assert.equal(c.calls[0][0], "draft.query");
  assert.deepEqual(c.calls[0][1], {
    draftId: "draft-486",
    entity: "shot",
    episodeId: "ep-1",
    offset: 50,
    limit: 25,
    view: "standard",
  });
  assert.equal(
    (await main(["draft", "query", "d", "--entity", "shot", "--limit", "500"], { clientFactory: () => c })).error.code,
    "INVALID_ARGUMENT",
  );
});

test("draft get --output assembles chunks when host supports overview/query and warns on revision shift", async (t) => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "xiaoxiong-chunked-"));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const outFile = path.join(temporary, "draft.json");
  const calls = [];
  const client = {
    warnings: [],
    authorize: async () => ({ connected: true }),
    supportsMethod: (m) => m === "draft.overview" || m === "draft.query",
    call: async (method, params) => {
      calls.push([method, params]);
      if (method === "draft.overview") {
        return {
          id: "d-big",
          title: "Big Draft",
          scopeRevision: 10,
          counts: { episodes: 1, assets: 0, scenes: 0, shots: 2 },
          episodes: [{ id: "ep-1", title: "Ep 1", shotCount: 2 }],
          canvasSummary: { revision: 1, nodeCount: 1, edgeCount: 0 },
        };
      }
      if (method === "draft.query") {
        if (params.entity === "episode") {
          return { draftId: "d-big", entity: "episode", scopeRevision: 10, total: 1, offset: 0, limit: 100, hasMore: false, nextOffset: null, items: [{ id: "ep-1", title: "Ep 1", text: "正文" }] };
        }
        if (params.entity === "shot" && params.offset === 0) {
          return { draftId: "d-big", entity: "shot", scopeRevision: 10, total: 2, offset: 0, limit: 100, hasMore: true, nextOffset: 1, items: [{ id: "s1" }] };
        }
        if (params.entity === "shot" && params.offset === 1) {
          return { draftId: "d-big", entity: "shot", scopeRevision: 11, total: 2, offset: 1, limit: 100, hasMore: false, nextOffset: null, items: [{ id: "s2" }] };
        }
        return { draftId: "d-big", entity: params.entity, scopeRevision: 10, total: 0, offset: 0, limit: 100, hasMore: false, nextOffset: null, items: [] };
      }
      if (method === "draft.rows") {
        return [{ entity: "canvas", id: "d-big", version: 1, data: { nodes: [{ id: "n1" }], edges: [] } }];
      }
      throw new Error(`Unexpected call ${method}`);
    },
    close() {},
  };
  const stderr = new PassThrough();
  let progressText = "";
  stderr.on("data", (d) => (progressText += d));
  const res = await main(["draft", "get", "d-big", "--output", outFile], {
    stderr,
    clientFactory: () => client,
  });
  assert.equal(res.ok, true);
  assert.equal(res.warnings[0].code, "DRAFT_CHANGED_DURING_READ");
  assert(!calls.some(([m]) => m === "draft.get"));
  const saved = JSON.parse(await fs.readFile(outFile, "utf8"));
  assert.equal(saved.id, "d-big");
  assert.equal(saved.counts, undefined);
  assert.equal(saved.episodes[0].text, "正文");
  assert.deepEqual(saved.storyboard, [{ id: "s1" }, { id: "s2" }]);
  assert.equal(saved.canvasState.nodes[0].id, "n1");
  assert.equal(saved.scopeRevision, 11);
  assert(progressText.includes('"entity":"shot"'));
});

test("export script queries episodes only when host supports draft.query", async (t) => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "xiaoxiong-export-"));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const calls = [];
  const client = {
    authorize: async () => ({ connected: true }),
    supportsMethod: (m) => m === "draft.query",
    call: async (method, params) => {
      calls.push([method, params]);
      if (method === "draft.query") {
        return {
          draftId: "d-big",
          entity: "episode",
          total: 1,
          offset: 0,
          limit: 100,
          hasMore: false,
          nextOffset: null,
          items: [{ id: "ep-1", title: "第一集", text: "剧本文本" }],
        };
      }
      throw new Error(`Unexpected call ${method}`);
    },
    close() {},
  };
  const stdin = new PassThrough();
  stdin.end(JSON.stringify({ draftId: "d-big" }));
  const res = await main(["export", "script", "--file", "-", "--output", temporary], {
    stdin,
    clientFactory: () => client,
  });
  assert.equal(res.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "draft.query");
  assert.equal(calls[0][1].entity, "episode");
  assert.equal(await fs.readFile(res.result.files[0], "utf8"), "剧本文本");
});

test("draft get timeout includes large-draft guidance hint", async () => {
  const client = {
    call: async () => {
      throw Object.assign(new Error("Application response timed out"), {
        code: "APP_TIMEOUT",
        details: {},
      });
    },
    close() {},
  };
  const res = await main(["draft", "get", "d-big"], { clientFactory: () => client });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, "APP_TIMEOUT");
  assert(res.error.details.hint.includes("draft overview"));
});
