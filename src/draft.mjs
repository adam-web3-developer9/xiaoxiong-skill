export async function fetchAllEntities(
  client,
  draftId,
  entity,
  {
    episodeId,
    view = "full",
    pageSize = 100,
    onProgress = () => {},
    timeoutMs,
  } = {},
) {
  const items = [];
  let offset = 0;
  let total = null;
  let scopeRevision;
  let revisionChanged = false;
  while (true) {
    const params = {
      draftId,
      entity,
      offset,
      limit: pageSize,
      view,
      ...(episodeId ? { episodeId } : {}),
    };
    const page = await client.call("draft.query", params, {
      write: false,
      ...(timeoutMs ? { timeoutMs } : {}),
    });
    if (!page) return null;
    if (page.scopeRevision !== undefined) {
      if (scopeRevision === undefined) scopeRevision = page.scopeRevision;
      else if (scopeRevision !== page.scopeRevision) {
        revisionChanged = true;
        scopeRevision = page.scopeRevision;
      }
    }
    const batch = Array.isArray(page.items) ? page.items : [];
    items.push(...batch);
    total = Number.isFinite(page.total) ? page.total : items.length;
    onProgress({
      draftId,
      entity,
      loaded: items.length,
      total,
      scopeRevision,
    });
    if (!page.hasMore || batch.length === 0) break;
    offset =
      Number.isInteger(page.nextOffset) && page.nextOffset > offset
        ? page.nextOffset
        : offset + batch.length;
  }
  return { items, total: total ?? items.length, scopeRevision, revisionChanged };
}

export async function fetchDraftAssembled(
  client,
  draftId,
  { pageSize = 100, onProgress = () => {}, timeoutMs } = {},
) {
  const callOpts = { write: false, ...(timeoutMs ? { timeoutMs } : {}) };
  const overview = await client.call("draft.overview", { draftId }, callOpts);
  if (!overview) return null;
  let scopeRevision = overview.scopeRevision;
  let revisionChanged = false;
  const track = (rev) => {
    if (rev === undefined) return;
    if (scopeRevision === undefined) scopeRevision = rev;
    else if (scopeRevision !== rev) {
      revisionChanged = true;
      scopeRevision = rev;
    }
  };

  const collections = [
    ["episode", "episodes"],
    ["asset", "extractedAssets"],
    ["scene", "script"],
    ["shot", "storyboard"],
  ];
  const assembled = { ...overview };
  delete assembled.counts;
  delete assembled.canvasSummary;

  for (const [entity, field] of collections) {
    const res = await fetchAllEntities(client, draftId, entity, {
      view: "full",
      pageSize,
      onProgress,
      timeoutMs,
    });
    if (!res) return null;
    track(res.scopeRevision);
    if (res.revisionChanged) revisionChanged = true;
    assembled[field] = res.items;
  }

  const canvasRows = await client.call(
    "draft.rows",
    { draftId, entities: [{ entity: "canvas", id: draftId }] },
    callOpts,
  );
  const canvasRow = Array.isArray(canvasRows) ? canvasRows[0] : null;
  assembled.canvasState =
    canvasRow && !canvasRow.deleted && canvasRow.data
      ? canvasRow.data
      : { nodes: [], edges: [] };
  if (scopeRevision !== undefined) assembled.scopeRevision = scopeRevision;

  if (revisionChanged && Array.isArray(client.warnings)) {
    client.warnings.push({
      code: "DRAFT_CHANGED_DURING_READ",
      message:
        "Draft scopeRevision changed while fetching pages. Re-read target rows with draft.rows before editing.",
      draftId,
      scopeRevision,
    });
  }
  return assembled;
}
