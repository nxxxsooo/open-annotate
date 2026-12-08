(() => {
  const { title, diagrams } = JSON.parse(document.querySelector("#snapshot").textContent)
  document.title = `${title} · Mermaid review`
  document.querySelector("h1").textContent = document.title
  const svgLinks = "a,image,foreignObject,script,iframe,object,embed"
  globalThis.mermaid?.initialize({
    startOnLoad: false, securityLevel: "strict", htmlLabels: false, suppressErrorRendering: true,
    theme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "neutral",
    flowchart: { htmlLabels: false, useMaxWidth: false },
    sequence: { useMaxWidth: false },
  })
  function element(parent, tag, text) {
    const node = document.createElement(tag)
    if (text !== undefined) node.textContent = text
    parent.append(node)
    return node
  }
  function describe({ kind, id, from, to, label, line }) {
    const name = kind === "source" ? "source" : kind === "edge" ? `edge ${from} → ${to}` : `${kind} ${id}`
    return `${name}${label && label !== id ? ` (“${label}”)` : ""} · line ${line}`
  }
  function mark(node, target, id) {
    node.id = id
    node.dataset.mermaidAnchor = JSON.stringify(target)
    node.dataset.element = describe(target)
    if (target.kind !== "source") {
      node.setAttribute("tabindex", "0")
      node.setAttribute("aria-label", describe(target))
    }
  }
  function decorate(node, target, id) {
    // Mermaid IDs may have internal references. Keep them on their original
    // elements; use a stable review selector independent of SVG IDs.
    node.dataset.mermaidTarget = id
    node.dataset.mermaidAnchor = JSON.stringify(target)
    node.dataset.element = describe(target)
    node.setAttribute("tabindex", "0")
    node.setAttribute("role", "button")
    node.setAttribute("aria-label", describe(target))
  }
  const clean = text => text.trim().replace(/\s+/g, " ")
  function bindFlow(svg, targets) {
    const nodes = [...svg.querySelectorAll("g.node")]
    const clusters = [...svg.querySelectorAll("g.cluster")]
    const edges = [...svg.querySelectorAll("path.flowchart-link")]
    const labels = [...svg.querySelectorAll("g.edgeLabel [data-id]")]
    for (const [index, target] of targets.entries()) {
      const id = `${target.block}-${index}`
      if (target.kind === "node") {
        const prefix = `${svg.id}-flowchart-`
        const candidates = nodes.filter(node => node.id.startsWith(prefix) &&
          node.id.slice(prefix.length).replace(/-\d+$/, "") === target.id)
        if (candidates.length === 1) decorate(candidates[0], target, id)
      } else if (target.kind === "subgraph") {
        const clusterId = cluster => cluster.dataset.id ?? (
          cluster.id.startsWith(`${svg.id}-`) ? cluster.id.slice(svg.id.length + 1) : cluster.id
        )
        const exact = clusters.filter(cluster => clusterId(cluster) === target.id)
        // Implicit multiword titles get generated IDs in Mermaid's renderer.
        const candidates = exact.length ? exact : clusters.filter(cluster =>
          /^subGraph\d+$/.test(clusterId(cluster)) && target.id === target.label &&
          clean(cluster.querySelector(":scope > .cluster-label")?.textContent ?? "") === clean(target.label))
        if (candidates.length === 1) decorate(candidates[0], target, id)
      } else if (target.kind === "edge") {
        const key = `L_${target.from}_${target.to}`
        const candidates = edges.filter(edge => edge.dataset.id?.replace(/_\d+$/, "") === key)
        // Parallel edges stay individually accessible in the source-backed list.
        const matching = targets.filter(t => t.kind === "edge" && `L_${t.from}_${t.to}` === key)
        if (candidates.length !== 1 || matching.length !== 1) continue
        decorate(candidates[0], target, `${id}-line`)
        const label = labels.find(node => node.dataset.id === candidates[0].dataset.id)
        if (label) decorate(label, target, `${id}-label`)
      }
    }
  }
  function bindSequence(svg, targets) {
    const actors = [...svg.querySelectorAll("g[data-id]")]
    const labels = [...svg.querySelectorAll("text.messageText")]
    const lines = [...svg.querySelectorAll(".messageLine0, .messageLine1")]
    const messages = targets.filter(target => target.kind === "edge")
    for (const [index, target] of targets.entries()) {
      const id = `${target.block}-${index}`
      if (target.kind === "node") {
        const matching = actors.filter(actor => actor.dataset.id === target.id)
        for (const [side, actor] of matching.entries()) {
          decorate(actor, target, `${id}-actor-${side}`)
        }
      }
    }
    // Require Mermaid's message labels to align before using render order.
    if (lines.length !== messages.length || labels.length !== messages.length ||
        !messages.every((target, index) => clean(target.label) === clean(labels[index].textContent))) return
    for (const [index, message] of messages.entries()) {
      const id = `${message.block}-${targets.indexOf(message)}`
      decorate(lines[index], message, `${id}-line`)
      decorate(labels[index], message, `${id}-label`)
    }
  }
  async function render(drawing, diagram) {
    // Raw text remains in the source view. Diagram directives may override
    // presentation choices, so omit them from the rendering input.
    const input = diagram.source.replace(/^\s*---\r?\n[\s\S]*?\r?\n---\s*\r?\n/, "")
      .replace(/%%\{[\s\S]*?\}%%/g, "")
    try {
      const type = globalThis.mermaid?.detectType(input)
      if (!["flowchart", "flowchart-v2", "sequence"].includes(type)) {
        drawing.textContent = "Source review is available for this diagram."
        return false
      }
      const { svg } = await mermaid.render(`diagram-${diagram.block}`, input)
      const tree = new DOMParser().parseFromString(svg, "image/svg+xml")
      const graphic = tree.documentElement
      if (graphic.localName !== "svg") throw new Error("Invalid SVG")
      graphic.querySelectorAll(svgLinks).forEach(node => node.remove())
      graphic.querySelectorAll("use").forEach(node => {
        const href = node.getAttribute("href") || node.getAttribute("xlink:href")
        if (!href?.startsWith("#")) node.remove()
      })
      drawing.append(document.importNode(graphic, true))
      if (type === "sequence") bindSequence(drawing.firstElementChild, diagram.targets)
      else bindFlow(drawing.firstElementChild, diagram.targets)
      return true
    } catch {
      drawing.textContent = "Mermaid couldn’t render this block. Review the original source below."
      return false
    }
  }
  async function show(diagram) {
    const block = element(document.querySelector("main"), "section")
    element(block, "h2", `Mermaid block ${diagram.block}`)
    const drawing = element(block, "div")
    drawing.className = "drawing"
    const targets = element(block, "details")
    targets.hidden = !diagram.targets.length
    element(targets, "summary", "Diagram targets")
    const list = element(targets, "ul")
    for (const [index, target] of diagram.targets.entries()) {
      const button = element(element(list, "li"), "button", describe(target))
      button.type = "button"
      mark(button, target, `target-${diagram.block}-${index}`)
    }
    const source = element(block, "details")
    element(source, "summary", "Original Mermaid source")
    const pre = element(source, "pre")
    for (const [index, text] of diagram.source.replace(/\r?\n$/, "").split(/\r?\n/).entries()) {
      const line = diagram.line + index
      const row = element(pre, "span", text || " ")
      row.className = "source-line"
      row.dataset.line = line
      mark(row, { kind: "source", block: diagram.block, line }, `source-${diagram.block}-${index}`)
      row.setAttribute("tabindex", "0")
      row.setAttribute("role", "button")
    }
    source.open = !(await render(drawing, diagram))
  }
  // Mermaid uses a shared render queue. Preserve snapshot order.
  void (async () => {
    for (const diagram of diagrams) await show(diagram)
    document.documentElement.dataset.previewReady = "true"
  })()
})()
