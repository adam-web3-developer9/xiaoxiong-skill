# 外部创作的最小交付约定

外部 Skill 决定剧本、分镜、节奏和提示词正文。小熊AI负责保存数据、匹配资产素材、上传及提交任务。无需套用应用内置创作模板，也无需先读取完整流程模板库。

## 剧本：推荐格式，不是强制排版

剧集保存为 `Episode` 的 `id`、`title`、`text`。推荐正文使用一行一个标签，方便应用区分画面与发声；外部 Skill 已有排版可以保留，不因没有这些标签拒绝导入或自动改写：

```text
【场景头】1-1 老书店 夜 内
【画面】窗外下雨，柜台上亮着旧台灯。
【动作】林夏把旧信放在柜台上。
【对话】林夏：这封信，是你寄给我的吗？
【动作】陈伯擦眼镜的手停住。
【对话】陈伯：我等你来问，已经等了十年。
```

需要时可用 `【内心OS】角色：正文`、`【旁白】正文`、`【画外音】角色：正文`、`【音效】正文`。这是便于识别的建议，不要求每种标签都出现，也不改变外部 Skill 的内容。

## 分镜：剧本内容和秒数必填

每条分镜提供 `scriptContent`（本条的剧本内容）和 `duration`（正数，单位秒）。调用方还要分配稳定 `id`、关联目标 `episodeId`；这些是保存定位信息。最小示例：

```json
{
  "id": "external-shot-1",
  "episodeId": "episode-1",
  "scriptContent": "林夏把旧信放在柜台上，问：这封信，是你寄给我的吗？",
  "duration": 8
}
```

`cutPlan`、`directorPlan`、`visualBeatPlan`、`storyboardSplitData`、格数规划等应用内部流程数据均可不提供。没有这些字段，也不要为了导入而编造、补齐或重新生成。外部 Skill 已提供且正式字段支持的数据可以保留。

## 画风与资产提示词配合

先调用 `xiaoxiong draft context DRAFT_ID` 读取 `draft.style`（含生效画风的 `id`、`name`、`library`、`source`、`prompt`、`prefix`、`suffix`、`tags`、`refImages`、`useStyleReferenceForAssetImages`、`missingStyleId`）、`draft.videoStylePrompt` 与 `draft.activeModels`；需要浏览全部官方预置与自定义画风时调用 `xiaoxiong style list [--library all|global|comic]`。

- **资产生图（`assetImage` / `assetImages`）**：提交时宿主会自动拼装当前草稿生效画风的 `prompt` / `prefix` / `suffix` 以及 `projectGuidance`，并自动识别 `asset.prompt` 中的显式排版关键词（如 `八格拼版`、`五宫格`、`四宫格`、`三视图`、`角色设定表`、`场景设定图`）和比例（如 `3:2`、`16:9`、`1:1`）——命中时跳过默认资产后缀并直接采用该比例。因此资产 `prompt` 应顺应草稿已选画风的媒介基底（如 3D / 2D / 真人），不要写相互冲突的风格词，也不必重复粘贴整段画风库长文。
- **资产扩展字段**：角色变体填写 `canonicalName`、`variantName`、`parentAssetId`；场景空间站位填写 `spatialLayout`；音色卡使用 `type: "voice"` 并填写 `description` / `voiceSetting` / `voiceDesignPrompt`。通过 `pack-creative` 打包时，资产项带 `baseVersion` 会自动生成 `patchAsset`。

## 提示词：正文自定，兼容 5 种主流资产引用写法

故事板提示词写入 `storyboardBoards[].imagePrompt`，以 `boardId` 标识板号；视频提示词写入本条分镜的 `videoPrompt`；负面词写入 `negativePrompt`（保持极简，不写剧情道具词根）；分镜所需资产清单写入 `requiredAssets`（`{ characters, scenes, items, symbols, voices, videos }`）。正文的语言、章节、镜头写法和故事板排版完全由外部 Skill 决定。

**支持 5 种主流资产引用写法（小熊AI 新版原生解析与 `xiaoxiong draft pack-creative` 均兼容）：**

| 主流写法 | 示例 | 说明 |
| --- | --- | --- |
| 小熊AI 原生花括号 | `{角色:林夏}`、`{场景:老书店}`、`{物品:旧信}`、`{道具:旧信}`、`{视觉符号:家族徽记}`、`{音色:林夏音色}` | 内部标准形式，所有版本兼容 |
| 老李 / 短剧 Skill 前缀 | `@CHR-林夏`、`@SCN-老书店`、`@PRP-旧信`、`@SYM-家族徽记`、`@AUD-林夏音色`、`@角色:林夏` | 紧随纯 `（图N）` / `（参考图N）` 会自动剥离并按实际附件重编号 |
| 老李挂载目录写法 | `@//chr/ - 林夏`、`@//scn/ - 老书店`、`@//prp/ - 旧信` | 直接映射类型与名称 |
| 方括号类型写法 | `[角色:林夏]`、`[道具:旧信]`、`[CHR-林夏]`、`[PRP-旧信]` | 不影响 `[镜头1]` / `[SFX: ...]` 等非资产标记 |
| 极简 `@名称` 提及 | `@林夏`、`@老书店`、`@旧信` | 按草稿真实资产名/别名精确匹配（不误伤邮箱与未登记 `@词`） |

名称对应草稿资产的实际名称或已登记别名；先通过 `draft overview` + `draft query DRAFT_ID --entity asset` 读取资产和候选素材。引用图片的资产需要有实际图片素材，引用音色需要有相应音频或音色设置；只有资产文字描述不会变成已上传文件。**纯裸 `图1` / `参考图4`（不带资产名）无法反推对应资产，写入前可通过 `xiaoxiong draft pack-creative` / `xiaoxiong draft check-prompts` 自动体检并一键归一为 `{类型:正式资产名}`。**

应用按引用匹配素材，按当前渠道整理并上传，然后把这些标记转换成真实参考编号。不要自行猜测 `图片1`、`参考图1`、`<Picture 1>` 或上传地址；编号由实际提交的素材顺序决定。可选 `requiredAssetIds` 也会参与素材选择；正文里的标记用于明确对象与附件的对应关系。

图片任务使用视觉素材；音色标记用于视频，不要把音频当作图片参考。故事板与视频可以在各自提示词中标明需要的资产；实际附件还受分镜所需资产清单、已绑定素材及渠道能力影响。外部无需填写 `assetReferenceBindings`，应用生成实际绑定；既有渠道提交适配照常执行，超出渠道字数时仍按应用现有精简流程处理。

最小提示词示例（假设草稿已有对应图片素材）：

```json
{
  "id": "external-shot-1",
  "episodeId": "episode-1",
  "scriptContent": "林夏把旧信放在柜台上，抬眼询问信的来历。",
  "duration": 8,
  "storyboardBoards": [
    {
      "boardId": 1,
      "imagePrompt": "雨夜，{场景:老书店}内，{角色:林夏}站在木柜台前，把旧信放在台灯旁。采用本次创作指定的构图。"
    }
  ],
  "videoPrompt": "8秒。{角色:林夏}在{场景:老书店}柜台前放下旧信，抬眼问：这封信，是你寄给我的吗？保留自然动作与雨声。"
}
```

示例只说明保存位置和引用写法，不规定镜数、宫格数、节拍结构或统一时长。多板时分别保存每板的 `boardId` 与 `imagePrompt`；视频使用的已选故事板素材由应用绑定，不自行编造 `{故事板:…}` 资产类型。

## 标准字段参考：按需使用

需要保留更完整的数据时，读取随 Skill 附带的字段定义；这些是可选扩展，不会让最小分镜多出必填项：

| 要读取的格式 | Skill 内的参考 |
| --- | --- |
| 剧集、场景、分镜正文与图片/视频提示词字段 | [editor.ts](editor.ts) 的 `Episode`、`ScriptScene`、`EditableShot` |
| 资产、分镜、图板、切分计划和连续性字段 | [model.ts](model.ts) 的 `Asset`、`Shot`、`ShotStoryboardBoardImage`、`ShotCutPlan` |
| 创建、修改与版本号的命令外壳 | [commands.ts](commands.ts) 的 `DataCommand`、`DraftApplyRequest` |

这些文件是字段阅读参考；实际可用操作以已连接应用的能力目录为准。直接读取现有数据用 `draft get` / `draft rows`。不把应用内部字段格式变成外部提示词正文模板。

## 保存、预检与提交

写入前推荐使用本地打包/预检命令（只读、不拦截 `draft apply`）：

```sh
xiaoxiong draft pack-creative DRAFT_ID --file creative.json --output commands.json
xiaoxiong draft check-prompts DRAFT_ID --file commands.json
```

通过正式 `draft apply` 使用 `insertEpisodes` / `insertShots` 创建，或用当前数字 `baseVersion` 执行 `patchEpisode` / `patchShot` / `patchShotBoard` 修改（`creative.json` 中单条分镜带 `baseVersion` 时 `pack-creative` 会自动生成 `patchShot`）。已有提示词不要用 `imagePrompt` / `videoPrompt` 生成动作覆盖。

用户要求实际生成时，从 `task actions` 中选择 `shotImage`（用已存故事板提示词生图）或 `shotVideo`（用已存视频提示词生视频）。例如单条故事板任务：

```json
{
  "requestId": "external-shot-image-001",
  "action": "shotImage",
  "target": {
    "draftId": "draft-1",
    "episodeId": "episode-1",
    "ids": ["external-shot-1"]
  },
  "options": {}
}
```

生成视频时使用另一个固定 `requestId`、`action: "shotVideo"` 和相同目标分镜。素材选择、上传和渠道请求均归应用；任务授权、回执与等待规则见 [operations.md](operations.md)。
