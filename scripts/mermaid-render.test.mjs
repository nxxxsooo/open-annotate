import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { spawnSync } from "node:child_process"
import test from "node:test"
import stringWidth from "string-width"

const script = new URL("./mermaid-render.mjs", import.meta.url).pathname
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" })

function render(diagrams, extra = {}) {
  const run = spawnSync("node", [script], {
    input: JSON.stringify({ width: 100, diagrams, ...extra }),
    encoding: "utf8",
  })
  assert.equal(run.status, 0, run.stderr)
  return JSON.parse(run.stdout)
}

function one(source) {
  const [result] = render([source])
  assert.equal(result.error, undefined, result.error)
  return result
}

// East Asian wide and fullwidth blocks. Terminals draw ambiguous symbols such as ▶ in one column
// even where string-width counts them as emoji, and the renderer's canvas does the same.
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\u{20000}-\u{3fffd}]/u

// One entry per terminal display column: a wide character occupies two, the second empty.
function columns(row) {
  const out = []
  for (const run of row)
    for (const { segment } of segmenter.segment(run.text)) {
      out.push(segment)
      if (WIDE.test(segment)) {
        assert.equal(stringWidth(segment), 2, segment)
        out.push("")
      }
    }
  return out
}

function grid(result) {
  return result.lines.map(columns)
}

function cellText(rows, [row, start, end]) {
  return (rows[row] ?? []).slice(start, end).join("")
}

function regionText(rows, region) {
  return region.cells.map((cell) => cellText(rows, cell)).join("\n")
}

function assertWellFormed(result) {
  assert.ok(Array.isArray(result.regions))
  for (const region of result.regions) {
    assert.ok(region.cells.length > 0, JSON.stringify(region))
    for (const [row, start, end] of region.cells) {
      assert.ok(Number.isInteger(row) && row >= 0 && row < result.lines.length, JSON.stringify(region))
      assert.ok(Number.isInteger(start) && start >= 0 && end > start, JSON.stringify(region))
    }
  }
}

const keys = (region) => region.cells.flatMap(([row, start, end]) => Array.from({ length: end - start }, (_, i) => `${row}:${start + i}`))
const ofKind = (result, kind) => result.regions.filter((region) => region.kind === kind)
const edge = (result, from, to) => result.regions.filter((r) => r.kind === "edge" && r.from === from && r.to === to)

for (const direction of ["LR", "TD"]) {
  test(`flowchart ${direction} regions come from the drawn geometry`, () => {
    const result = one(`flowchart ${direction}
  subgraph G[Group]
    A[Start] --> B{Ok?}
  end
  B -->|yes| C[(Store)]
  B --> D[[Retry]]
  C --> D
  C --> D
  P(Pee) & Q --> C`)
    assertWellFormed(result)
    const rows = grid(result)

    const nodes = ofKind(result, "node")
    assert.deepEqual(
      nodes.map((node) => node.id),
      ["A", "B", "C", "D", "P", "Q"],
    )
    const nodeKeys = new Map()
    for (const node of nodes) {
      assert.ok(node.label)
      assert.ok(
        node.cells.some((cell) => cellText(rows, cell).includes(node.label)),
        `${node.id} label inside its region`,
      )
      const widths = new Set(node.cells.map(([, start, end]) => end - start))
      assert.equal(widths.size, 1, `${node.id} spans full box width on every row`)
      for (const key of keys(node)) {
        assert.equal(nodeKeys.get(key), undefined, `${node.id} overlaps ${nodeKeys.get(key)}`)
        nodeKeys.set(key, node.id)
      }
    }

    const subgraphs = ofKind(result, "subgraph")
    assert.equal(subgraphs.length, 1)
    assert.equal(subgraphs[0].id, "G")
    assert.equal(subgraphs[0].label, "Group")
    assert.ok(regionText(rows, subgraphs[0]).includes("Group"))
    for (const key of keys(subgraphs[0])) assert.equal(nodeKeys.get(key), undefined, `subgraph cell ${key} inside a node`)
    const frameRows = new Set(subgraphs[0].cells.map((cell) => cell[0]))
    const interior = [...frameRows].filter((row) => subgraphs[0].cells.filter((cell) => cell[0] === row).length === 1)
    assert.ok(interior.length >= 2, "top and bottom frame rows span across")

    const edges = ofKind(result, "edge")
    assert.equal(edges.length, 7)
    for (const region of edges) {
      for (const cell of region.cells) {
        for (const char of cellText(rows, cell).split("")) assert.notEqual(char, " ", JSON.stringify(region))
        assert.equal(cellText(rows, cell).length > 0, true)
      }
    }
    assert.deepEqual(
      edges.map((region) => `${region.from}>${region.to}`),
      ["A>B", "B>C", "B>D", "C>D", "C>D", "P>C", "Q>C"],
      "source order, fan-out expanded",
    )
    const labeled = edge(result, "B", "C")[0]
    assert.equal(labeled.label, "yes")
    assert.ok(regionText(rows, labeled).includes("yes"))
    assert.equal(edge(result, "A", "B")[0].label, undefined)
    assert.equal(edge(result, "C", "D").length, 2)
  })
}

test("flowchart edges into and out of a subgraph report the ids written in the source", () => {
  const result = one(`flowchart TD
  subgraph One
    a[Alpha]
    b[Beta]
  end
  X[Outside] --> One
  One --> Y[Other]`)
  assertWellFormed(result)
  assert.equal(edge(result, "X", "One").length, 1)
  assert.equal(edge(result, "One", "Y").length, 1)
  assert.equal(ofKind(result, "subgraph")[0].id, "One")
})

test("flowchart skips edges the renderer does not draw", () => {
  const result = one(`flowchart LR
  A --> B
  B ~~~ C`)
  assert.deepEqual(
    ofKind(result, "edge").map((region) => `${region.from}>${region.to}`),
    ["A>B"],
  )
})

test("sequence regions cover participants, messages, notes and fragments", () => {
  const result = one(`sequenceDiagram
  participant X as Alias
  participant Y
  X->>Y: hello
  Y-->>X: back
  Y->>Y: think hard
  Note over X,Y: shared note
  loop Every min
    X->>Y: ping
  end
  alt ok
    Y->>X: fine
  else bad
    Y->>X: no
  end`)
  assertWellFormed(result)
  const rows = grid(result)

  const nodes = ofKind(result, "node")
  assert.deepEqual(
    nodes.map((node) => [node.id, node.label]),
    [
      ["X", "Alias"],
      ["Y", "Y"],
    ],
  )
  for (const node of nodes) {
    assert.equal(node.cells.length, 1)
    assert.equal(cellText(rows, node.cells[0]), node.label)
  }

  const messages = ofKind(result, "edge")
  assert.deepEqual(
    messages.map((message) => [message.from, message.to, message.label]),
    [
      ["X", "Y", "hello"],
      ["Y", "X", "back"],
      ["Y", "Y", "think hard"],
      ["X", "Y", "ping"],
      ["Y", "X", "fine"],
      ["Y", "X", "no"],
    ],
  )
  for (const message of messages) assert.ok(regionText(rows, message).includes(message.label), message.label)
  const hello = messages[0]
  const arrow = hello.cells.find(([row]) => cellText(rows, [row, 0, 200]).includes("►"))
  assert.ok(arrow)
  assert.ok(cellText(rows, arrow).includes("├") && cellText(rows, arrow).includes("►"), "arrow row spans both lifelines")
  const dashed = messages[1]
  assert.ok(regionText(rows, dashed).includes("◄"))
  const self = messages[2]
  assert.ok(self.cells.length >= 3)
  assert.ok(regionText(rows, self).includes("╮") && regionText(rows, self).includes("╯"))

  const [note] = ofKind(result, "note")
  assert.equal(note.label, "shared note")
  assert.ok(regionText(rows, note).includes("shared note"))

  const fragments = ofKind(result, "fragment")
  assert.deepEqual(
    fragments.map((fragment) => [fragment.keyword, fragment.label]),
    [
      ["loop", "Every min"],
      ["alt", "ok"],
      ["else", "bad"],
    ],
  )
  for (const fragment of fragments) {
    assert.ok(regionText(rows, fragment).includes(fragment.keyword), fragment.keyword)
    assert.ok(regionText(rows, fragment).includes(fragment.label), fragment.label)
  }
})

test("state regions cover states, composites, transitions and notes", () => {
  const result = one(`stateDiagram-v2
  [*] --> Idle
  Idle --> Work: go
  Work --> ch
  state ch <<choice>>
  ch --> Done
  Done --> [*]
  state Box {
    Inner --> Deep
  }
  Idle --> Box
  note right of Idle: some note`)
  assertWellFormed(result)
  const rows = grid(result)

  const nodes = ofKind(result, "node")
  for (const node of nodes.filter((candidate) => candidate.label)) {
    assert.ok(regionText(rows, node).includes(node.label), node.id)
  }
  assert.deepEqual(nodes.map((node) => node.id).sort(), ["Deep", "Done", "Idle", "Inner", "Work", "ch"])
  assert.equal(nodes.find((node) => node.id === "ch").label, undefined)
  assert.ok(regionText(rows, nodes.find((node) => node.id === "ch")).includes("◆"))

  const composite = ofKind(result, "subgraph")
  assert.deepEqual(
    composite.map((region) => region.id),
    ["Box"],
  )
  assert.ok(regionText(rows, composite[0]).includes("Box"))

  const transitions = ofKind(result, "edge")
  assert.deepEqual(
    transitions.map((region) => [region.from, region.to, region.label]),
    [
      ["[*]", "Idle", undefined],
      ["Idle", "Work", "go"],
      ["Work", "ch", undefined],
      ["ch", "Done", undefined],
      ["Done", "[*]", undefined],
      ["Inner", "Deep", undefined],
      ["Idle", "Box", undefined],
    ],
  )
  for (const region of transitions) {
    assert.ok(region.cells.length > 0)
    for (const cell of region.cells) assert.ok(!/\s/.test(cellText(rows, cell)), JSON.stringify(region))
  }
  assert.ok(regionText(rows, transitions[1]).includes("go"))

  const [note] = ofKind(result, "note")
  assert.equal(note.label, "some note")
  assert.ok(regionText(rows, note).includes("some note"))
})

test("state transitions folded through composite markers keep their source endpoints", () => {
  const result = one(`stateDiagram-v2
  [*] --> Idle
  Idle --> Comp: enter
  state Comp {
    [*] --> In
    In --> [*]
  }
  Comp --> Done`)
  assertWellFormed(result)
  assert.deepEqual(
    ofKind(result, "edge").map((region) => `${region.from}>${region.to}`),
    ["[*]>Idle", "Idle>Comp", "[*]>In", "In>[*]", "Comp>Done"],
  )
  assert.deepEqual(edge(result, "Idle", "Comp")[0].cells, edge(result, "[*]", "In")[0].cells)
})

test("CJK labels are found at the reported display columns", () => {
  const flow = one(`flowchart LR
  A[用户请求] -->|读取| B[存储]`)
  assertWellFormed(flow)
  const flowRows = grid(flow)
  const a = ofKind(flow, "node").find((node) => node.id === "A")
  assert.equal(a.label, "用户请求")
  assert.ok(a.cells.some((cell) => cellText(flowRows, cell).includes("用户请求")))
  assert.ok(regionText(flowRows, ofKind(flow, "node").find((node) => node.id === "B")).includes("存储"))
  assert.ok(regionText(flowRows, edge(flow, "A", "B")[0]).includes("读取"))
  const cjkCells = edge(flow, "A", "B")[0].cells.filter((cell) => cellText(flowRows, cell).includes("读取"))
  assert.equal(cjkCells.length, 1)
  assert.equal(cjkCells[0][2] - cjkCells[0][1], 4, "a CJK pair spans four columns")

  const sequence = one(`sequenceDiagram
  participant U as 用户
  participant S as 服务
  U->>S: 你好吗
  S->>S: 自己想想
  Note right of S: 备注内容`)
  assertWellFormed(sequence)
  const rows = grid(sequence)
  const nodes = ofKind(sequence, "node")
  assert.equal(cellText(rows, nodes[0].cells[0]), "用户")
  assert.equal(cellText(rows, nodes[1].cells[0]), "服务")
  const [hello, think] = ofKind(sequence, "edge")
  assert.ok(regionText(rows, hello).includes("你好吗"))
  assert.ok(regionText(rows, think).includes("自己想想"))
  assert.ok(regionText(rows, ofKind(sequence, "note")[0]).includes("备注内容"))
})

test("regions follow the folded layout when the width forces a vertical fallback", () => {
  const sources = [
    "flowchart LR\n  A[Alpha one] --> B[Bravo two] --> C[Charlie three] --> D[Delta four] --> E[Echo five]",
    "stateDiagram-v2\n  [*] --> Alpha\n  Alpha --> Bravo: first\n  Bravo --> Charlie: second\n  Charlie --> [*]",
  ]
  for (const result of render(sources, { width: 30 })) {
    assert.equal(result.error, undefined)
    assertWellFormed(result)
    const rows = grid(result)
    assert.ok(result.lines.length > 6, "folded into a tall drawing")
    for (const node of ofKind(result, "node")) {
      assert.ok(regionText(rows, node).includes(node.label), node.id)
    }
    for (const region of ofKind(result, "edge")) {
      for (const cell of region.cells) assert.ok(!/\s/.test(cellText(rows, cell)), JSON.stringify(region))
    }
    assert.ok(ofKind(result, "edge").length >= 4)
  }
})

test("kinds without geometry return no regions", () => {
  const [gantt, timeline, git, bad] = render([
    `gantt
  title T
  section S
  Task :a1, 2024-01-01, 3d`,
    `timeline
  title History
  2002 : LinkedIn`,
    `gitGraph
  commit
  branch dev
  commit`,
    "not a diagram",
  ])
  for (const result of [gantt, timeline, git]) {
    assert.equal(result.error, undefined)
    assert.ok(result.lines.length > 0)
    assert.deepEqual(result.regions, [])
  }
  assert.deepEqual(Object.keys(bad), ["error"])
})

test("drawn lines are unchanged by region reporting", () => {
  const colors = {
    text: "#e8e8e8",
    subdued: "#808080",
    info: "#5ea1ff",
    success: "#4fd16b",
    warning: "#f5a742",
    background: "#101010",
    accent: "#2a3b55",
    accentText: "#cfe3ff",
  }
  const sources = [
    "flowchart LR\n  A[Start] --> B{Ok?}\n  B -->|yes| C[(Store)]\n  B --> D",
    "flowchart TD\n  subgraph G[Group]\n    A --> B\n  end\n  B --> C\n  X & Y --> C",
    "sequenceDiagram\n  participant X as Alias\n  X->>Y: hi\n  Y-->>X: back\n  loop L\n    X->>X: self\n  end",
    "stateDiagram-v2\n  [*] --> A\n  A --> B: go\n  state C {\n    [*] --> D\n  }\n  B --> C\n  note right of A: n",
    "gantt\n  title T\n  section S\n  Task :a1, 2024-01-01, 3d",
  ]
  // Hashes of JSON.stringify(lines) produced by the renderer before regions existed.
  const expected = {
    plain: ["c49710fa89ab8c33", "b572bf160a1777d2", "aad941a02f8f9baf", "2976335b5af608ae", "abb43754f108f494"],
    colored: ["3827c06051e25ba2", "f61e9efb7ba70836", "68af6a1655064d25", "f0419a627a19e747", "9794f358d634b55c"],
  }
  const digest = (lines) => createHash("sha256").update(JSON.stringify(lines)).digest("hex").slice(0, 16)
  assert.deepEqual(render(sources).map((result) => digest(result.lines)), expected.plain)
  assert.deepEqual(render(sources, { colors }).map((result) => digest(result.lines)), expected.colored)
})

test("a flowchart wider than the width retries narrower layouts until it fits", () => {
  const source = [
    "flowchart TD",
    "  A[Staff opens catalog / FleetPal] --> G[Gateway auth.fitvehicle.com]",
    "  G --> I[Login service id.fitvehicle.com]",
    "  I --> F[Feishu sign-in, tenant check]",
    "  F --> D{Directory lookup: active?}",
    "  D -- Left / frozen / deleted --> X[Refused]",
    "  D -- Can't confirm --> Y{Confirmed before and within 30 days?}",
    "  Y -- No --> X",
    "  Y -- Yes --> R",
    "  D -- Active --> R{On the roster's deny list?}",
    "  R -- Yes --> X",
    "  R -- No --> OK[Signed in, re-checked hourly]",
    "  W[Workspace first sign-in] --> D2{Directory: active?}",
    "  D2 -- Yes --> C[Auto-create record + binding, no AI key] --> P[Roster push]",
    "  P --> R",
  ].join("\n")
  for (const width of [70, 91]) {
    const [result] = render([source], { width })
    assert.equal(result.error, undefined, result.error)
    assertWellFormed(result)
    assert.ok(Math.max(...grid(result).map((row) => row.length)) <= width, `width ${width}`)
  }
})
