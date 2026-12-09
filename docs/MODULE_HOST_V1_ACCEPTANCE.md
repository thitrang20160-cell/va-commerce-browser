# Phase 3: ModuleHost v1

Version remains 1.2.1. No publication, push, tag or running-user-session restart is part of this change.

ModuleHost validates `vamoon.module.v1` and `vamoon.pack.v1`. External installation accepts only HTTP MCP services with no local Node execution. `modules.json` stores manifests, enablement, exposure, Profile allowlists and optional sandbox documents using atomic exclusive writes. Bearer credentials use `SecretVault` keys `module/<id>/<secret_key>` and are never returned by list/state/IPC responses. Probes list tools without invoking them. Transports reject redirects.

The default external tool exposure is `gateway`. The two added base tools are `browser_module_list` and `browser_module_call`; the prior 47 tool definitions are preserved. Promoted tools use deterministic bounded `mod_*` names and the same gateway validation, Profile policy and audit receipts. A promoted call takes `request_id`, optional `profile_id`, and its original inputs in `args`. Registry changes are hot and do not restart the MCP service. Ambiguous transport failures preserve an uncertain receipt to prevent duplicate submission.

```json
{
  "request_id": "example-module-request-01",
  "module_id": "hello-module",
  "tool": "echo",
  "profile_id": "default",
  "args": { "value": "Hello" }
}
```

The Modules tab is inside the existing independent MCP connector window. Import a manifest as JSON, or create a service from its name/ID/endpoint. An optional HTML panel can be pasted separately for the first declared slot. The example manifest and panel live in `examples/hello-module/`; its localhost endpoint must be replaced with an actual MCP server. Module toggles, Profile toggles, health probes, token save/clear and gateway/promoted selection are available without a restart. Individual tools can be selected in the promoted tool list.

All six protocol anchors are supported by SlotHost. The workspace consumes widget, badge and record-action descriptors. External HTML runs in an opaque `sandbox="allow-scripts"` iframe with no host IPC, no external network and a size/type/source-checked message bridge. Because srcdoc inherits its parent's CSP, generated shell documents use a random nonce per document to allow sandbox bundle scripts while keeping the host's arbitrary inline scripts disabled. See the [CSP specification on local-scheme inheritance](https://www.w3.org/TR/CSP/#security-inherit-csp). Static viewers remain scriptless; a trusted host-registered renderer can explicitly enable scripts within the existing offline SurfaceRegistry sandbox.

ContextBus holds at most 500 records per Profile by default, caps Profile buckets, clones boundary data and isolates subscriber failures. Publisher identity, record grants and schema checks precede writes. Queries require an explicit Profile and read grants. Runtime adapters receive a Profile-scoped records facade. MCP replies can publish envelopes through `structuredContent.records`, checked against the same source/Profile/record permissions.

Commerce Pack installs six OSS modules, five typed schemas, Profile/layout suggestions and three offline viewer bridges. Existing nine-site discovery enrichers publish observed candidates, and the sourcing adapter reads existing authenticated 1688 tabs into typed quotes without inventing missing costs. Mailbox tools and their human send-confirmation flow remain unchanged. The optional private extension registers its additional module exclusively through internal bootstrap. OSS allowlists and packaging exclusions omit the private module directory.

Verification artifacts, command logs, bilingual light/dark screenshots, hashes, source diff and the export leak audit are in `evidence/step-10-phase3/`. Electron tests use fresh temporary data directories and local mock HTTP MCP servers. Live commercial MCP accounts are not invoked by this regression suite. The exported OSS suite retains its existing internal-only relay-test skip.
