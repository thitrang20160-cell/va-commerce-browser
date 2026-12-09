import path from 'node:path';
import { BrowserWindow } from 'electron';
import { safeLink, fault } from './kernel-store.js';

export const DECK_UI_COMMANDS = new Set(['deck-open', 'deck-close', 'deck-bootstrap', 'deck-query', 'deck-summary', 'deck-sync', 'deck-seed-demo',
  'deck-stage-batch', 'deck-plans-list', 'deck-plan-get', 'deck-plan-toggle', 'deck-plan-approve', 'deck-plan-cancel', 'deck-plan-retry',
  'deck-plan-rollback', 'deck-deep-link', 'deck-connector-save-key', 'deck-connector-clear-key', 'deck-connector-check-auth']);
const safeErrors = new Set(['DECK_COMMAND_INVALID', 'DECK_DEMO_UNAVAILABLE', 'DECK_LINK_INVALID', 'DECK_SYNC_FAILED', 'PROFILE_NOT_FOUND',
  'BATCH_INPUT_INVALID', 'BATCH_INVALID_VALUE', 'BATCH_DUPLICATE_ITEM', 'BATCH_PROFILE_ITEM_LIMIT', 'BATCH_PLAN_LIMIT', 'BATCH_PLAN_NOT_FOUND',
  'BATCH_STATE_INVALID', 'BATCH_OVERRIDE_REASON_REQUIRED', 'BATCH_ITEM_NON_OVERRIDABLE', 'BATCH_PROFILE_COUNT_MISMATCH', 'BATCH_STALE_GATE',
  'BATCH_NOTHING_SELECTED', 'BATCH_NOTHING_TO_RETRY', 'BATCH_NOTHING_TO_ROLLBACK', 'BATCH_UNKNOWN_OUTCOME', 'BATCH_HUMAN_APPROVAL_REQUIRED',
  'CONNECTOR_NOT_FOUND', 'CONNECTOR_CREDENTIAL_INVALID', 'CONNECTOR_CREDENTIAL_UNAVAILABLE', 'CONNECTOR_ACTION_UNSUPPORTED',
  'CONNECTOR_BINDING_INVALID', 'CONNECTOR_BINDING_LIMIT', 'CONNECTOR_AUTH_EXPIRED', 'CONNECTOR_RATE_LIMITED', 'CONNECTOR_RESULT_INVALID', 'CONNECTOR_CREDENTIAL_REQUIRED', 'MODULE_SECRET_REFLECTION', 'CONNECTOR_FAILED', 'PROVIDER_HTTP_STATUS', 'PROJECTION_QUERY_INVALID', 'PROJECTION_RECORD_INVALID']);
const cleanFilters = (payload = {}, summary = false) => {
  const out = {};
  for (const key of ['profileIds', 'connectorIds', 'types', ...(summary ? [] : ['priorities', 'statuses', 'transports', 'tags'])]) {
    if (payload[key] !== undefined) {
      if (!Array.isArray(payload[key]) || payload[key].length > 100 || payload[key].some(v => typeof v !== 'string' || v.length > 256)) throw fault('PROJECTION_QUERY_INVALID');
      out[key] = payload[key];
    }
  }
  if (!summary) for (const key of ['search', 'sortBy', 'sortDir', 'limit', 'offset']) if (payload[key] !== undefined) out[key] = payload[key];
  return out;
};

export function createCommandDeckDesktop({ parent, here, engine, profiles, windowIcon, apiConnectors, projectionIndex, batchPlanner, seedDemoFn = null, onOpenDeepLink = null }) {
  let deckWindow = null, selectedPlanId = null, appearance = '';
  const isSender = event => Boolean(deckWindow && !deckWindow.isDestroyed() && event?.sender === deckWindow.webContents && event.senderFrame === deckWindow.webContents.mainFrame);
  function publish(extra = {}) {
    if (deckWindow && !deckWindow.isDestroyed()) deckWindow.webContents.send('deck-state', { locale: engine.locale, theme: engine.theme, ...extra });
  }
  function notify(extra = {}) { publish({ changed: true, ...extra }); engine.emit(); }
  function open(planId = null) {
    if (planId) selectedPlanId = planId;
    if (deckWindow && !deckWindow.isDestroyed()) { deckWindow.show(); deckWindow.focus(); publish({ changed: true, selected_plan_id: selectedPlanId }); return { open: true }; }
    deckWindow = new BrowserWindow({ parent, title: 'VaMoon · Command Deck', width: 1360, height: 880, minWidth: 960, minHeight: 640,
      show: false, frame: false, icon: windowIcon, resizable: true, autoHideMenuBar: true, backgroundColor: engine.theme === 'light' ? '#f3f4f7' : '#0c0d11',
      webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    deckWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    deckWindow.webContents.on('will-navigate', event => event.preventDefault());
    deckWindow.once('ready-to-show', () => { if (deckWindow && !deckWindow.isDestroyed()) { deckWindow.show(); publish({ changed: true, selected_plan_id: selectedPlanId }); } });
    deckWindow.on('closed', () => { deckWindow = null; });
    void deckWindow.loadFile(path.join(here, 'ui', 'command-deck.html'));
    return { open: true };
  }
  const describe = p => ({ id: p.id, name: p.name, color: p.color, kind: p.kind, network_mode: p.network.mode });
  async function sync(payload) {
    const bindings = new Map(), definitions = new Map(apiConnectors.list().map(d => [d.id, d]));
    const add = b => { if ((!payload.profile_id || payload.profile_id === b.profile_id) && (!payload.connector_id || payload.connector_id === b.connector_id)) bindings.set(b.profile_id + '::' + b.connector_id, b); };
    for (const b of apiConnectors.listBindings()) if (b.has_credentials || definitions.get(b.connector_id)?.requires_credentials === false) add(b);
    for (const r of projectionIndex.rows.values()) if (definitions.get(r.connector_id)?.requires_credentials === false) add({ profile_id: r.profile_id, connector_id: r.connector_id });
    if (payload.profile_id && payload.connector_id) add({ profile_id: payload.profile_id, connector_id: payload.connector_id });
    const byProfile = new Map(), synced = [], errors = [];
    for (const b of bindings.values()) { if (!byProfile.has(b.profile_id)) byProfile.set(b.profile_id, []); byProfile.get(b.profile_id).push(b); }
    await Promise.all([...byProfile.values()].map(async own => {
      for (const b of own) try {
        profiles.require(b.profile_id);
        const result = await apiConnectors.syncProfileConnector({ profileId: b.profile_id, connectorId: b.connector_id });
        projectionIndex.upsertRecords(b.profile_id, result.records, { connectorId: b.connector_id, replaceConnector: result.replace_existing === true });
        synced.push({ profile_id: b.profile_id, connector_id: b.connector_id, count: result.records.length });
      } catch { errors.push({ profile_id: b.profile_id, connector_id: b.connector_id, error_code: 'DECK_SYNC_FAILED' }); }
    }));
    notify(); return { synced, errors };
  }
  function applyReceipts(plan) {
    for (const receipt of plan.receipts.filter(r => r.status === 'succeeded')) {
      const item = plan.items.find(i => i.item_id === receipt.item_id);
      const matches = [...projectionIndex.rows.values()].filter(r => r.profile_id === receipt.profile_id && r.connector_id === receipt.connector_id && r.external_id === receipt.external_id);
      for (const row of matches) {
        const next = { ...row, version: receipt.new_version, updated_at: receipt.executed_at,
          triage_tags: projectionIndex.rows.get(row.record_key)?._source_tags ?? [], data: { ...row.data, [item.field]: receipt.after_value } };
        if (item.field === 'price') next.amount = receipt.after_value;
        if (item.field === 'quantity') next.quantity = receipt.after_value;
        if (['tracking_number', 'reply_text'].includes(item.field)) { next.status = 'done'; next.data.status = 'done'; }
        projectionIndex.upsertRecords(receipt.profile_id, [next], { connectorId: receipt.connector_id });
      }
    }
    projectionIndex.recomputeTriage();
  }
  async function execute(name, payload) {
    if (name === 'deck-bootstrap') return { locale: engine.locale, theme: engine.theme, profiles: profiles.list().map(describe), connectors: apiConnectors.list(),
      bindings: apiConnectors.listBindings(), summary: projectionIndex.summarize(), plans: batchPlanner.listPlans({ limit: 50 }), selected_plan_id: selectedPlanId };
    if (name === 'deck-close') { setTimeout(() => deckWindow?.close(), 25); return { closed: true }; }
    if (name === 'deck-query') return projectionIndex.query(cleanFilters(payload));
    if (name === 'deck-summary') return projectionIndex.summarize(cleanFilters(payload, true));
    if (name === 'deck-sync') return sync(payload);
    if (name === 'deck-seed-demo') { if (!seedDemoFn) throw fault('DECK_DEMO_UNAVAILABLE'); const result = await seedDemoFn(); notify(); return result; }
    if (name === 'deck-plans-list') return batchPlanner.listPlans(payload);
    if (name === 'deck-plan-get') return batchPlanner.getPlan(payload.plan_id);
    if (name === 'deck-deep-link') {
      const profile = profiles.require(payload.profile_id), url = safeLink(payload.url, 'DECK_LINK_INVALID');
      if (!url) throw fault('DECK_LINK_INVALID');
      const tab = await engine.newTab(url, { profileId: profile.id, activate: true });
      parent.show(); parent.focus();
      const result = { opened: true, tab_id: tab.id, profile_id: profile.id, partition: profile.partition };
      await onOpenDeepLink?.(result); return result;
    }
    if (name === 'deck-connector-check-auth') {
      profiles.require(payload.profile_id);
      try { return await apiConnectors.checkProfileAuth({ profileId: payload.profile_id, connectorId: payload.connector_id }); }
      finally { notify(); }
    }
    if (name === 'deck-connector-save-key' || name === 'deck-connector-clear-key') {
      profiles.require(payload.profile_id);
      const result = await (name === 'deck-connector-save-key' ? apiConnectors.saveCredentials(payload.profile_id, payload.connector_id, payload.credentials) : apiConnectors.clearCredentials(payload.profile_id, payload.connector_id));
      notify(); return result;
    }
    let plan;
    if (name === 'deck-stage-batch') plan = batchPlanner.stagePlan({ ...payload, createdBy: 'local-ui' });
    else if (name === 'deck-plan-toggle') plan = batchPlanner.toggleItem({ planId: payload.plan_id, itemId: payload.item_id, selected: payload.selected, overrideReason: payload.override_reason ?? '' });
    else if (name === 'deck-plan-cancel') plan = batchPlanner.cancelPlan(payload.plan_id);
    else if (name === 'deck-plan-retry') plan = batchPlanner.stageRetryPlan(payload.plan_id);
    else if (name === 'deck-plan-rollback') plan = batchPlanner.createRollbackDraft(payload.plan_id);
    else if (name === 'deck-plan-approve') {
      const pending = batchPlanner.approveAndExecute({ planId: payload.plan_id, gateHash: payload.gate_hash, confirmedProfileCount: payload.confirmed_profile_count, remote: false, actor: 'local-ui' });
      notify(); plan = await pending; applyReceipts(plan);
    } else throw fault('DECK_COMMAND_INVALID');
    selectedPlanId = plan.id; notify({ selected_plan_id: plan.id }); return plan;
  }
  return { open, isSender, notify,
    syncAppearance() { const key = engine.locale + ':' + engine.theme; if (appearance !== key) { appearance = key; publish(); } },
    async command(name, payload = {}, event) {
      if (name === 'deck-open') return open(payload.plan_id ?? null);
      if (!isSender(event)) throw Error('Invalid UI sender');
      try { return await execute(name, payload); }
      catch (e) { return { __deck_error: true, code: safeErrors.has(e.code) ? e.code : 'DECK_COMMAND_FAILED' }; }
    },
    close() { if (deckWindow && !deckWindow.isDestroyed()) deckWindow.destroy(); },
  };
}
