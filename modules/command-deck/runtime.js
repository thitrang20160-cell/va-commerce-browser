import { cloneData, fault } from '../../src/kernel-store.js';

const filterProperties = { profileIds: { type: 'array', items: { type: 'string' } }, connectorIds: { type: 'array', items: { type: 'string' } }, types: { type: 'array', items: { type: 'string' } } };
const inputSchema = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const tool = (name, description, properties, required, risk_tier = 'read') => ({ name, description, inputSchema: inputSchema(properties, required), risk_tier });
export function createCommandDeckRuntime({ apiConnectors, projectionIndex, batchPlanner, profiles, onPlanProposed }) {
  const tools = [
    tool('deck_summary', 'Summarize records in native currency buckets and count review drafts.', filterProperties),
    tool('deck_query', 'Query read-only records across explicitly selected identities.', { ...filterProperties,
      ...Object.fromEntries(['priorities', 'statuses', 'transports', 'tags'].map(k => [k, { type: 'array', items: { type: 'string' } }])),
      search: { type: 'string' }, sortBy: { enum: ['priority', 'due_at', 'updated_at', 'amount', 'quantity', 'title'] }, sortDir: { enum: ['asc', 'desc'] }, limit: { type: 'integer' }, offset: { type: 'integer' } }),
    tool('deck_sync', 'Refresh configured bindings; each identity fails independently.', { profile_id: { type: 'string' }, connector_id: { type: 'string' }, options: { type: 'object' } }),
    tool('deck_propose_batch', 'Stage a grouped diff for mandatory local human review.', { title: { type: 'string' }, actionType: { type: 'string' },
      summary: { type: 'string' }, reason: { type: 'string' }, items: { type: 'array', items: { type: 'object' } } }, ['title', 'actionType', 'items'], 'draft'),
    tool('deck_plan_status', 'Read a plan and its receipts, or list recent plans.', { plan_id: { type: 'string' }, status: { type: 'string' }, limit: { type: 'integer' } }),
    tool('deck_rollback_draft', 'Create a rollback diff for a fresh local human review.', { plan_id: { type: 'string' } }, ['plan_id'], 'draft'),
  ];
  const proposed = async plan => {
    try { await onPlanProposed?.(cloneData(plan)); } catch {}
    return { ...plan, requires_local_approval: true };
  };
  return {
    listTools: () => ({ tools: cloneData(tools) }),
    async callTool({ name, arguments: args = {}, remote = false }) {
      if (name === 'deck_approve_batch') throw fault('BATCH_HUMAN_APPROVAL_REQUIRED');
      if (!tools.some(t => t.name === name)) throw fault('MODULE_TOOL_NOT_FOUND');
      if (name === 'deck_summary') return { ...projectionIndex.summarize(args), pending_drafts: batchPlanner.listPlans({ status: 'staged', limit: 100 }).length };
      if (name === 'deck_query') return projectionIndex.query(args);
      if (name === 'deck_propose_batch') return proposed(batchPlanner.stagePlan({ ...args, createdBy: remote ? 'remote-agent' : 'agent' }));
      if (name === 'deck_plan_status') return args.plan_id ? batchPlanner.getPlan(args.plan_id) : batchPlanner.listPlans(args);
      if (name === 'deck_rollback_draft') return proposed(batchPlanner.createRollbackDraft(args.plan_id, { createdBy: remote ? 'remote-agent' : 'agent' }));
      const bindings = apiConnectors.listBindings({ profileId: args.profile_id, connectorId: args.connector_id });
      if (args.profile_id && args.connector_id && !bindings.length) bindings.push({ profile_id: args.profile_id, connector_id: args.connector_id });
      const synced = [], errors = [];
      await Promise.all(bindings.map(async b => {
        try {
          if (profiles?.require) profiles.require(b.profile_id);
          const result = await apiConnectors.syncProfileConnector({ profileId: b.profile_id, connectorId: b.connector_id, options: args.options ?? {} });
          projectionIndex.upsertRecords(b.profile_id, result.records, { connectorId: b.connector_id, replaceConnector: result.replace_existing === true });
          synced.push({ profile_id: b.profile_id, connector_id: b.connector_id, count: result.records.length });
        } catch { errors.push({ profile_id: b.profile_id, connector_id: b.connector_id, error_code: 'DECK_SYNC_FAILED' }); }
      }));
      return { synced, errors };
    },
  };
}
