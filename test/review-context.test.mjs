import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { main as cliMain } from "../bin/xiaoxiong.mjs";
import { inputSchema, toolsCatalog, toolName } from "../src/catalog.mjs";

function fakeClient() {
  const calls = [];
  return {
    calls,
    async call(method, params, options) {
      calls.push({ method, params, options });
      return { ok: true, method };
    },
    close() {},
  };
}

test("catalog exposes strict schemas and read/write annotations for draft.context and videoReview.*", () => {
  const byName = new Map(toolsCatalog().map((tool) => [tool.name, tool]));

  const ctx = byName.get(toolName("draft.context"));
  assert.equal(ctx.annotations.readOnlyHint, true);
  assert.equal(ctx.inputSchema.additionalProperties, false);
  assert.deepEqual(ctx.inputSchema.required, ["draftId"]);
  assert.ok(ctx.inputSchema.properties.episodeId);
  assert.ok(ctx.inputSchema.properties.shotIds);
  assert.ok(ctx.inputSchema.properties.includeAllAssets);

  const status = byName.get(toolName("videoReview.status"));
  assert.equal(status.annotations.readOnlyHint, true);
  assert.equal(status.inputSchema.additionalProperties, false);
  assert.deepEqual(status.inputSchema.required, ["draftId"]);
  assert.equal(status.inputSchema.properties.onlyIssues.type, "boolean");

  const run = byName.get(toolName("videoReview.run"));
  assert.equal(run.annotations.readOnlyHint, false);
  assert.equal(run.inputSchema.additionalProperties, false);
  assert.deepEqual(run.inputSchema.required, ["draftId", "requestId", "mode"]);
  assert.deepEqual(run.inputSchema.properties.mode.enum, [
    "local",
    "start",
    "all",
    "retry",
    "recheck",
    "again",
  ]);

  const ack = byName.get(toolName("videoReview.acknowledge"));
  assert.equal(ack.annotations.readOnlyHint, false);
  assert.deepEqual(ack.inputSchema.required, ["draftId", "shotId", "variantId"]);

  const dismiss = inputSchema("videoReview.dismiss");
  assert.equal(dismiss.additionalProperties, false);
  assert.deepEqual(dismiss.required, ["draftId"]);
  assert.equal(dismiss.properties.issues.items.additionalProperties, false);
});

test("CLI routes draft context and review status flags cleanly", async () => {
  const client = fakeClient();
  const ctxRes = await cliMain(
    ["draft", "context", "draft-1", "--episode", "ep-2", "--shots", "sh-1, sh-2"],
    { clientFactory: () => client },
  );
  assert.equal(ctxRes.ok, true);
  assert.deepEqual(client.calls[0], {
    method: "draft.context",
    params: { draftId: "draft-1", episodeId: "ep-2", shotIds: ["sh-1", "sh-2"] },
    options: { write: false },
  });

  const statusRes = await cliMain(
    ["review", "status", "draft-1", "--episode", "ep-2", "--shots", "sh-1,sh-3", "--only-issues"],
    { clientFactory: () => client },
  );
  assert.equal(statusRes.ok, true);
  assert.deepEqual(client.calls[1], {
    method: "videoReview.status",
    params: {
      draftId: "draft-1",
      episodeId: "ep-2",
      shotIds: ["sh-1", "sh-3"],
      onlyIssues: true,
    },
    options: { write: false },
  });

  const badShots = await cliMain(["draft", "context", "draft-1", "--shots", " , "], {
    clientFactory: () => client,
  });
  assert.equal(badShots.ok, false);
  assert.equal(badShots.error.code, "INVALID_ARGUMENT");

  const compactCtx = await cliMain(
    ["draft", "context", "draft-1", "--episode", "ep-2", "--no-episode-text", "--only-focused-assets"],
    { clientFactory: () => client },
  );
  assert.equal(compactCtx.ok, true);
  assert.deepEqual(client.calls[2], {
    method: "draft.context",
    params: {
      draftId: "draft-1",
      episodeId: "ep-2",
      includeEpisodeText: false,
      includeAllAssets: false,
    },
    options: { write: false },
  });

  const styleRes = await cliMain(["style", "list", "--library", "comic"], {
    clientFactory: () => client,
  });
  assert.equal(styleRes.ok, true);
  assert.deepEqual(client.calls[3], {
    method: "style.list",
    params: { library: "comic" },
    options: { write: false },
  });
});

test("CLI routes review run, acknowledge, and dismiss via JSON payloads and enforces run requestId", async () => {
  const client = fakeClient();

  const missingReqId = new PassThrough();
  missingReqId.end(JSON.stringify({ draftId: "draft-1", mode: "local" }));
  const rejected = await cliMain(["review", "run", "--file", "-"], {
    stdin: missingReqId,
    clientFactory: () => client,
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.code, "INVALID_ARGUMENT");
  assert.equal(client.calls.length, 0);

  const runIn = new PassThrough();
  runIn.end(
    JSON.stringify({
      draftId: "draft-1",
      requestId: "req-rev-1",
      mode: "local",
      shotIds: ["sh-1"],
    }),
  );
  const runRes = await cliMain(["review", "run", "--file", "-"], {
    stdin: runIn,
    clientFactory: () => client,
  });
  assert.equal(runRes.ok, true);
  assert.deepEqual(client.calls[0], {
    method: "videoReview.run",
    params: {
      draftId: "draft-1",
      requestId: "req-rev-1",
      mode: "local",
      shotIds: ["sh-1"],
    },
    options: { write: true },
  });

  const ackIn = new PassThrough();
  ackIn.end(JSON.stringify({ draftId: "draft-1", shotId: "sh-1", variantId: "v-1" }));
  const ackRes = await cliMain(["review", "acknowledge", "--file", "-"], {
    stdin: ackIn,
    clientFactory: () => client,
  });
  assert.equal(ackRes.ok, true);
  assert.equal(client.calls[1].method, "videoReview.acknowledge");
  assert.deepEqual(client.calls[1].options, { write: true });

  const dismissIn = new PassThrough();
  dismissIn.end(
    JSON.stringify({
      draftId: "draft-1",
      issues: [{ shotId: "sh-1", variantId: "v-1", issueId: "sh-1:v-1:clone:0" }],
      dismissed: true,
    }),
  );
  const dismissRes = await cliMain(["review", "dismiss", "--file", "-"], {
    stdin: dismissIn,
    clientFactory: () => client,
  });
  assert.equal(dismissRes.ok, true);
  assert.equal(client.calls[2].method, "videoReview.dismiss");
  assert.deepEqual(client.calls[2].options, { write: true });
});
