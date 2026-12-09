# Build a Vertical Suite on VaMoon Core · 基于 VaMoon 底座开发行业套件

VaMoon AI Browser Core separates the **visible multi-agent browser kernel (Layer 0)** from **domain-specific suites (Layer 2)**.  
You can build a full vertical workspace — complete with isolated identity templates, custom sidebar/workspace widgets, typed data records, declarative workflows, and external MCP tools — **without modifying Core**.

---

## 1. Anatomy of a VaMoon Suite

Copy [`examples/hello-suite/`](../examples/hello-suite/) as your starter template:

```text
my-vertical-suite/
├── vamoon-pack.json                     # Declares modules, profile templates, default layout & workflows
└── modules/
    └── my-module/
        ├── vamoon-module.json           # Declares kinds, permissions, UI slots, schemas & MCP endpoints
        ├── panel.html                   # Sandboxed UI rendered in VaMoon shell anchor
        └── workflow.js                  # Declarative multi-step workflow run by WorkflowKernel
```

---

## 2. Eight Extension Primitives (`vamoon.module.v1`)

| `kind` | What it adds to VaMoon Core | Security Boundary |
| :--- | :--- | :--- |
| `mcp_service` | Connects a remote or local Streamable HTTP MCP tool server | Zero local Node execution; gated via `browser_module_call` or user-promoted tools |
| `ui_slot` | Mounts sandboxed HTML widgets into 6 fixed anchors (`rail_panel`, `toolbar_badge`, `context_menu`, `record_action`, `workspace_widget`, `detached_window`) | Strict CSP + sandboxed iframe + origin-checked `postMessage` |
| `schema_pack` | Registers typed `va.record.v1` JSON Schemas (e.g. `finance.filing.v1`, `legal.case.v1`) | Validated by `ContextBus` per Profile |
| `workflow_pack` | Registers repeatable multi-step jobs (with human approval gates for risky steps) | Executed by `WorkflowKernel` with explicit Profile scope |
| `page_adapter` | Declares read-only DOM extractors for specific hostnames | Runs in isolated world; cannot mutate pages |
| `surface_renderer` | Renders custom viewer/app surfaces inside VaMoon's multi-pane Stage | Host-verified lifecycle |
| `network_provider` | Adds custom HTTP/cloud egress proxy providers | Credentials stay inside OS-encrypted `SecretVault` |
| `env_runtime` | Integrates external/remote isolated browser runtimes | Negotiated via RFC contract |

Full frozen contract: [`docs/VAMOON_CORE_PROTOCOL_V1.md`](./VAMOON_CORE_PROTOCOL_V1.md).

---

## 3. Step-by-Step: Create Your First Suite in 5 Minutes

### Step 1: Copy `examples/hello-suite/`
Duplicate `examples/hello-suite/` and rename `id` in both `vamoon-pack.json` and `vamoon-module.json` (lowercase `a-z`, `0-9`, `-`, 2–50 chars).

### Step 2: Declare Least-Privilege Permissions
In `vamoon-module.json`, specify only what your module truly needs:
```json
"permissions": {
  "profile_scope": "explicit",
  "hosts": ["docs.example.com"],
  "records_read": ["core.page_extract.v1", "myorg.item.v1"],
  "records_write": ["myorg.item.v1"],
  "max_risk_tier": "draft"
}
```
Notice `max_risk_tier` can never override VaMoon Core's human pause switch or per-profile security policy.

### Step 3: Validate with Schema & Contract Tests
```bash
node --test tests/hello-suite.js
```
`src/module-schema.js` validates all cross-field rules strictly (rejecting unknown fields, unsafe URLs, path traversal, or privilege escalation).

### Step 4: Connect an External MCP Backend (Optional)
If your suite includes proprietary algorithms, paid APIs, or cloud data (just like our closed-source **VaMoon Commerce Suite**), expose them over **Streamable HTTP MCP** (`kind: "mcp_service"`):
- Your backend logic stays 100% private on your own server or local service.
- VaMoon Core handles visible browsing, isolated identities, background tab collection, human CAPTCHA handoff, and audit receipts automatically.

### Step 5: Publish & Share
Open a **Suite Proposal** issue on GitHub (`.github/ISSUE_TEMPLATE/suite-proposal.md`) with your repository or MCP endpoint link so VaMoon users can discover and install your suite!
