# Vendored OpenCode Mermaid renderer

`src/` is OpenCode's terminal Mermaid renderer (`packages/merman/src`, MIT, see
`LICENSE`), copied without its tests, Markdown renderable and plugin entry so the Annotate
TUI draws diagrams exactly as the OpenCode conversation does.

- Upstream: https://github.com/anomalyco/opencode/tree/dev/packages/merman
- Commit: bed8b008156e3b8b44360a2753aa587003b7ae49 (2026-12-08)

Do not edit `src/`; refresh it from upstream instead. `opentui-core.ts` provides the few
`@opentui/core` values the renderer needs. `npm run build:mermaid` bundles
`scripts/mermaid-render.ts` with this source into `scripts/mermaid-render.mjs`.
