// Declarative workflow definition for the example Research Notes Suite.
// Executed safely through VaMoon Core's WorkflowKernel with explicit Profile scope.
export const workflowDefinition = {
  id: 'research.capture-digest',
  name: 'Capture Page Digest',
  steps: [
    { id: 'collect', kind: 'read_context', record_type: 'core.page_extract.v1' },
    { id: 'summarize', kind: 'transform', output_type: 'research.note.v1' },
  ],
};
