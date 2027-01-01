// Ties the host's drawn Mermaid (`svg.pele`) to the reviewer's diagram targets. A target is
// one entry of `annotate-tui --targets`; `block` counts the document's Mermaid fences from
// 1, drawn or not.
const fences = "[data-component='markdown-code'][data-language='mermaid']"

const drawn = ".pele-node, .pele-cluster, .pele-edge-label, .pele-edge, .pele-lifeline"
const tolerance = 7

// The id the renderer gives each edge target: `L_<from>_<to>_<nth of that pair>` in a
// flowchart, `i<nth statement>` in a sequence diagram.
function edgeIds(targets, svg) {
  const edges = targets.filter(target => target.kind === "edge")
  if (svg.classList.contains("pele-sequence")) {
    const messages = [...svg.querySelectorAll(".pele-edge")].map(edge => edge.dataset.id)
    return new Map(edges.map((target, index) => [messages[index], target]))
  }
  const seen = new Map()
  return new Map(edges.map(target => {
    const pair = `L_${target.from}_${target.to}`
    const nth = seen.get(pair) ?? 0
    seen.set(pair, nth + 1)
    return [`${pair}_${nth}`, target]
  }))
}

function targetOf(element, targets, svg) {
  const id = element.dataset.id
  if (element.matches(".pele-edge, .pele-edge-label")) return edgeIds(targets, svg).get(id)
  const kind = element.matches(".pele-cluster") ? "subgraph" : "node"
  return targets.find(target => target.kind === kind && target.id === id)
}

function nearestEdge(svg, event) {
  let best
  for (const edge of svg.querySelectorAll(".pele-edge")) {
    const path = edge.querySelector("path")
    const matrix = path?.getScreenCTM()
    if (!matrix) continue
    const length = path.getTotalLength()
    for (let at = 0; at <= length; at += 3) {
      const point = path.getPointAtLength(at).matrixTransform(matrix)
      const distance = Math.hypot(point.x - event.clientX, point.y - event.clientY)
      if (distance <= tolerance && (!best || distance < best.distance)) best = { edge, distance }
    }
  }
  return best?.edge
}

// The diagram target under a pointer event, with the element that drew it.
export function targetAt(root, event, targets) {
  const svg = event.target.closest?.("svg.pele")
  if (!svg || !root.contains(svg)) return
  const block = [...root.querySelectorAll(fences)].indexOf(svg.closest(fences)) + 1
  const local = targets.filter(target => target.block === block)
  const element = event.target.closest(drawn) ?? nearestEdge(svg, event)
  const target = element && targetOf(element, local, svg)
  return target && { target, element }
}

// Every element that draws a target: a sequence participant has a header and a footer.
export function elementsOf(root, target, targets) {
  const svg = root.querySelectorAll(fences)[target.block - 1]?.querySelector("svg.pele")
  if (!svg) return []
  const local = targets.filter(item => item.block === target.block)
  return [...svg.querySelectorAll(drawn)].filter(element => targetOf(element, local, svg) === target)
}

export function describe(target) {
  const name = target.kind === "edge" ? `edge ${target.from} → ${target.to}` : `${target.kind} ${target.id}`
  return target.label ? `${name} (“${target.label}”)` : name
}
