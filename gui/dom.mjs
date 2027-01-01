// Reads the host's rendered Markdown as the leaf blocks `srcmap.mjs` pairs with the source,
// and converts between DOM positions and (leaf, character) positions. Never mutates it.
import { createMap } from "./srcmap.mjs"

const skipped = "[data-slot], button, input, svg, [data-component='markdown-mermaid'], .markdown-link-favicon"
const kinds = { H1: "heading", H2: "heading", H3: "heading", H4: "heading", H5: "heading", H6: "heading", P: "paragraph", TD: "cell", TH: "cell", PRE: "code" }
const markers = new Set(["*", "_", "~", "`"])
const containers = new Set([
  "DIV", "UL", "OL", "BLOCKQUOTE", "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "SECTION", "ARTICLE", "DETAILS", "DL", "FIGURE",
])

export function collectLeaves(root) {
  const leaves = []
  const open = (kind, element) => {
    const leaf = { kind, element, text: "", parts: [] }
    leaves.push(leaf)
    return leaf
  }
  const add = (leaf, node) => {
    leaf.parts.push({ node, start: leaf.text.length })
    leaf.text += node.data
  }
  const inline = (element, leaf) => {
    for (const child of element.childNodes) {
      if (child.nodeType === 3) add(leaf, child)
      else if (child.nodeType === 1 && !child.matches(skipped)) inline(child, leaf)
    }
  }
  const block = element => {
    // Loose text and inline runs between block children form one leaf: a tight list item's own text.
    let run
    for (const child of element.childNodes) {
      if (child.nodeType === 3) {
        if (run || child.data.trim()) add(run ??= open(element.tagName === "LI" ? "item" : "other", element), child)
        continue
      }
      if (child.nodeType !== 1 || child.matches(skipped)) continue
      if (child.matches("[data-component='markdown-code']")) {
        const code = child.querySelector("pre code") ?? child.querySelector("pre")
        if (code) inline(code, open("code", child))
        run = undefined
      } else if (kinds[child.tagName]) {
        inline(child, open(kinds[child.tagName], child))
        run = undefined
      } else if (child.tagName === "LI" || containers.has(child.tagName)) {
        block(child)
        run = undefined
      } else if (child.tagName !== "BR") {
        inline(child, run ??= open(element.tagName === "LI" ? "item" : "other", element))
      }
    }
  }
  block(root)
  return leaves.filter(leaf => leaf.parts.length)
}

export function createDocumentMap(root, source) {
  const leaves = collectLeaves(root)
  const map = createMap(source, leaves.map(({ kind, text }) => ({ kind, text })))
  const owner = new Map()
  leaves.forEach((leaf, index) => leaf.parts.forEach(part => owner.set(part.node, { leaf: index, start: part.start })))

  // The mapped position at or after a DOM boundary (or at or before it, for a range end).
  function position(node, offset, end) {
    if (node.nodeType === 3 && owner.has(node)) {
      const { leaf, start } = owner.get(node)
      return { leaf, char: start + offset }
    }
    const walker = root.ownerDocument.createTreeWalker(root, 4)
    const boundary = root.ownerDocument.createRange()
    boundary.setStart(node, offset)
    let found
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!owner.has(text)) continue
      const after = boundary.comparePoint(text, 0) >= 0
      if (end ? after : !after) { if (end) break; continue }
      found = text
      if (!end) break
    }
    if (!found) return
    const { leaf, start } = owner.get(found)
    return { leaf, char: start + (end ? found.data.length : 0) }
  }

  function range(leaf, from, to) {
    const result = root.ownerDocument.createRange()
    const parts = leaves[leaf].parts
    const locate = (char, end) => {
      for (const part of parts) {
        const length = part.node.data.length
        if (char < part.start + length || (end && char === part.start + length)) return [part.node, Math.max(0, char - part.start)]
      }
      const last = parts.at(-1)
      return [last.node, last.node.data.length]
    }
    result.setStart(...locate(from, false))
    result.setEnd(...locate(to, true))
    return result
  }

  // Take in the emphasis and code markers that hug the selection, so `bold` in `**bold**`
  // quotes as `**bold**`. Markers are source characters no rendered character maps to.
  function balanced(found, from, to) {
    const before = from.char > 0 ? map.toSource(from.leaf, from.char - 1) : -1
    const after = to.char < leaves[to.leaf].text.length ? map.toSource(to.leaf, to.char) : source.length
    let { start, end } = found
    while (start - 1 > before && markers.has(source[start - 1])) start--
    while (end < after && markers.has(source[end])) end++
    return { start, end }
  }

  return {
    leaves,
    // Source range of a DOM range, or nothing when it selects no mapped text.
    sourceRange(selected) {
      if (selected.collapsed || !root.contains(selected.commonAncestorContainer) && !selected.intersectsNode(root)) return
      const start = position(selected.startContainer, selected.startOffset, false)
      const end = position(selected.endContainer, selected.endOffset, true)
      if (!start || !end) return
      if (end.leaf < start.leaf || (end.leaf === start.leaf && end.char <= start.char)) return
      const found = map.toSourceRange(start, end)
      return found && balanced(found, start, end)
    },
    sourceOffset(node, offset) {
      const at = position(node, offset, false)
      if (!at) return -1
      return map.toSource(at.leaf, at.char)
    },
    // DOM ranges covering a source range, one per rendered leaf it touches.
    ranges(start, end) {
      return map.toRenderedRange(start, end).filter(span => span.to > span.from).map(span => range(span.leaf, span.from, span.to))
    },
  }
}
