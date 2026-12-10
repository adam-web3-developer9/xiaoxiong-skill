/**
 * Pure multi-syntax creative asset adapter & prompt preflight checker for 小熊AI.
 * Mirrors aistudio's unified asset reference syntax:
 *   1. {角色:名称} / {场景:名称} / {物品:名称} / {道具:名称} / {视觉符号:名称} / {音色:名称}
 *   2. @//chr/ - 名称 / @//scn/ - 名称 / @//prp/ - 名称 / @//sym/ - 名称 / @//aud/ - 名称
 *   3. @CHR-名称 / @SCN-名称 / @PRP-名称 / @SYM-名称 / @AUD-名称 / @角色:名称
 *   4. [角色:名称] / [CHR-名称]
 *   5. Bare @名称 (exact/alias match against draft assets; emails and unknown @words stay untouched)
 *
 * Read-only / pure local logic: never writes to the app or blocks `draft apply`.
 */

const NAME_STOP_RE = /^[^\s@，。；：、,.!?！？\]\[【】()（）"'“”<>《》{}｛｝]+/;
const TRAILING_FIGURE_TAG_RE = /^[（(]\s*(?:参考)?图\s*\d+\s*[）)]/;
const FOLLOWED_BY_BRACED_RE = /^[（(]\s*[\{｛]/;
const ASCII_WORD_BEFORE_AT_RE = /[A-Za-z0-9._+-]/;
const BARE_FIGURE_TAG_RE = /(?:^|[\s（(，,、；;])(?:@?图片|参考图|图)\s*\d+(?=[\s）)，,、；;。]|$)/g;

const TIME_RANGE_PREFIX = String.raw`(?:\[\s*)?\d+(?:\.\d+)?\s*(?:秒|s)?\s*(?:—|–|-|~|～|至|到)\s*\d+(?:\.\d+)?\s*(?:秒|s)\s*(?:\])?\s*[）)]?\s*[：:、，,\s]`;
const BEAT_LINE_RE = new RegExp(
  `^\\s*(?:(?:镜头|分镜|微镜|拍)\\s*\\d+\\s*(?:[（(]?\\s*${TIME_RANGE_PREFIX}|[：:（(])|${TIME_RANGE_PREFIX})`,
  "i",
);
const LEADING_DASH_BEAT_RE = new RegExp(
  `^\\s*[-*•]\\s*(?:(?:镜头|分镜|微镜|拍)\\s*\\d+|${TIME_RANGE_PREFIX})`,
  "i",
);

const TOKEN_START_RE = new RegExp(
  [
    String.raw`([\{｛]\s*(角色|人物|场景|物品|道具|图腾|符号|视觉符号|徽记|印记|音频|音色|配音|视频)\s*[:：]\s*([^}｝]+?)\s*[\}｝])`,
    String.raw`(@\/\/(chr|char|scn|scene|prp|prop|itm|item|sym|symbol|aud|audio|voice)\/\s*[-—–]?\s*)`,
    String.raw`(\[\s*(角色|人物|场景|物品|道具|图腾|符号|视觉符号|徽记|印记|音频|音色|配音|视频)\s*[:：]\s*([^\]]+?)\s*\])`,
    String.raw`(\[\s*(CHR|CHAR|SCN|SCENE|PRP|PROP|ITM|ITEM|SYM|SYMBOL|AUD|AUDIO|VOICE)\s*[-_ :：]\s*([^\]]+?)\s*\])`,
    String.raw`(@(CHR|CHAR|SCN|SCENE|PRP|PROP|ITM|ITEM|SYM|SYMBOL|AUD|AUDIO|VOICE)\s*[-_:：]\s*)`,
    String.raw`(@(角色|人物|场景|物品|道具|图腾|符号|视觉符号|徽记|印记|音频|音色|配音|视频)\s*[:：]\s*)`,
    String.raw`(@)`,
  ].join("|"),
  "gi",
);

export function normalizeRefKind(label) {
  const key = String(label || "").trim().toLowerCase();
  if (key === "角色" || key === "人物" || key === "chr" || key === "char") return "character";
  if (key === "场景" || key === "scn" || key === "scene") return "scene";
  if (key === "物品" || key === "道具" || key === "prp" || key === "prop" || key === "itm" || key === "item") return "item";
  if (key === "图腾" || key === "符号" || key === "视觉符号" || key === "徽记" || key === "印记" || key === "sym" || key === "symbol") return "symbol";
  if (key === "音频" || key === "音色" || key === "配音" || key === "aud" || key === "audio" || key === "voice") return "voice";
  if (key === "视频") return "video";
  return null;
}

export function canonicalKindLabel(kind) {
  switch (kind) {
    case "character": return "角色";
    case "scene": return "场景";
    case "item": return "物品";
    case "symbol": return "视觉符号";
    case "voice": return "音色";
    case "video": return "视频";
    default: return "物品";
  }
}

export function requiredAssetsFieldForKind(kind) {
  switch (kind) {
    case "character": return "characters";
    case "scene": return "scenes";
    case "item": return "items";
    case "symbol": return "symbols";
    case "voice": return "voices";
    case "video": return "videos";
    default: return null;
  }
}

function normalizeName(value) {
  return String(value || "")
    .replace(/[\s·・()（）「」『』“”"'‘’]/g, "")
    .toLowerCase();
}

function assetTypeOf(asset) {
  const t = String(asset?.type || "").trim().toLowerCase();
  if (t === "character" || t === "scene" || t === "item" || t === "symbol" || t === "voice") return t;
  return "item";
}

function assetNames(asset) {
  const raw = [
    asset?.name,
    asset?.canonicalName,
    asset?.continuityKey,
    asset?.variantName,
    ...(Array.isArray(asset?.aliases) ? asset.aliases : []),
  ];
  return Array.from(new Set(raw.map((v) => String(v || "").trim()).filter(Boolean)));
}

function hasMediaVariantUrl(list) {
  return (
    Array.isArray(list) &&
    list.some((item) =>
      Boolean(
        item?.url ||
          item?.localUrl ||
          item?.originalUrl ||
          item?.imageUrl ||
          item?.mediaRef?.url ||
          item?.mediaRef?.localUrl,
      ),
    )
  );
}

function assetHasMedia(asset) {
  const kind = assetTypeOf(asset);
  if (kind === "voice") {
    return Boolean(
      asset?.audioUrl ||
        asset?.voiceUrl ||
        asset?.voiceId ||
        asset?.ttsVoice ||
        asset?.voiceResourceId ||
        asset?.voiceDesignSpeakerId ||
        asset?.voiceDesignDemoAudio?.url ||
        asset?.voiceDesignDemoAudio?.localUrl ||
        hasMediaVariantUrl(asset?.audios) ||
        hasMediaVariantUrl(asset?.audioVariants) ||
        hasMediaVariantUrl(asset?.referenceAudioMediaRefs) ||
        (Array.isArray(asset?.referenceAudios) && asset.referenceAudios.some(Boolean)) ||
        asset?.voiceSetting ||
        asset?.voiceDesignPrompt ||
        asset?.description,
    );
  }
  if (
    asset?.imageUrl ||
    asset?.localImageUrl ||
    asset?.imageBase64 ||
    asset?.referenceImage ||
    asset?.mediaRef?.url ||
    asset?.mediaRef?.localUrl
  ) {
    return true;
  }
  if (hasMediaVariantUrl(asset?.imageVariants) || hasMediaVariantUrl(asset?.images)) return true;
  if (hasMediaVariantUrl(asset?.referenceImageMediaRefs)) return true;
  if (Array.isArray(asset?.referenceImages) && asset.referenceImages.some(Boolean)) return true;
  const subStates = [
    ...(Array.isArray(asset?.states) ? asset.states : []),
    ...(Array.isArray(asset?.sceneStates) ? asset.sceneStates : []),
  ];
  if (
    subStates.some(
      (st) =>
        st?.imageBase64 ||
        st?.mediaRef?.url ||
        st?.mediaRef?.localUrl ||
        hasMediaVariantUrl(st?.imageVariants),
    )
  ) {
    return true;
  }
  return false;
}

export function matchAsset(assets, kind, rawName) {
  const needle = normalizeName(rawName);
  if (!needle) return null;
  let best = null;
  let bestScore = Infinity;
  for (const asset of assets || []) {
    const type = assetTypeOf(asset);
    if (kind && type !== kind) continue;
    const primary = [asset?.name, asset?.canonicalName, asset?.variantName]
      .map(normalizeName)
      .filter(Boolean);
    const aliases = (Array.isArray(asset?.aliases) ? asset.aliases : [])
      .map(normalizeName)
      .filter(Boolean);
    const score = primary.includes(needle)
      ? 0
      : aliases.includes(needle)
        ? 1
        : primary.some((c) => c && (needle.startsWith(c) || c.startsWith(needle)))
          ? 10
          : Infinity;
    if (score < bestScore) {
      bestScore = score;
      best = asset;
    }
  }
  return best;
}

function buildSortedKnownNames(assets) {
  const set = new Set();
  for (const asset of assets || []) {
    for (const n of assetNames(asset)) set.add(n);
  }
  return Array.from(set).sort((a, b) => b.length - a.length);
}

function matchLongestKnownName(slice, sortedNames) {
  if (!slice || !sortedNames.length) return null;
  const lower = slice.toLowerCase();
  for (const cand of sortedNames) {
    if (cand && lower.startsWith(cand.toLowerCase())) {
      return slice.slice(0, cand.length);
    }
  }
  return null;
}

export function scanPromptReferences(text, assets = []) {
  const source = String(text || "");
  if (!source) return [];
  const sortedNames = buildSortedKnownNames(assets);
  const tokens = [];
  const re = new RegExp(TOKEN_START_RE.source, TOKEN_START_RE.flags);
  let cursor = 0;

  while (cursor < source.length) {
    re.lastIndex = cursor;
    const match = re.exec(source);
    if (!match) break;
    const start = match.index;
    const prev = start > 0 ? source[start - 1] : "";

    if (match[1]) {
      const kind = normalizeRefKind(match[2]);
      const name = String(match[3] || "").trim();
      const end = start + match[1].length;
      if (kind && name) {
        tokens.push({
          kind, raw: match[1], name, start, end,
          isExternal: false, followedByBraced: false, endWithFigureTag: end,
        });
      }
      cursor = end;
      continue;
    }

    if (match[6] || match[9]) {
      const full = match[6] || match[9];
      const label = match[6] ? match[7] : match[10];
      const name = String(match[6] ? match[8] : match[11]).trim();
      const kind = normalizeRefKind(label);
      const end = start + full.length;
      if (kind && name) {
        const after = source.slice(end);
        const fig = after.match(TRAILING_FIGURE_TAG_RE);
        tokens.push({
          kind, raw: full, name, start, end,
          isExternal: true,
          followedByBraced: FOLLOWED_BY_BRACED_RE.test(after),
          endWithFigureTag: fig ? end + fig[0].length : end,
        });
      }
      cursor = end;
      continue;
    }

    if (prev && ASCII_WORD_BEFORE_AT_RE.test(prev)) {
      cursor = start + 1;
      continue;
    }

    let kind = null;
    let prefixLen = 0;
    if (match[4]) { kind = normalizeRefKind(match[5]); prefixLen = match[4].length; }
    else if (match[12]) { kind = normalizeRefKind(match[13]); prefixLen = match[12].length; }
    else if (match[14]) { kind = normalizeRefKind(match[15]); prefixLen = match[14].length; }
    else if (match[16]) { kind = null; prefixLen = 1; }
    else { cursor = start + 1; continue; }

    const nameStart = start + prefixLen;
    const rest = source.slice(nameStart);
    const run = (rest.match(NAME_STOP_RE) || [""])[0];
    const known = matchLongestKnownName(rest, sortedNames);
    const name =
      known && (!run || known.length >= run.length || (known.length >= 2 && run.startsWith(known)))
        ? known
        : run;
    if (!name) { cursor = nameStart; continue; }

    const end = nameStart + name.length;
    const after = source.slice(end);
    const fig = after.match(TRAILING_FIGURE_TAG_RE);
    tokens.push({
      kind, raw: source.slice(start, end), name: name.trim(), start, end,
      isExternal: true,
      followedByBraced: FOLLOWED_BY_BRACED_RE.test(after),
      endWithFigureTag: fig ? end + fig[0].length : end,
    });
    cursor = end;
  }
  return tokens;
}

export function countPromptBeats(text) {
  let beats = 0;
  let leadingDashBeats = 0;
  for (const rawLine of String(text || "").split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (BEAT_LINE_RE.test(line)) beats += 1;
    else if (LEADING_DASH_BEAT_RE.test(line)) leadingDashBeats += 1;
  }
  return { beats, leadingDashBeats };
}

/**
 * Normalizes supported mainstream asset syntaxes (`@CHR-`, `@//chr/ -`, `[角色:]`, `@名称`)
 * into canonical `{类型:正式资产名}` while preserving native `{类型:名称}` and unknown text.
 */
export function normalizeCreativePromptReferences(text, assets = []) {
  const source = String(text || "");
  const tokens = scanPromptReferences(source, assets);
  const matchedAssets = [];
  const seenMatched = new Set();
  const unresolvedRefs = [];
  const seenUnresolved = new Set();
  let normalizedCount = 0;

  let out = "";
  let cursor = 0;
  for (const tok of tokens) {
    if (tok.start < cursor) continue;
    if (tok.isExternal && tok.followedByBraced) continue;

    if (tok.kind === "video") continue;
    const hit = tok.kind
      ? matchAsset(assets, tok.kind, tok.name)
      : matchAsset(assets, null, tok.name);

    if (hit) {
      const kind = assetTypeOf(hit);
      const formalName = String(hit.name || hit.canonicalName || tok.name).trim();
      const key = `${kind}:${normalizeName(formalName)}`;
      if (!seenMatched.has(key)) {
        seenMatched.add(key);
        matchedAssets.push({
          id: hit.id,
          kind,
          name: formalName,
          hasMedia: assetHasMedia(hit),
        });
      }
      const canonical = `{${canonicalKindLabel(kind)}:${formalName}}`;
      if (tok.isExternal || tok.raw !== canonical) {
        out += source.slice(cursor, tok.start) + canonical;
        cursor = tok.isExternal ? tok.endWithFigureTag : tok.end;
        if (tok.isExternal) normalizedCount += 1;
      }
    } else if (tok.kind !== null) {
      const ukey = `${tok.kind}:${normalizeName(tok.name)}`;
      if (!seenUnresolved.has(ukey)) {
        seenUnresolved.add(ukey);
        unresolvedRefs.push({ kind: tok.kind, name: tok.name, raw: tok.raw });
      }
    }
  }
  out += source.slice(cursor);

  const leftoverFigureTags = [];
  for (const m of out.matchAll(BARE_FIGURE_TAG_RE)) {
    const tag = m[0].trim().replace(/^[（(，,、；;]+/, "");
    if (tag && !leftoverFigureTags.includes(tag)) leftoverFigureTags.push(tag);
  }
  const { beats, leadingDashBeats } = countPromptBeats(out);

  return {
    text: out,
    normalizedCount,
    matchedAssets,
    unresolvedRefs,
    leftoverFigureTags,
    beats,
    leadingDashBeats,
  };
}

function emptyRequiredAssets() {
  return { characters: [], scenes: [], items: [], symbols: [], voices: [], videos: [] };
}

function mergeRequiredAssets(explicit, matchedAssets) {
  const hasExplicit = explicit && typeof explicit === "object" && Object.values(explicit).some((v) => Array.isArray(v) && v.length > 0);
  if (hasExplicit) {
    return {
      characters: Array.isArray(explicit.characters) ? [...explicit.characters] : [],
      scenes: Array.isArray(explicit.scenes) ? [...explicit.scenes] : [],
      items: Array.isArray(explicit.items) ? [...explicit.items] : [],
      symbols: Array.isArray(explicit.symbols) ? [...explicit.symbols] : [],
      voices: Array.isArray(explicit.voices) ? [...explicit.voices] : [],
      videos: Array.isArray(explicit.videos) ? [...explicit.videos] : [],
    };
  }
  const out = emptyRequiredAssets();
  for (const a of matchedAssets || []) {
    const field = requiredAssetsFieldForKind(a.kind);
    if (field && !out[field].includes(a.name)) out[field].push(a.name);
  }
  return out;
}

const SHOT_ALLOWED_KEYS = new Set([
  "id",
  "episodeId",
  "scriptContent",
  "originalText",
  "description",
  "visualDescription",
  "narration",
  "duration",
  "videoPrompt",
  "negativePrompt",
  "requiredAssets",
  "requiredAssetIds",
  "storyboardBoards",
  "cutPlan",
  "baseVersion",
]);

/**
 * Converts external creative JSON into a reviewable `DraftApplyRequest` + diagnostic report.
 * Supports creating new episodes/assets/shots, appending shots to existing episodes, and
 * patching existing shots when `baseVersion` is supplied.
 */
export function packCreativeToCommands(input, { commandId, draftId, windowId = "agent:creative", normalizeSyntax = true } = {}, draftAssets = []) {
  if (!commandId || !String(commandId).trim()) throw new Error("commandId must be a nonempty string");
  if (!draftId || !String(draftId).trim()) throw new Error("draftId must be a nonempty string");
  if (!input || typeof input !== "object") throw new Error("Expected a creative JSON object");

  const episodesInput = Array.isArray(input.episodes) ? input.episodes : [];
  const assetsInput = Array.isArray(input.assets) ? input.assets : [];
  const shotsInput = Array.isArray(input.shots) ? input.shots : [];
  const combinedAssets = [...(draftAssets || []), ...assetsInput];

  const commands = [];
  if (episodesInput.length) {
    const episodes = episodesInput.map((e) => {
      if (!e?.id || !e?.title) throw new Error("Each episode requires id and title");
      return { id: String(e.id), title: String(e.title), text: String(e.text ?? "") };
    });
    commands.push({
      op: "insertEpisodes",
      episodes,
      afterEpisodeId: input.afterEpisodeId ?? null,
    });
  }

  if (assetsInput.length) {
    const newAssets = [];
    for (const a of assetsInput) {
      if (!a || typeof a !== "object") throw new Error("Each asset must be an object");
      const isPatch = a.baseVersion !== undefined && a.baseVersion !== null;
      if (!a.id || !String(a.id).trim()) throw new Error("Each asset requires id");
      if (!isPatch && (!a.name || !a.type)) throw new Error("Each new asset requires id, name, and type");
      const row = {};
      if (a.name !== undefined) row.name = String(a.name);
      if (a.type !== undefined) row.type = String(a.type);
      for (const strField of [
        "canonicalName",
        "variantName",
        "parentAssetId",
        "description",
        "prompt",
        "scope",
        "firstSeenEpisodeId",
        "episodeId",
        "voiceSetting",
        "voiceDesignPrompt",
        "visualKind",
        "characterForm",
      ]) {
        if (a[strField] !== undefined) row[strField] = String(a[strField]);
      }
      if (Array.isArray(a.aliases)) row.aliases = a.aliases.map(String);
      if (a.spatialLayout !== undefined && a.spatialLayout !== null && typeof a.spatialLayout === "object") {
        row.spatialLayout = a.spatialLayout;
      }
      if (isPatch) {
        commands.push({
          op: "patchAsset",
          assetId: String(a.id),
          fields: row,
          baseVersion: a.baseVersion,
        });
      } else {
        newAssets.push({ id: String(a.id), ...row });
      }
    }
    if (newAssets.length) {
      commands.push({ op: "insertAssets", assets: newAssets });
    }
  }

  const insertsByEpisode = new Map();
  const shotReports = [];

  for (const s of shotsInput) {
    if (!s || typeof s !== "object") throw new Error("Each shot must be an object");
    const unknown = Object.keys(s).filter((k) => !SHOT_ALLOWED_KEYS.has(k));
    if (unknown.length) throw new Error(`Unmapped shot fields: ${unknown.join(", ")}`);
    if (!s.id || !String(s.id).trim()) throw new Error("Shot id is required");

    const isPatch = s.baseVersion !== undefined && s.baseVersion !== null;
    if (!isPatch) {
      if (!s.episodeId) throw new Error(`Shot ${s.id}: episodeId is required`);
      if (!s.scriptContent || !String(s.scriptContent).trim()) throw new Error(`Shot ${s.id}: scriptContent is required`);
      if (typeof s.duration !== "number" || !Number.isFinite(s.duration) || s.duration <= 0) {
        throw new Error(`Shot ${s.id}: duration must be a positive number`);
      }
    }

    const row = { ...s };
    delete row.baseVersion;
    const allMatched = [];
    const unresolved = [];
    const leftoverFigureTags = [];
    let normalizedReferences = 0;
    let videoBeats = 0;
    let leadingDashBeats = 0;

    if (typeof row.videoPrompt === "string" && row.videoPrompt.trim()) {
      const res = normalizeCreativePromptReferences(row.videoPrompt, combinedAssets);
      if (normalizeSyntax) row.videoPrompt = res.text;
      normalizedReferences += res.normalizedCount;
      allMatched.push(...res.matchedAssets);
      unresolved.push(...res.unresolvedRefs);
      leftoverFigureTags.push(...res.leftoverFigureTags);
      videoBeats = res.beats;
      leadingDashBeats = res.leadingDashBeats;
    }

    if (Array.isArray(row.storyboardBoards)) {
      row.storyboardBoards = row.storyboardBoards.map((board) => {
        if (!board || typeof board.imagePrompt !== "string") return board;
        const res = normalizeCreativePromptReferences(board.imagePrompt, combinedAssets);
        normalizedReferences += res.normalizedCount;
        allMatched.push(...res.matchedAssets);
        unresolved.push(...res.unresolvedRefs);
        leftoverFigureTags.push(...res.leftoverFigureTags);
        return normalizeSyntax ? { ...board, imagePrompt: res.text } : board;
      });
    }

    const dedupMatched = Array.from(
      new Map(allMatched.map((a) => [`${a.kind}:${normalizeName(a.name)}`, a])).values(),
    );
    if (!isPatch || row.requiredAssets !== undefined) {
      row.requiredAssets = mergeRequiredAssets(row.requiredAssets, dedupMatched);
    }

    const warnings = [];
    for (const a of dedupMatched) {
      if (!a.hasMedia) warnings.push(`Asset '${a.name}' (${a.kind}) has no image/audio attached in draft`);
    }
    for (const u of unresolved) {
      warnings.push(`Unresolved asset reference ${u.raw} (${u.kind}:${u.name})`);
    }
    if (leftoverFigureTags.length) {
      warnings.push(`Leftover bare figure references: ${leftoverFigureTags.join(", ")}`);
    }
    if (leadingDashBeats > 0) {
      warnings.push(`Found ${leadingDashBeats} beat lines starting with '-' which breaks auto beat counting; start directly with '0-2秒 [镜头1]'`);
    }

    shotReports.push({
      shotId: String(s.id),
      mode: isPatch ? "patch" : "insert",
      normalizedReferences,
      videoBeats,
      matchedAssets: dedupMatched,
      unresolvedRefs: unresolved,
      leftoverFigureTags,
      warnings,
    });

    if (isPatch) {
      const fields = { ...row };
      delete fields.id;
      delete fields.episodeId;
      commands.push({
        op: "patchShot",
        shotId: String(s.id),
        fields,
        baseVersion: s.baseVersion,
      });
    } else {
      const epId = String(row.episodeId);
      if (!insertsByEpisode.has(epId)) insertsByEpisode.set(epId, []);
      insertsByEpisode.get(epId).push(row);
    }
  }

  for (const [episodeId, shots] of insertsByEpisode.entries()) {
    commands.push({
      op: "insertShots",
      episodeId,
      shots,
      afterShotId: input.afterShotId ?? null,
    });
  }

  return {
    request: {
      commandId,
      draftId,
      origin: { kind: "user", windowId },
      commands,
      onMissing: "error",
    },
    report: {
      draftId,
      shotCount: shotReports.length,
      totalWarnings: shotReports.reduce((acc, r) => acc + r.warnings.length, 0),
      shots: shotReports,
    },
  };
}

/**
 * Inspects an existing `DraftApplyRequest` (or standalone `{ shots }` JSON) against live draft assets.
 * Pure advisory report; never blocks `draft apply`.
 */
export function checkPromptCommands(payload, draftAssets = []) {
  const commands = Array.isArray(payload?.commands) ? payload.commands : [];
  const shots = [];
  for (const cmd of commands) {
    if (cmd?.op === "insertShots" && Array.isArray(cmd.shots)) {
      for (const s of cmd.shots) shots.push({ id: s?.id, shot: s, op: "insertShots" });
    } else if (cmd?.op === "patchShot" && cmd.fields) {
      shots.push({ id: cmd.shotId, shot: cmd.fields, op: "patchShot" });
    } else if (cmd?.op === "patchShotBoard" && cmd.fields) {
      shots.push({
        id: `${cmd.shotId}#board-${cmd.boardId}`,
        shot: { storyboardBoards: [{ boardId: cmd.boardId, imagePrompt: cmd.fields.imagePrompt }] },
        op: "patchShotBoard",
      });
    }
  }
  if (!commands.length && Array.isArray(payload?.shots)) {
    for (const s of payload.shots) shots.push({ id: s?.id, shot: s, op: "shots" });
  }

  const reports = shots.map(({ id, shot, op }) => {
    const warnings = [];
    const matched = [];
    const unresolved = [];
    const leftoverFigureTags = [];
    let videoBeats = 0;
    let leadingDashBeats = 0;
    let externalSyntaxCount = 0;

    if (op === "insertShots") {
      if (!shot?.scriptContent || !String(shot.scriptContent).trim()) warnings.push("Missing scriptContent");
      if (typeof shot?.duration !== "number" || !Number.isFinite(shot.duration) || shot.duration <= 0) {
        warnings.push("Missing or non-positive duration");
      }
    }

    if (typeof shot?.videoPrompt === "string" && shot.videoPrompt.trim()) {
      const res = normalizeCreativePromptReferences(shot.videoPrompt, draftAssets);
      matched.push(...res.matchedAssets);
      unresolved.push(...res.unresolvedRefs);
      leftoverFigureTags.push(...res.leftoverFigureTags);
      videoBeats = res.beats;
      leadingDashBeats = res.leadingDashBeats;
      externalSyntaxCount += res.normalizedCount;
    }

    if (Array.isArray(shot?.storyboardBoards)) {
      for (const b of shot.storyboardBoards) {
        if (typeof b?.imagePrompt === "string" && b.imagePrompt.trim()) {
          const res = normalizeCreativePromptReferences(b.imagePrompt, draftAssets);
          matched.push(...res.matchedAssets);
          unresolved.push(...res.unresolvedRefs);
          leftoverFigureTags.push(...res.leftoverFigureTags);
          externalSyntaxCount += res.normalizedCount;
        }
      }
    }

    const dedupMatched = Array.from(
      new Map(matched.map((a) => [`${a.kind}:${normalizeName(a.name)}`, a])).values(),
    );
    for (const a of dedupMatched) {
      if (!a.hasMedia) warnings.push(`Asset '${a.name}' (${a.kind}) has no image/audio attached in draft`);
    }
    for (const u of unresolved) {
      warnings.push(`Unresolved asset reference ${u.raw} (${u.kind}:${u.name})`);
    }
    if (leftoverFigureTags.length) {
      warnings.push(`Leftover bare figure references: ${leftoverFigureTags.join(", ")}`);
    }
    if (leadingDashBeats > 0) {
      warnings.push(`Found ${leadingDashBeats} beat lines starting with '-' which breaks auto beat counting`);
    }

    return {
      shotId: String(id || ""),
      op,
      videoBeats,
      externalSyntaxCount,
      matchedAssets: dedupMatched,
      unresolvedRefs: unresolved,
      leftoverFigureTags,
      warnings,
    };
  });

  return {
    checkedShots: reports.length,
    totalWarnings: reports.reduce((acc, r) => acc + r.warnings.length, 0),
    shots: reports,
  };
}
