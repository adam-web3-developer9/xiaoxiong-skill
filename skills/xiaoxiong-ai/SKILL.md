---
name: xiaoxiong-ai
description: Operate 小熊AI through its official local app interface for projects, scripts, assets, storyboards, generation tasks, batch assistant (小助手), exports, accounts and public channel configuration. Use with the xiaoxiong CLI; pair with creative Agent Skills for content creation.
---

# 小熊AI operator

Requires Node.js 22+, xiaoxiong CLI, and a running 小熊AI app with the v2 agent authorization endpoint.

Use this skill to turn the user's requested creative work into operations in their running 小熊AI application. Creative Skills produce content; this operator applies it through the official app. Never bypass the app by opening its database, scraping internal credentials or directly contacting model providers.

## Use the installed CLI

Run `xiaoxiong --version` to verify the installed version and actual entry path. This check is local and does not require the app to be running. Installing this Skill alone does not install the CLI. If the command is missing, read [installation.md](references/installation.md) and install from the known official distribution package or confirmed official repository. Do not search Downloads, reuse an old source checkout, or invent a registry package to get a runnable command. Once installed, use `xiaoxiong` for CLI and MCP operations rather than `node` against a source copy.

## Connect once through the app

1. Run `xiaoxiong auth status`. Approved connections are reused across CLI and application restarts, Codex sessions and MCP under the same OS user and app data directory; `expiresAt: null` means the connection has no time limit. Normal CLI version upgrades preserve authorization. After restarting the app, run status or the intended command to rediscover it and resume the saved connection. Run `xiaoxiong auth login` only when authorization is missing, revoked, expired, invalidated by account login/change, or needs broader scopes. Login reuses an existing connection when its scope already covers the request; broader scopes or draft access update that same authorization after visible approval inside 小熊AI. A denied or expired upgrade preserves the original authorization. If the app cannot upgrade the original connection, update the app rather than repeatedly creating new authorizations. An upgrade from the old process-only authorization requires approval once. Do not ask for a copied application API key or token. Request only the scopes needed; `xiaoxiong auth login --scopes all` explicitly requests the full workflow, including write-only channel credentials. Pass a draft ID to business commands to limit a task; do not log in again with narrow scopes for every task or overwrite a saved full-workflow connection.
2. Run `xiaoxiong capabilities` to discover the current method catalog and scopes. The application is the authority: only invoke advertised methods and fields. If v2 authorization is unavailable, request an app upgrade. Never fall back to reading an old descriptor.token.
3. Use `xiaoxiong account status` for the application's safe account summary. Authentication to the agent interface does not replace account login, subscription, balance or generation permissions.
4. `xiaoxiong auth logout` revokes/clears the agent connection through its supported workflow. Never log authentication material.

## Work

Read [operations.md](references/operations.md) for CLI routing, write safety and task lifecycle. Before creating or importing scripts, shots or prompts from an external creative Skill, read [content-format.md](references/content-format.md). For third-party packages, also read [creative-skills.md](references/creative-skills.md).

For 小助手 / batch production across episodes, read [batch-assistant.md](references/batch-assistant.md). Use `batch prepare` to build the application run payload locally, then the advertised `batch estimate/start/progress/pause/resume/stop/retry-stage` routes. The application owns scheduling; keep existing creator scripts and prompts by selecting only the requested stages.

External creative Skills own the writing, shot design, pacing and prompt wording (e.g., 漫剧老李 V8.2, short-drama-factory, drama-recreation, or any `SKILL.md` suite). Follow [creative-skills.md](references/creative-skills.md) for the standard 5-step handoff:
1. Read compact creative context first via `xiaoxiong draft context DRAFT_ID [--episode EP_ID] [--shots id1,id2] [--no-episode-text] [--only-focused-assets]` (preferred over heavy `draft query --entity asset --view full`, which includes long generation suffixes and media variant blobs). It returns effective project settings (`aspectRatio`, `videoPromptRule`, `storyboardEnabled`, `storyboardTargetDuration`, `storyboardGreedy`, `styleName`, full resolved `style` with `id/name/library/source/prompt/prefix/suffix/tags/refImages/missingStyleId`, `videoStylePrompt`, `projectGuidance`, `activeModels`, `directorStylePlugin`, `scriptInfo`, `agentSkillBindings`), episode summaries + focused script text, compact asset catalog (`revision`, `variantName`, `aliases`, `spatialLayout`, `hasPrompt`, `hasMedia`, `selectedImageId`), and focused shots (`approved`, `trimRequired`, `visualDescription`, `storyboardBoards`, `videoPrompt`, `requiredAssets`, `cutPlanSummary`). To browse all available official built-in and custom styles, run `xiaoxiong style list [--library all|global|comic]`.
2. Execute the external creative Skill's own rules and on-demand `references/` verbatim; do not overwrite its output with app templates. When writing asset image prompts, align with the draft's resolved `style` (medium/base aesthetic) without duplicating or contradicting it — `assetImage`/`assetImages` automatically injects the draft's effective `style.prompt`/`prefix`/`suffix` and detects explicit layout/aspect markers (e.g. `八格拼版`, `五宫格`, `三视图`, `3:2`).
3. Asset references may use any of the 5 supported mainstream syntaxes (`{角色:名}`, `@CHR-名`/`@SCN-名`/`@PRP-名`/`@SYM-名`/`@AUD-名`, `@//chr/ - 名`, `[角色:名]`/`[CHR-名]`, or bare `@名` matching draft assets).
4. Before `draft apply`, run `xiaoxiong draft pack-creative DRAFT_ID --file creative.json --output commands.json` (preserves asset `spatialLayout`/`variantName`/`parentAssetId`/`scope`/`voiceSetting`, supports `baseVersion` → `patchAsset`/`patchShot`, normalizes external syntaxes, fills `requiredAssets`, validates asset bindings & beat counts) or `xiaoxiong draft check-prompts DRAFT_ID --file commands.json` (advisory check, never blocks writes).
5. Write via `draft apply` (never overwrite shots marked `approved: true` unless explicitly unlocked by the user), then request explicitly authorized `assetImage` / `shotImage` / `shotVideo` or batch runs. Each imported shot needs `scriptContent` and positive `duration` (seconds); `cutPlan`, `negativePrompt`, `requiredAssets`, `storyboardBoards` and `videoPrompt` are preserved verbatim.

### AI Video Review & Visual Repair Loop

Use the application's built-in review workbench instead of guessing video issues:
- `xiaoxiong review status DRAFT_ID [--episode EP_ID] [--shots id1,id2] [--only-issues]` — read-only projection with per-shot `issues`, `localIssues`, `asrTranscript`, `approved`, `trimRequired`, and local 2fps contact-sheet `sheetPaths` (attach to vision-capable models when inspecting visual defects).
- `xiaoxiong review run --file payload.json` — requires `draftId`, stable `requestId`, and `mode` (`local` is free and requires `edit` scope; `start` / `all` / `retry` / `recheck` / `again` are paid and require `generate` scope plus explicit user approval). Always freeze target `shotIds` (or `reviewKeys` for `again`) instead of broadening scope.
- `xiaoxiong review acknowledge --file payload.json` (`{ draftId, shotId, variantId }`, `edit` scope) — archive review findings after the shot is manually approved.
- `xiaoxiong review dismiss --file payload.json` (`{ draftId, shotId, variantId, issueId, dismissed? }` or `{ draftId, issues: [...], dismissed? }`, `edit` scope) — dismiss false positives or restore them (`dismissed: false`).

Read the requested draft and relevant rows before editing. For large drafts (e.g., many episodes or hundreds of shots), prefer `draft context` (or `draft overview` + paginated `draft query --entity shot --episode ... --limit 50 --view summary|standard`) to locate targets, then read exact rows and `version` with `draft rows` before `draft apply`; use `draft get DRAFT_ID --output FILE` when a full local snapshot is needed. Preserve IDs and unrelated values. Use the bundled versioned command contracts and the installed app capability list; never invent an entity field, command type, task action or generation option. All calls, including generic `xiaoxiong call METHOD --file JSON`, go through the official app endpoint and its validation.

Show material changes and costs for the user's approval where required. Generation, paid operations, deletion, channel changes and exports remain subject to application permissions and approval gates. A Skill is not authorization. Stop on denied access or a rejected approval.

Keep the original commandId and requestId across a write's lifecycle. A timeout is an unknown outcome, not a failed operation: inspect status first and never automatically resend, generate a fresh ID, or repeat a paid generation. Report unresolved outcomes explicitly.

## Channel configuration boundary

Public channel configuration may be read and updated through `channels list/get/update` when advertised by the app. These responses must be safe projections, not raw provider records. Never read or output private keys, credentials, tokens, cookies or other secrets. Ordinary patches preserve existing secrets. New credentials may be written only through advertised channels create/update using stdin or a JSON file, never command-line arguments; they must not be printed, logged or returned. Use the app UI when no safe write-only route exists. If an authentication destination changes, existing secrets must not be forwarded: require reauthorization or a new key.
