// Draws Mermaid sources with OpenCode's own terminal renderer (vendor/merman) for the
// Annotate TUI. Reads {width, colors?, diagrams: [source]} as JSON on stdin and writes one
// result per diagram: {lines: [[{text, fg?, bg?, bold?, italic?}]], regions: [Region]} or {error}.
// Regions are hit targets (node, subgraph, edge, note, fragment) read from the renderer's own
// geometry, as [row, startCol, endCol) spans in the coordinates of `lines` (display columns).
// `prepare` mirrors prepareDiagram in OpenCode's packages/merman/src/markdown.ts.

import { RGBA, type StyledText } from "../vendor/merman/opentui-core.ts"
import type { DiagramCanvas } from "../vendor/merman/src/core/canvas.ts"
import { walkOrthogonalSegment } from "../vendor/merman/src/core/geometry.ts"
import { diagramTextWidth, parseDiagramTextLines } from "../vendor/merman/src/core/text.ts"
import { detectMermaidDiagram } from "../vendor/merman/src/detect.ts"
import { createFlowchartDrawing } from "../vendor/merman/src/flowchart/drawing.ts"
import { flowchartRouteLabelLayout } from "../vendor/merman/src/flowchart/labels.ts"
import { parseMermaidFlowchartDiagram } from "../vendor/merman/src/flowchart/parser.ts"
import { renderGridStyledText, resolveFlowchartStyleColors } from "../vendor/merman/src/flowchart/style.ts"
import { drawGanttDiagramGrid } from "../vendor/merman/src/gantt/drawing.ts"
import { parseMermaidGanttDiagram } from "../vendor/merman/src/gantt/parser.ts"
import { renderGanttGridStyledText } from "../vendor/merman/src/gantt/render-grid.ts"
import { resolveGanttStyleColors } from "../vendor/merman/src/gantt/style.ts"
import { drawGitGraphDiagramGrid } from "../vendor/merman/src/gitgraph/drawing.ts"
import { parseMermaidGitGraphDiagram } from "../vendor/merman/src/gitgraph/parser.ts"
import { renderGitGraphGridStyledText } from "../vendor/merman/src/gitgraph/render-grid.ts"
import { resolveGitGraphStyleColors } from "../vendor/merman/src/gitgraph/style.ts"
import { createOpenCodeDiagramPalette, type OpenCodeDiagramPalette } from "../vendor/merman/src/palette.ts"
import { drawSequenceDiagramGrid } from "../vendor/merman/src/sequence/drawing.ts"
import { createSequencePlacementPlan } from "../vendor/merman/src/sequence/placement.ts"
import { parseMermaidSequenceDiagram } from "../vendor/merman/src/sequence/parser.ts"
import { renderSequenceGridStyledText } from "../vendor/merman/src/sequence/render-grid.ts"
import { resolveSequenceStyleColors } from "../vendor/merman/src/sequence/style.ts"
import { createStateDiagramDrawing } from "../vendor/merman/src/state/drawing.ts"
import { parseMermaidStateDiagram } from "../vendor/merman/src/state/parser.ts"
import { renderStateGridStyledText } from "../vendor/merman/src/state/render-grid.ts"
import type { StateDiagram } from "../vendor/merman/src/state/types.ts"
import { isHiddenCompositeMarker } from "../vendor/merman/src/state/visible-model.ts"
import { resolveStateStyleColors } from "../vendor/merman/src/state/style.ts"
import { drawTimelineDiagramGrid } from "../vendor/merman/src/timeline/drawing.ts"
import { parseMermaidTimelineDiagram } from "../vendor/merman/src/timeline/parser.ts"
import { renderTimelineGridStyledText } from "../vendor/merman/src/timeline/render-grid.ts"
import { resolveTimelineStyleColors } from "../vendor/merman/src/timeline/style.ts"

type Colors = Partial<OpenCodeDiagramPalette>

// OpenCode folds horizontal layouts wider than this, then scrolls; the TUI cannot scroll.
const LAYOUT_MAX_WIDTH = 120

type Cell = [number, number, number]

interface Region {
  kind: "node" | "subgraph" | "edge" | "note" | "fragment"
  id?: string
  from?: string
  to?: string
  label?: string
  keyword?: string
  cells: Cell[]
}

// Cells in canvas coordinates; the canvas x of a cell is its display column because the
// canvas stores a 2-column character in one cell followed by an empty continuation cell.
class Footprint {
  private readonly rows = new Map<number, Set<number>>()

  constructor(private readonly grid: DiagramCanvas<any, any>) {}

  add(x: number, y: number, ink = false): void {
    if (x < 0 || y < 0 || x >= this.grid.width || y >= this.grid.height) return
    if (ink && this.grid.getCell(x, y)?.char === " ") return
    const row = this.rows.get(y) ?? new Set<number>()
    row.add(x)
    this.rows.set(y, row)
  }

  span(y: number, start: number, end: number, ink = false): void {
    for (let x = start; x < end; x++) this.add(x, y, ink)
  }

  rect(left: number, top: number, width: number, height: number): void {
    for (let y = top; y < top + height; y++) this.span(y, left, left + width)
  }

  frame(left: number, top: number, width: number, height: number): void {
    this.span(top, left, left + width)
    this.span(top + height - 1, left, left + width)
    for (let y = top + 1; y < top + height - 1; y++) {
      this.add(left, y)
      this.add(left + width - 1, y)
    }
  }

  cells(rowOffset: number, rowCount: number): Cell[] {
    const cells: Cell[] = []
    for (const y of [...this.rows.keys()].sort((a, b) => a - b)) {
      const row = y - rowOffset
      if (row < 0 || row >= rowCount) continue
      let start: number | undefined
      let previous = 0
      for (const x of [...this.rows.get(y)!].sort((a, b) => a - b)) {
        if (start !== undefined && x === previous + 1) {
          previous = x
          continue
        }
        if (start !== undefined) cells.push([row, start, previous + 1])
        start = previous = x
      }
      if (start !== undefined) cells.push([row, start, previous + 1])
    }
    return cells
  }
}

type RawRegion = Omit<Region, "cells"> & { footprint: Footprint }

interface Prepared {
  text: StyledText
  regions: RawRegion[]
  // Canvas rows the renderer trimmed above the first drawn row.
  top: number
}

const plain = (label: string) =>
  parseDiagramTextLines(label)
    .map((line) => line.text)
    .join(" ")
    .trim()

const withLabel = <T extends object>(region: T, label: string | undefined) =>
  label ? { ...region, label } : region

const firstInkRow = (grid: DiagramCanvas<any, any>) => {
  const row = grid.rows.findIndex((cells) => cells.some((cell) => cell.char !== " "))
  return row < 0 ? 0 : row
}

function flowchartRegions(drawing: ReturnType<typeof createFlowchartDrawing>): RawRegion[] {
  const { layout, grid } = drawing
  const { diagram, bounds, subgraphBounds, routes } = layout
  const regions: RawRegion[] = []

  for (const node of diagram.nodes) {
    const bound = bounds.get(node.id)
    if (!bound) continue
    const footprint = new Footprint(grid)
    footprint.rect(bound.left, bound.top, bound.width, bound.height)
    regions.push(withLabel({ kind: "node", id: node.id, footprint } as RawRegion, plain(node.label)))
  }

  for (const subgraph of diagram.subgraphs ?? []) {
    const bound = subgraphBounds.get(subgraph.id)
    if (!bound) continue
    const footprint = new Footprint(grid)
    footprint.frame(bound.left, bound.top, bound.width, bound.height)
    if (bound.label) {
      const lines = parseDiagramTextLines(bound.label)
      const labelY = bound.labelSide === "top" ? bound.top : bound.top + bound.height - lines.length
      lines.forEach((line, index) =>
        footprint.span(labelY + index, bound.left + 2, bound.left + 4 + diagramTextWidth(line.text)),
      )
    }
    regions.push(withLabel({ kind: "subgraph", id: subgraph.id, footprint } as RawRegion, plain(subgraph.label)))
  }

  const edgeIndex = new Map(diagram.edges.map((edge, index) => [edge, index]))
  const used = new Set<number>()
  const routed: { index: number; route: (typeof routes)[number] }[] = []
  for (const route of routes) {
    let index = edgeIndex.get(route.edge)
    if (index === undefined || used.has(index)) {
      index = diagram.edges.findIndex(
        (edge, candidate) =>
          !used.has(candidate) &&
          !edge.orderOnly &&
          edge.from === route.edge.from &&
          edge.to === route.edge.to &&
          edge.label === route.edge.label,
      )
      if (index < 0) continue
    }
    used.add(index)
    routed.push({ index, route })
  }
  routed.sort((left, right) => left.index - right.index)
  for (const { route } of routed) {
    if (route.points.length < 2) continue
    const footprint = new Footprint(grid)
    for (let index = 1; index < route.points.length; index++) {
      walkOrthogonalSegment(route.points[index - 1]!, route.points[index]!, true, (point) =>
        footprint.add(point.x, point.y, true),
      )
    }
    const end = route.points[route.points.length - 1]!
    footprint.add(end.x, end.y, true)
    if (route.edge.label) {
      const point = flowchartRouteLabelLayout(route, diagramTextWidth).point
      parseDiagramTextLines(route.edge.label).forEach((line, index) =>
        footprint.span(point.y + index, point.x + 1, point.x + 1 + diagramTextWidth(line.text), true),
      )
    }
    regions.push(
      withLabel({ kind: "edge", from: route.edge.from, to: route.edge.to, footprint } as RawRegion, plain(route.edge.label)),
    )
  }
  return regions
}

function sequenceRegions(
  plan: ReturnType<typeof createSequencePlacementPlan>,
  grid: DiagramCanvas<any, any>,
): RawRegion[] {
  const regions: RawRegion[] = []
  const { participantHeaderY } = plan.rows

  for (const placement of plan.participants) {
    const footprint = new Footprint(grid)
    placement.labelLines.forEach((line, index) => {
      const start = Math.max(0, placement.centerX - Math.floor(diagramTextWidth(line) / 2))
      footprint.span(participantHeaderY + index, start, start + diagramTextWidth(line))
    })
    regions.push(
      withLabel(
        { kind: "node", id: placement.participant.id, footprint } as RawRegion,
        placement.labelLines.map((line) => line.trim()).join(" ").trim(),
      ),
    )
  }

  for (const step of plan.steps) {
    const footprint = new Footprint(grid)
    if (step.type === "message") {
      if (step.inlineLabel) {
        footprint.span(step.labelY, step.labelX + 1, step.labelX + 1 + diagramTextWidth(step.inlineLabel.slice(1, -1)))
      } else {
        step.labelLines.forEach((line, index) =>
          footprint.span(step.labelY + index, step.labelX, step.labelX + diagramTextWidth(line)),
        )
      }
      footprint.span(step.arrowY, step.leftX, step.rightX + 1)
      regions.push(
        withLabel(
          { kind: "edge", from: step.message.from, to: step.message.to, footprint } as RawRegion,
          step.message.label,
        ),
      )
    } else if (step.type === "selfMessage") {
      footprint.span(step.topY, step.centerX, step.rightX + 1)
      step.labelLines.forEach((line, index) => {
        const y = step.topY + index + 1
        footprint.span(y, step.centerX + 2, step.centerX + 2 + diagramTextWidth(line))
        footprint.add(step.rightX, y)
      })
      footprint.span(step.bottomY, step.centerX, step.rightX + 1)
      regions.push(
        withLabel(
          { kind: "edge", from: step.message.from, to: step.message.to, footprint } as RawRegion,
          step.message.label,
        ),
      )
    } else if (step.type === "note") {
      step.textLines.forEach((line, index) =>
        footprint.span(step.textY + index, step.textX, step.textX + diagramTextWidth(line)),
      )
      regions.push(
        withLabel(
          { kind: "note", footprint } as RawRegion,
          step.textLines.map((line) => line.trim()).join(" ").trim(),
        ),
      )
    } else if (step.type === "fragment" && step.fragment.kind !== "end" && step.labelText) {
      const start = step.bounds.leftX + 2
      footprint.span(step.y, start, start + diagramTextWidth(step.labelText))
      regions.push(
        withLabel({ kind: "fragment", keyword: step.fragment.kind, footprint } as RawRegion, step.fragment.label),
      )
    }
  }
  return regions
}

// The state parser names pseudo-states `__start` / `__end` (scoped as `composite.__start`) and
// rewrites transitions to a composite onto its markers; `[*]` is only ever written as a source
// start or a target end.
const STATE_START = /(^|\.)__start$/
const STATE_END = /(^|\.)__end$/
function stateEndpoint(id: string, position: "from" | "to"): string {
  if (position === "from") {
    if (STATE_START.test(id)) return "[*]"
    if (STATE_END.test(id)) return id.replace(STATE_END, "")
  } else {
    if (STATE_END.test(id)) return "[*]"
    if (STATE_START.test(id)) return id.replace(STATE_START, "")
  }
  return id
}

function stateRegions(drawing: ReturnType<typeof createStateDiagramDrawing>, parsed: StateDiagram): RawRegion[] {
  const { grid, diagram, layout, transitionPlans } = drawing
  const regions: RawRegion[] = []

  for (const state of diagram.states) {
    if (state.kind !== "state" && state.kind !== "choice") continue
    const bound = layout.bounds.get(state.id)
    if (!bound) continue
    const footprint = new Footprint(grid)
    footprint.rect(bound.left, bound.top, bound.width, bound.height)
    regions.push(withLabel({ kind: "node", id: state.id, footprint } as RawRegion, plain(state.label)))
  }

  for (const composite of diagram.composites) {
    const bound = layout.compositeBounds.get(composite.id)
    if (!bound) continue
    const footprint = new Footprint(grid)
    footprint.frame(bound.left, bound.top, bound.width, bound.height)
    if (composite.label) {
      footprint.span(bound.top, bound.left + 2, bound.left + 4 + diagramTextWidth(composite.label))
    }
    regions.push(withLabel({ kind: "subgraph", id: composite.id, footprint } as RawRegion, plain(composite.label)))
  }

  // The renderer folds transitions through hidden composite start/end markers into one drawn path
  // (`Work --> Comp` + `[*] --> In` inside Comp becomes Work -> In). Replay that fold with
  // provenance so each source transition keeps its own region over the shared cells.
  const sources = parsed.transitions
  let folded = sources.map((transition, index) => ({ ...transition, sources: new Set([index]) }))
  const hidden = new Set(parsed.states.filter((state) => isHiddenCompositeMarker(state)).map((state) => state.id))
  for (let changed = hidden.size > 0; changed; ) {
    changed = false
    for (const marker of hidden) {
      const incoming = folded.filter((transition) => transition.to === marker && transition.from !== marker)
      const outgoing = folded.filter((transition) => transition.from === marker && transition.to !== marker)
      if (incoming.length === 0 || outgoing.length === 0) continue
      const skipped = new Set([...incoming, ...outgoing])
      folded = [
        ...folded.filter((transition) => !skipped.has(transition)),
        ...incoming.flatMap((left) =>
          outgoing.map((right) => ({
            from: left.from,
            to: right.to,
            label: [left.label, right.label].filter(Boolean).join("<br/>"),
            sources: new Set([...left.sources, ...right.sources]),
          })),
        ),
      ]
      changed = true
      break
    }
  }
  const replayed =
    folded.length === diagram.transitions.length &&
    folded.every((transition, index) => {
      const visible = diagram.transitions[index]!
      return transition.from === visible.from && transition.to === visible.to && transition.label === visible.label
    })
  const edges = replayed ? sources : diagram.transitions
  const provenance = replayed ? folded : diagram.transitions.map((_, index) => ({ sources: new Set([index]) }))
  const footprints = edges.map(() => new Footprint(grid))
  for (const plan of transitionPlans) {
    const index = diagram.transitions.indexOf(plan.route.transition)
    for (const source of index < 0 ? [] : provenance[index]!.sources) {
      const footprint = footprints[source]!
      for (const cell of plan.cells) footprint.add(cell.x, cell.y, true)
      if (plan.label) {
        const label = plan.label
        label.lines.forEach((line, lineIndex) =>
          footprint.span(label.y + lineIndex, label.x, label.x + diagramTextWidth(line), true),
        )
      }
    }
  }
  edges.forEach((transition, index) => {
    regions.push(
      withLabel(
        {
          kind: "edge",
          from: stateEndpoint(transition.from, "from"),
          to: stateEndpoint(transition.to, "to"),
          footprint: footprints[index],
        } as RawRegion,
        plain(transition.label),
      ),
    )
  })

  for (const noteBound of layout.noteBounds) {
    if (!layout.bounds.has(noteBound.note.target)) continue
    const footprint = new Footprint(grid)
    footprint.rect(noteBound.left, noteBound.top, noteBound.width, noteBound.height)
    regions.push(
      withLabel(
        { kind: "note", footprint } as RawRegion,
        noteBound.note.lines.map((line) => line.trim()).join(" ").trim(),
      ),
    )
  }
  return regions
}

const plainResult = (text: StyledText): Prepared => ({ text, regions: [], top: 0 })

function prepare(source: string, colors: Colors, layoutMaxWidth: number): Prepared | undefined {
  const compact = true
  switch (detectMermaidDiagram(source)) {
    case "flowchart": {
      const drawing = createFlowchartDrawing(parseMermaidFlowchartDiagram(source), { compact, layoutMaxWidth })
      const text = renderGridStyledText(
        drawing.grid,
        resolveFlowchartStyleColors({
          node: colors.boxText ?? colors.primary,
          nodeBorder: colors.boxBorder ?? colors.muted,
          database: colors.boxText ?? colors.primary,
          databaseBorder: colors.boxBorder ?? colors.muted,
          edge: colors.line ?? colors.secondary,
          label: colors.text,
          group: colors.group ?? colors.muted,
          groupLabel: colors.groupText ?? colors.group ?? colors.muted,
        }),
        { label: colors.labelBackground },
      )
      return { text, regions: flowchartRegions(drawing), top: firstInkRow(drawing.grid) }
    }
    case "gitGraph":
      return plainResult(
        renderGitGraphGridStyledText(
        drawGitGraphDiagramGrid(parseMermaidGitGraphDiagram(source)),
        resolveGitGraphStyleColors({
          primary: colors.primary,
          secondary: colors.secondary,
          muted: colors.muted,
          warning: colors.warning,
          text: colors.text,
        }),
        ),
      )
    case "gantt":
      return plainResult(
        renderGanttGridStyledText(
        drawGanttDiagramGrid(parseMermaidGanttDiagram(source), { layoutMaxWidth }),
        resolveGanttStyleColors({
          title: colors.text,
          axis: colors.muted,
          background: colors.background,
          section: colors.secondary,
          task: colors.primary,
          active: colors.primary,
          critical: colors.warning,
          done: colors.muted,
        }),
        ),
      )
    case "sequence": {
      const diagram = parseMermaidSequenceDiagram(source)
      const grid = drawSequenceDiagramGrid(diagram, { compact })
      const text = renderSequenceGridStyledText(
        grid,
        resolveSequenceStyleColors({
          participant: colors.primary,
          lifeline: colors.muted,
          group: colors.secondary,
          request: colors.request ?? colors.primary,
          response: colors.response ?? colors.primary,
          fragment: colors.secondary,
          fragmentLabelBg: colors.background,
          note: colors.note ?? colors.warning,
          noteBg: colors.noteBackground ?? colors.background,
        }),
      )
      return { text, regions: sequenceRegions(createSequencePlacementPlan(diagram, { compact }), grid), top: 0 }
    }
    case "state": {
      const parsed = parseMermaidStateDiagram(source)
      const drawing = createStateDiagramDrawing(parsed, { layoutMaxWidth })
      const text = renderStateGridStyledText(
        drawing.grid,
        resolveStateStyleColors({
          state: colors.boxText ?? colors.primary,
          stateBorder: colors.boxBorder ?? colors.primary,
          composite: colors.group ?? colors.muted,
          compositeLabel: colors.groupText ?? colors.group ?? colors.muted,
          transition: colors.line ?? colors.secondary,
          label: colors.text,
          noteBorder: colors.noteBorder ?? colors.warning,
          noteText: colors.noteText ?? colors.warning,
          noteConnector: colors.noteConnector ?? colors.muted,
          start: colors.marker ?? colors.muted,
          end: colors.marker ?? colors.muted,
          choice: colors.marker ?? colors.secondary,
        }),
        { label: colors.labelBackground },
      )
      return { text, regions: stateRegions(drawing, parsed), top: firstInkRow(drawing.grid) }
    }
    case "timeline":
      return plainResult(
        renderTimelineGridStyledText(
        drawTimelineDiagramGrid(parseMermaidTimelineDiagram(source)),
        resolveTimelineStyleColors({
          title: colors.text,
          section: colors.secondary,
          period: colors.warning,
          spine: colors.muted,
          event: colors.primary,
        }),
        ),
      )
    default:
      return undefined
  }
}

const hexColor = (value: string) => {
  const match = /^#([0-9a-f]{6})$/i.exec(value)
  if (!match) throw new Error(`expected a #rrggbb color, got ${JSON.stringify(value)}`)
  const int = Number.parseInt(match[1]!, 16)
  return RGBA.fromInts(int >> 16, (int >> 8) & 255, int & 255)
}

const hex = (color: RGBA | undefined, background: RGBA | undefined) => {
  if (!color) return undefined
  if (color.a < 1 && !background) return undefined
  const over = (channel: "r" | "g" | "b") =>
    color.a < 1 ? color[channel] * color.a + background![channel] * (1 - color.a) : color[channel]
  return `#${(["r", "g", "b"] as const)
    .map((channel) => Math.round(over(channel) * 255).toString(16).padStart(2, "0"))
    .join("")}`
}

interface Run {
  text: string
  fg?: string
  bg?: string
  bold?: true
  italic?: true
}

function lines(text: StyledText, background: RGBA | undefined): { rows: Run[][]; shifted: number } {
  const rows: Run[][] = [[]]
  for (const chunk of text.chunks) {
    chunk.text.split("\n").forEach((part, index) => {
      if (index > 0) rows.push([])
      if (!part) return
      const run: Run = { text: part }
      const fg = hex(chunk.fg, background)
      const bg = hex(chunk.bg, background)
      if (fg) run.fg = fg
      if (bg) run.bg = bg
      if (chunk.attributes && chunk.attributes & 1) run.bold = true
      if (chunk.attributes && chunk.attributes & 4) run.italic = true
      rows.at(-1)!.push(run)
    })
  }
  for (const row of rows) {
    while (row.length && !row.at(-1)!.text.trimEnd() && !row.at(-1)!.bg) row.pop()
    const last = row.at(-1)
    if (last && !last.bg) last.text = last.text.trimEnd()
  }
  const blank = (row: Run[]) => row.every((run) => !run.text.trim())
  let shifted = 0
  while (rows.length && blank(rows[0]!)) {
    rows.shift()
    shifted += 1
  }
  while (rows.length && blank(rows.at(-1)!)) rows.pop()
  return { rows, shifted }
}

const chunks: Buffer[] = []
for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
const input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
  width: number
  colors?: Record<"text" | "subdued" | "info" | "success" | "warning" | "background" | "accent" | "accentText", string>
  diagrams: string[]
}
const given = input.colors
const background = given ? hexColor(given.background) : undefined
const colors: Colors = given
  ? createOpenCodeDiagramPalette({
      text: hexColor(given.text),
      subdued: hexColor(given.subdued),
      info: hexColor(given.info),
      success: hexColor(given.success),
      warning: hexColor(given.warning),
      background: background!,
      accent: { soft: hexColor(given.accent), clear: hexColor(given.accentText) },
    })
  : {}
const width = Math.max(1, Math.trunc(input.width))
const widest = (rows: Run[][]) => Math.max(0, ...rows.map((row) => diagramTextWidth(row.map((run) => run.text).join(""))))

// The fold threshold is not a bound and its result is not monotonic (a narrower threshold can
// pick a narrower layout), so an overflowing drawing retries with the threshold cut by its overflow.
function fitted(source: string) {
  const folds = ["flowchart", "gantt", "state"].includes(detectMermaidDiagram(source) ?? "")
  let layoutMaxWidth = Math.min(LAYOUT_MAX_WIDTH, width)
  for (;;) {
    const prepared = prepare(source, colors, layoutMaxWidth)
    if (!prepared) return undefined
    const drawn = { prepared, ...lines(prepared.text, background) }
    const over = widest(drawn.rows) - width
    if (over <= 0 || !folds || layoutMaxWidth <= 1) return drawn
    layoutMaxWidth = Math.max(1, layoutMaxWidth - over)
  }
}

const results = input.diagrams.map((source) => {
  try {
    const drawn = fitted(source)
    if (!drawn) return { error: "unsupported diagram" }
    const { prepared, rows, shifted } = drawn
    const regions: Region[] = prepared.regions.map(({ footprint, ...region }) => ({
      ...region,
      cells: footprint.cells(prepared.top + shifted, rows.length),
    }))
    return { lines: rows, regions: regions.filter((region) => region.cells.length > 0) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
})
process.stdout.write(JSON.stringify(results))
