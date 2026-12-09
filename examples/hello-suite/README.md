# Hello Suite (`examples/hello-suite/`)

A minimal, schema-validated **Layer 2 Vertical Suite (Pack)** built on top of **VaMoon AI Browser Core**.

Copy this directory to start building your own vertical suite (e.g. Finance, Legal, Recruiting, DevOps, Social Ops, Academic Research) without modifying a single line of VaMoon Core.

## Structure

```text
examples/hello-suite/
├── vamoon-pack.json                           # Pack manifest (vamoon.pack.v1)
└── modules/
    └── research-notes/
        ├── vamoon-module.json                 # Module manifest (vamoon.module.v1)
        ├── panel.html                         # Sandboxed UI slot (sandbox://panel.html)
        └── workflow.js                        # Declarative workflow (sandbox://workflow.js)
```

## Validate Your Suite

Run the included contract test:

```bash
node --test tests/hello-suite.js
```

See [docs/BUILD_A_SUITE.md](../../docs/BUILD_A_SUITE.md) and [CONTRIBUTING.md](../../CONTRIBUTING.md) for the full developer guide and how to list your suite in the community showcase.
