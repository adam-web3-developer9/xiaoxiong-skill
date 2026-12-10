import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  normalizeCreativePromptReferences,
  packCreativeToCommands,
  checkPromptCommands,
} from "../src/creative.mjs";
import { main as cliMain } from "../bin/xiaoxiong.mjs";

const ASSETS = [
  { id: "c1", type: "character", name: "陆沉", imageUrl: "aistudio-media://local/luchen.png" },
  {
    id: "s1",
    type: "scene",
    name: "下区退潮浅滩",
    selectedImageId: "var-beach-1",
    imageVariants: [
      {
        id: "var-beach-1",
        url: "aistudio-media://local/beach.png",
        mediaRef: { localUrl: "aistudio-media://local/beach.png" },
      },
    ],
  },
  { id: "i1", type: "item", name: "简陋铁叉", imageUrl: "aistudio-media://local/fork.png" },
  { id: "y1", type: "symbol", name: "变异铁壳蟹", imageVariants: [{ id: "v-crab", localUrl: "aistudio-media://local/crab.png" }] },
  { id: "v1", type: "voice", name: "陆沉音色", audios: [{ id: "a1", url: "aistudio-media://local/voice.wav" }] },
];

test("normalizeCreativePromptReferences converts all 5 mainstream syntaxes and absorbs fake figure tags", () => {
  const raw = [
    "【场景资产】",
    "@SCN-下区退潮浅滩（图2）；@PRP-简陋铁叉（参考图4）；@PRP-简陋铁叉（{物品:简陋铁叉}，状态：平直→磕卷）",
    "【核心人物】",
    "@//chr/ - 陆沉（图1，声线锁：[音色:陆沉音色]）；[视觉符号:变异铁壳蟹]",
    "【时间轴分镜】",
    "0-2秒 [镜头1] 中景 · 45°斜侧平视 · 低位短推。@陆沉踩稳湿礁，举起@PRP-简陋铁叉猛扎，保留 foo@bar.com 和 @未登记词。",
    "- 2-3秒 [镜头2] 极近景 · 撞击。",
  ].join("\n");

  const res = normalizeCreativePromptReferences(raw, ASSETS);
  assert.ok(res.text.includes("{场景:下区退潮浅滩}；{物品:简陋铁叉}；@PRP-简陋铁叉（{物品:简陋铁叉}，状态：平直→磕卷）"));
  assert.ok(res.text.includes("{角色:陆沉}（图1，声线锁：{音色:陆沉音色}）；{视觉符号:变异铁壳蟹}"));
  assert.ok(res.text.includes("{角色:陆沉}踩稳湿礁，举起{物品:简陋铁叉}猛扎"));
  assert.ok(res.text.includes("foo@bar.com"));
  assert.ok(res.text.includes("@未登记词"));
  assert.equal(res.unresolvedRefs.length, 0);
  assert.equal(res.beats, 1);
  assert.equal(res.leadingDashBeats, 1);
  assert.deepEqual(
    res.matchedAssets.map((a) => `${a.kind}:${a.name}:${a.hasMedia}`),
    [
      "scene:下区退潮浅滩:true",
      "item:简陋铁叉:true",
      "character:陆沉:true",
      "voice:陆沉音色:true",
      "symbol:变异铁壳蟹:true",
    ],
  );
});

test("packCreativeToCommands preserves negativePrompt, requiredAssets, patchShot, and warns on unresolved/no-media", () => {
  const assets = [...ASSETS, { id: "i2", type: "item", name: "倒钩短矛" }];
  const packed = packCreativeToCommands(
    {
      episodes: [{ id: "ep-1", title: "测试集", text: "原文" }],
      shots: [
        {
          id: "s-new",
          episodeId: "ep-1",
          scriptContent: "陆沉扎蟹",
          duration: 12,
          videoPrompt: "0-2秒 [镜头1] 中景。@CHR-陆沉握@PRP-简陋铁叉刺向@变异铁壳蟹，旁有@PRP-不存在道具与@PRP-倒钩短矛。",
          negativePrompt: "字幕，水印，Logo，分屏，背景音乐，旁白",
        },
        {
          id: "s-existing",
          baseVersion: 3,
          videoPrompt: "0-2秒 [镜头1] 中景。@陆沉立于@下区退潮浅滩。",
          negativePrompt: "字幕，水印",
        },
      ],
    },
    { commandId: "cmd-1", draftId: "draft-1" },
    assets,
  );

  assert.deepEqual(
    packed.request.commands.map((c) => c.op),
    ["insertEpisodes", "patchShot", "insertShots"],
  );
  const inserted = packed.request.commands[2].shots[0];
  assert.equal(inserted.negativePrompt, "字幕，水印，Logo，分屏，背景音乐，旁白");
  assert.deepEqual(inserted.requiredAssets.characters, ["陆沉"]);
  assert.deepEqual(inserted.requiredAssets.items, ["简陋铁叉", "倒钩短矛"]);
  assert.deepEqual(inserted.requiredAssets.symbols, ["变异铁壳蟹"]);
  assert.equal(packed.request.commands[1].baseVersion, 3);
  assert.ok(packed.request.commands[1].fields.videoPrompt.includes("{角色:陆沉}立于{场景:下区退潮浅滩}"));
  assert.ok(packed.report.shots[0].warnings.some((w) => w.includes("不存在道具")));
  assert.ok(packed.report.shots[0].warnings.some((w) => w.includes("no image/audio")));
});

test("CLI routes draft pack-creative and draft check-prompts using live draft.query assets", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "xiaoxiong-creative-"));
  const creativeFile = path.join(tmpDir, "creative.json");
  const outFile = path.join(tmpDir, "commands.json");
  await fs.writeFile(
    creativeFile,
    JSON.stringify({
      commandId: "cmd-cli-1",
      shots: [
        {
          id: "sh-1",
          episodeId: "ep-existing",
          scriptContent: "测试动作",
          duration: 12,
          videoPrompt: "0-2秒 [镜头1] 中景。@CHR-陆沉（图1）在@SCN-下区退潮浅滩（图2）举起@PRP-简陋铁叉。",
          negativePrompt: "字幕，水印，Logo",
        },
      ],
    }),
    "utf8",
  );

  const mockClient = {
    calls: [],
    async authorize() {},
    async call(method, params) {
      this.calls.push({ method, params });
      if (method === "draft.query" && params.entity === "asset") {
        return { items: ASSETS, total: ASSETS.length, hasMore: false };
      }
      throw new Error(`Unexpected call: ${method}`);
    },
    close() {},
  };

  const packRes = await cliMain(
    ["draft", "pack-creative", "draft-1", "--file", creativeFile, "--output", outFile],
    { clientFactory: () => mockClient },
  );
  assert.equal(packRes.ok, true);
  assert.equal(packRes.result.commandId, "cmd-cli-1");
  assert.equal(packRes.result.report.totalWarnings, 0);
  const saved = JSON.parse(await fs.readFile(outFile, "utf8"));
  assert.ok(
    saved.commands[0].shots[0].videoPrompt.includes("{角色:陆沉}在{场景:下区退潮浅滩}举起{物品:简陋铁叉}"),
  );

  const checkRes = await cliMain(
    ["draft", "check-prompts", "draft-1", "--file", outFile],
    { clientFactory: () => mockClient },
  );
  assert.equal(checkRes.ok, true);
  assert.equal(checkRes.result.checkedShots, 1);
  assert.equal(checkRes.result.totalWarnings, 0);
  assert.equal(checkRes.result.shots[0].videoBeats, 1);

  await fs.rm(tmpDir, { recursive: true, force: true });
});

test("packCreativeToCommands preserves extended asset fields and emits patchAsset for baseVersion", () => {
  const { request } = packCreativeToCommands(
    {
      assets: [
        {
          id: "a-scene-new",
          type: "scene",
          name: "旧船坞",
          scope: "episode",
          firstSeenEpisodeId: "ep-1",
          spatialLayout: { scale: "开阔码头", fixedAnchors: ["锈蚀龙门吊"] },
          prompt: "场景设定图，16:9，锈蚀龙门吊与退潮泥滩",
        },
        {
          id: "a-char-var",
          type: "character",
          name: "陆沉（雨衣版）",
          canonicalName: "陆沉",
          variantName: "雨衣版",
          parentAssetId: "a1",
          scope: "common",
          prompt: "角色设定表，3:2，八格拼版，身穿破旧暗灰油布雨衣",
        },
        {
          id: "a1",
          baseVersion: 3,
          prompt: "更新后的陆沉生图提示词",
          description: "补充脸部伤痕细节",
        },
      ],
    },
    { commandId: "cmd-assets-1", draftId: "draft-1" },
    ASSETS,
  );
  const patchCmd = request.commands.find((c) => c.op === "patchAsset");
  assert.deepEqual(patchCmd, {
    op: "patchAsset",
    assetId: "a1",
    fields: { prompt: "更新后的陆沉生图提示词", description: "补充脸部伤痕细节" },
    baseVersion: 3,
  });
  const insertCmd = request.commands.find((c) => c.op === "insertAssets");
  assert.equal(insertCmd.assets.length, 2);
  assert.deepEqual(insertCmd.assets[0].spatialLayout, {
    scale: "开阔码头",
    fixedAnchors: ["锈蚀龙门吊"],
  });
  assert.equal(insertCmd.assets[0].firstSeenEpisodeId, "ep-1");
  assert.equal(insertCmd.assets[1].parentAssetId, "a1");
  assert.equal(insertCmd.assets[1].variantName, "雨衣版");
});
