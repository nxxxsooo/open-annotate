// Draws Mermaid sources with OpenCode's own terminal renderer (vendor/merman) for the
// Annotate TUI. Reads {width, colors?, diagrams: [source]} as JSON on stdin and writes one
// result per diagram: {lines: [[{text, fg?, bg?, bold?, italic?}]], width} or {error}.
// `prepare` mirrors prepareDiagram in OpenCode's packages/merman/src/markdown.ts.

import { RGBA, type StyledText } from "../vendor/merman/opentui-core.ts"
import { detectMermaidDiagram } from "../vendor/merman/src/detect.ts"
import { drawFlowchartDiagramGrid } from "../vendor/merman/src/flowchart/drawing.ts"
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
import { parseMermaidSequenceDiagram } from "../vendor/merman/src/sequence/parser.ts"
import { renderSequenceGridStyledText } from "../vendor/merman/src/sequence/render-grid.ts"
import { resolveSequenceStyleColors } from "../vendor/merman/src/sequence/style.ts"
import { drawStateDiagramGrid } from "../vendor/merman/src/state/drawing.ts"
import { parseMermaidStateDiagram } from "../vendor/merman/src/state/parser.ts"
import { renderStateGridStyledText } from "../vendor/merman/src/state/render-grid.ts"
import { resolveStateStyleColors } from "../vendor/merman/src/state/style.ts"
import { drawTimelineDiagramGrid } from "../vendor/merman/src/timeline/drawing.ts"
import { parseMermaidTimelineDiagram } from "../vendor/merman/src/timeline/parser.ts"
import { renderTimelineGridStyledText } from "../vendor/merman/src/timeline/render-grid.ts"
import { resolveTimelineStyleColors } from "../vendor/merman/src/timeline/style.ts"

type Colors = Partial<OpenCodeDiagramPalette>

// OpenCode folds horizontal layouts wider than this, then scrolls; the TUI cannot scroll.
const LAYOUT_MAX_WIDTH = 120

function prepare(source: string, colors: Colors, layoutMaxWidth: number): StyledText | undefined {
  const compact = true
  switch (detectMermaidDiagram(source)) {
    case "flowchart":
      return renderGridStyledText(
        drawFlowchartDiagramGrid(parseMermaidFlowchartDiagram(source), { compact, layoutMaxWidth }),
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
    case "gitGraph":
      return renderGitGraphGridStyledText(
        drawGitGraphDiagramGrid(parseMermaidGitGraphDiagram(source)),
        resolveGitGraphStyleColors({
          primary: colors.primary,
          secondary: colors.secondary,
          muted: colors.muted,
          warning: colors.warning,
          text: colors.text,
        }),
      )
    case "gantt":
      return renderGanttGridStyledText(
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
      )
    case "sequence":
      return renderSequenceGridStyledText(
        drawSequenceDiagramGrid(parseMermaidSequenceDiagram(source), { compact }),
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
    case "state":
      return renderStateGridStyledText(
        drawStateDiagramGrid(parseMermaidStateDiagram(source), { layoutMaxWidth }),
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
    case "timeline":
      return renderTimelineGridStyledText(
        drawTimelineDiagramGrid(parseMermaidTimelineDiagram(source)),
        resolveTimelineStyleColors({
          title: colors.text,
          section: colors.secondary,
          period: colors.warning,
          spine: colors.muted,
          event: colors.primary,
        }),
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

function lines(text: StyledText, background: RGBA | undefined): Run[][] {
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
  while (rows.length && blank(rows[0]!)) rows.shift()
  while (rows.length && blank(rows.at(-1)!)) rows.pop()
  return rows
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
const layoutMaxWidth = Math.max(1, Math.min(LAYOUT_MAX_WIDTH, Math.trunc(input.width)))
const results = input.diagrams.map((source) => {
  try {
    const text = prepare(source, colors, layoutMaxWidth)
    if (!text) return { error: "unsupported diagram" }
    return { lines: lines(text, background) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
})
process.stdout.write(JSON.stringify(results))
