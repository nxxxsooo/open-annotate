(() => {
  if (globalThis.__opencodeAnnotate === true) throw new Error("Refresh this page once to update annotation tools. Saved notes will remain.")
  if (globalThis.__opencodeAnnotate?.version === 14) return
  globalThis.__opencodeAnnotate?.dispose()
  if (!["text/html", "application/xhtml+xml"].includes(document.contentType)) throw new Error("Only HTML pages are supported")
  const listeners = new AbortController()
  const on = (target, event, handler, options = {}) => target.addEventListener(event, handler, { ...options, signal: listeners.signal })
  const host = document.createElement("div")
  host.setAttribute("data-opencode-annotate", "")
  host.setAttribute("aria-hidden", "true")
  // A manual popover keeps viewport coordinates even under a transformed dialog.
  host.setAttribute("popover", "manual")
  host.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important"
  const root = host.attachShadow({ mode: "closed" })
  const style = document.createElement("style")
  style.textContent = `
    .box{position:fixed;pointer-events:none;border:2px solid #c96442;background:#c9644210}
    .pick-label{position:fixed;pointer-events:none;box-sizing:border-box;max-width:100vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:1px solid #fff;border-radius:5px;padding:2px 6px;background:#c96442;color:#fff;font:600 12px/1.4 system-ui}
    .area{box-sizing:border-box}
    .phrase{box-sizing:border-box}
    .approximate{border-style:dashed}
    .pin{position:fixed;display:grid;place-items:center;background:#c96442;color:#fff;border:2px solid #fff;border-radius:50%;font:600 12px/1 system-ui;width:26px;height:26px;pointer-events:none}
    .footnote{box-sizing:border-box;width:auto;height:14px;min-width:14px;padding:0 2px;border-width:1px;border-radius:7px;font-size:10px;pointer-events:auto;cursor:pointer}
    .area-layer.passive ~ .footnote{pointer-events:none}
    .area-mark{border-style:dashed}
    .area-mark.is-active{border-style:solid;z-index:1}
    .area-mark .pin,.edge,.handle{position:absolute;touch-action:none}
    .area-mark .pin{left:-12px;top:-12px}
    .edge[data-side="n"],.edge[data-side="s"]{left:0;right:0;height:4px}
    .edge[data-side="w"],.edge[data-side="e"]{top:0;bottom:0;width:4px}
    .edge[data-side="n"]{top:-3px}.edge[data-side="s"]{bottom:-3px}
    .edge[data-side="w"]{left:-3px}.edge[data-side="e"]{right:-3px}
    .handle{width:8px;height:8px;border:1px solid #c96442;background:#fff;transform:translate(-50%,-50%)}
    .area-layer:not(.passive) .area-mark.is-active,.area-layer:not(.passive) :is(.edge,.pin,.handle){pointer-events:auto;cursor:move;touch-action:none}
  `
  root.append(style); document.documentElement.append(host)
  const areaLayer = document.createElement("div"); areaLayer.className = "area-layer"; root.append(areaLayer)
  const box = document.createElement("div"); box.className = "box"
  const label = document.createElement("span"); label.className = "pick-label"
  let hoverTarget, hoverPoint, hoverFrame
  function clearHover() {
    hoverTarget = null
    hoverPoint = null
    cancelAnimationFrame(hoverFrame)
    label.remove()
    if (mode === "element") box.remove()
  }
  const highlight = document.createElement("div"); highlight.className = "box"
  const fragments = document.createElement("div"); root.append(fragments)
  const targets = new Map()
  const shield = document.createElement("div")
  shield.style.cssText = "position:fixed;inset:0;pointer-events:auto;cursor:crosshair;touch-action:none"
  let highlighted, highlightTimer
  const MIN_AREA = 5
  let mode = null, areaEvents, drag, areaDrag, url = location.href, timer, markers = [], active = true
  let draftMarker, markerFocus, markerKey
  let modals = []
  function syncLayer(force = false) {
    const next = [...document.querySelectorAll("dialog:modal")]
    // Hit testing through the backdrop finds the top modal even when another
    // modal follows it in DOM order. The active modal's subtree is the only
    // place where top-layer area controls can receive pointer events.
    const modal = next.length > 1 ? document.elementFromPoint(0, 0)?.closest("dialog:modal") || next.at(-1) : next[0]
    const parent = modal || document.documentElement
    const move = host.parentElement !== parent
    const changed = move || force || next.length !== modals.length || next.some((node, index) => node !== modals[index])
    if (changed) clearHover()
    if (changed && host.matches(":popover-open")) host.hidePopover()
    if (move) parent.append(host)
    if (!host.matches(":popover-open")) host.showPopover()
    modals = next
  }
  syncLayer()
  function send(anchor = null, error = null, modeOnly = false, ready = false) {
    if (!active) return
    try {
      chrome.runtime.sendMessage({ action: "capture", page: { url: location.href, title: document.title }, frame: AnnotateInspector.frame(), anchor, error, mode, modeOnly, ready }).catch(dispose)
    } catch { dispose() }
  }
  function setMode(value, notify = true) {
    if (mode === value) return
    areaEvents?.abort(); areaEvents = null
    clearHover(); clearDrag(); shield.remove(); box.remove()
    cancelAdjust()
    mode = value
    areaLayer.classList.toggle("passive", !!mode)
    box.classList.toggle("area", mode === "area")
    if (mode === "area") startArea()
    if (notify) send(null, null, true)
  }
  const point = event => ({ x: event.clientX, y: event.clientY })
  function documentRect() {
    const x = drag.end.x + scrollX, y = drag.end.y + scrollY
    return { x: Math.round(Math.min(drag.start.x, x)), y: Math.round(Math.min(drag.start.y, y)),
      width: Math.round(Math.abs(drag.start.x - x)), height: Math.round(Math.abs(drag.start.y - y)) }
  }
  const areaRect = ({ rect }) => new DOMRect(rect.x - scrollX, rect.y - scrollY, rect.width, rect.height)
  function paint(node, rect) {
    node.style.cssText = `left:${rect.x}px;top:${rect.y}px;width:${rect.width}px;height:${rect.height}px`
  }
  function clearDrag() {
    if (!drag) return
    const { target, id } = drag
    drag = null
    if (target.hasPointerCapture(id)) target.releasePointerCapture(id)
    box.remove()
  }
  function startArea() {
    areaEvents = new AbortController()
    const listen = (event, handler) => window.addEventListener(event, handler, { capture: true, signal: areaEvents.signal })
    const block = event => { event.preventDefault(); event.stopImmediatePropagation() }
    root.prepend(shield)
    listen("pointerdown", event => {
      block(event)
      if (event.button !== 0 || drag) return
      const target = event.target === host ? shield : event.target
      drag = { id: event.pointerId, target, start: { x: event.clientX + scrollX, y: event.clientY + scrollY }, end: point(event) }
      target.setPointerCapture(drag.id)
    })
    listen("pointermove", event => {
      if (drag?.id !== event.pointerId) return
      block(event)
      drag.end = point(event); drawArea()
    })
    let finishTimer, completed
    const finish = () => {
      clearTimeout(finishTimer)
      if (!completed) return
      const rect = completed; completed = null
      setMode(null, false)
      try { send(captureArea(rect)) } catch (error) { send(null, error.message) }
    }
    listen("pointerup", event => {
      block(event)
      if (drag?.id !== event.pointerId) return
      drag.end = point(event)
      const rect = documentRect()
      clearDrag()
      if (rect.width < MIN_AREA || rect.height < MIN_AREA) return
      completed = rect; finishTimer = setTimeout(finish, 0)
    })
    listen("click", event => { block(event); finish() })
    const cancelDrag = event => { if (drag?.id === event.pointerId) clearDrag() }
    listen("pointercancel", cancelDrag)
    listen("lostpointercapture", cancelDrag)
    listen("keydown", event => { if (event.key === "Escape") { block(event); setMode(null) } })
    areaEvents.signal.addEventListener("abort", () => clearTimeout(finishTimer), { once: true })
  }
  function drawArea() {
    if (!drag) return
    root.append(box)
    paint(box, areaRect({ rect: documentRect() }))
  }
  const captureArea = rect => AnnotateInspector.captureArea(rect, host.closest("dialog:modal") || document.body)
  const directions = ["n", "ne", "e", "se", "s", "sw", "w", "nw"]
  const block = event => { event.preventDefault(); event.stopImmediatePropagation() }
  const docPoint = event => ({ x: event.clientX + scrollX, y: event.clientY + scrollY })
  function adjustRect({ marker, side, start, end }) {
    const { x, y, width, height } = marker.anchor.rect
    const dx = Math.round(end.x + scrollX - start.x), dy = Math.round(end.y + scrollY - start.y)
    if (!side) return { x: x + dx, y: y + dy, width, height }
    const left = side.includes("w") ? Math.min(x + dx, x + width - MIN_AREA) : x
    const right = side.includes("e") ? Math.max(left + MIN_AREA, x + width + dx) : x + width
    const top = side.includes("n") ? Math.min(y + dy, y + height - MIN_AREA) : y
    const bottom = side.includes("s") ? Math.max(top + MIN_AREA, y + height + dy) : y + height
    return { x: left, y: top, width: right - left, height: bottom - top }
  }
  function cancelAdjust(repaint = true) {
    if (!areaDrag) return
    const { id } = areaDrag
    areaDrag = null
    if (areaLayer.hasPointerCapture(id)) areaLayer.releasePointerCapture(id)
    if (repaint) drawAreaMarkers()
  }
  async function areaGesture(action, marker, anchor) {
    try {
      const result = await chrome.runtime.sendMessage({ action, page: { url: location.href }, frame: AnnotateInspector.frame(),
        id: marker.id, revision: marker.revision, baseRect: marker.anchor.rect, anchor })
      if (!result.ok) throw new Error(result.error)
    } catch (error) {
      send(null, error.message, true)
    }
  }
  on(areaLayer, "pointerdown", event => {
    const id = event.target.closest(".area-mark")?.dataset.markerId
    if (mode || !id) return
    block(event)
    if (event.button !== 0 || areaDrag) return
    const marker = id === draftMarker?.id ? draftMarker : markers.find(note => note.id === id)
    if (!marker) return
    const adjustable = event.target.closest(".area-mark").classList.contains("is-active")
    areaDrag = { id: event.pointerId, marker, adjustable, side: event.target.dataset.handle,
      start: docPoint(event), end: point(event) }
    areaLayer.setPointerCapture(event.pointerId)
  })
  on(window, "pointermove", event => {
    if (!areaDrag || areaDrag.id !== event.pointerId) return
    block(event)
    areaDrag.end = point(event)
    if (areaDrag.adjustable) drawAreaMarkers()
  }, { capture: true })
  on(window, "pointerup", event => {
    if (!areaDrag || areaDrag.id !== event.pointerId) return
    block(event)
    const { adjustable, marker } = areaDrag
    areaDrag.end = point(event)
    const rect = adjustRect(areaDrag)
    cancelAdjust()
    if (adjustable && Object.keys(rect).some(key => rect[key] !== marker.anchor.rect[key])) {
      try { void areaGesture("area-adjust", marker, captureArea(rect)) }
      catch (error) { send(null, error.message, true) }
    } else void areaGesture("area-focus", marker)
  }, { capture: true })
  on(window, "click", event => {
    if (event.target !== host || mode) return
    block(event)
    const pin = root.elementFromPoint(event.clientX, event.clientY)?.closest(".footnote")
    if (pin) showHighlight(markers[Number(pin.dataset.index)].anchor)
  }, { capture: true })
  on(window, "keydown", event => {
    if (event.key === "Escape" && areaDrag) { block(event); cancelAdjust() }
  }, { capture: true })
  for (const name of ["pointercancel", "lostpointercapture"]) on(window, name, event => {
    if (areaDrag?.id === event.pointerId) cancelAdjust()
  }, { capture: true })
  function selection() {
    if (mode || !active) return
    const selected = getSelection()
    if (!selected?.rangeCount || selected.isCollapsed || selected.anchorNode?.getRootNode() !== document) return
    const range = selected.getRangeAt(0).cloneRange()
    let element = range.commonAncestorContainer
    if (element.nodeType !== 1) element = element.parentElement
    try { send(AnnotateInspector.capture(element, range)) } catch (error) { send(null, error.message) }
  }
  on(document, "selectionchange", () => { clearTimeout(timer); timer = setTimeout(selection, 160) })
  on(document, "pointerup", selection)
  function preview(target, force = false) {
    if (mode !== "element") return
    syncLayer()
    const changed = hoverTarget !== target
    if (!changed && !force) return
    hoverTarget = target
    if (!target || ["iframe", "frame", "frameset"].includes(target.localName)) {
      box.remove(); label.remove()
      if (!force && changed && target && target.localName !== "frameset") {
        try { if (!target.contentDocument) throw new Error() }
        catch { send(null, "This frame is from another site; Annotate can't read it", true) }
      }
      return
    }
    let pick
    try { pick = AnnotateInspector.pickTarget(target) } catch { box.remove(); label.remove(); return }
    const rect = pick.element.getBoundingClientRect()
    label.textContent = pick.name
    root.append(box, label)
    paint(box, rect)
    const { width, height } = label.getBoundingClientRect()
    label.style.left = `${Math.max(0, Math.min(rect.left, document.documentElement.clientWidth - width))}px`
    const above = rect.top - height - 2
    label.style.top = `${Math.max(0, Math.min(above >= 0 ? above : rect.bottom + 2, innerHeight - height))}px`
  }
  const hover = event => {
    if (mode !== "element") return
    preview(event.target)
    hoverPoint = point(event)
  }
  function refreshHover() {
    if (!hoverPoint) return
    cancelAnimationFrame(hoverFrame)
    hoverFrame = requestAnimationFrame(() => {
      if (hoverPoint) preview(document.elementFromPoint(hoverPoint.x, hoverPoint.y), true)
    })
  }
  on(document, "pointerout", event => { if (!event.relatedTarget) clearHover() }, { capture: true })
  on(document, "mousemove", hover, { capture: true })
  on(document, "pointerover", hover, { capture: true })
  on(document, "pointerdown", event => { if (mode === "element") { event.preventDefault(); event.stopImmediatePropagation() } }, { capture: true })
  on(document, "click", event => {
    if (mode !== "element" && (mode || !AnnotateInspector.mermaidElement(event.target))) return
    if (event.target.localName === "frameset") return
    if (["iframe", "frame"].includes(event.target.localName)) {
      try { if (event.target.contentDocument) { box.remove(); return } } catch { /* inaccessible frame: explain below */ }
    }
    event.preventDefault(); event.stopImmediatePropagation()
    // A failed pick must never leave the page trapped in interception mode.
    setMode(null, false)
    try { send(AnnotateInspector.capture(event.target)) } catch (error) { send(null, error.message) }
  }, { capture: true })
  on(document, "keydown", event => {
    if (mode === "element" && event.key === "Escape") setMode(null)
    if (mode === "area" || !["Enter", " "].includes(event.key)) return
    const target = AnnotateInspector.mermaidElement(event.target)
    if (!target || target.matches("button")) return // Native buttons dispatch a click.
    event.preventDefault()
    setMode(null, false)
    try { send(AnnotateInspector.capture(target)) } catch (error) { send(null, error.message) }
  })
  const onMessage = (message, _sender, respond) => {
    if (message.action === "annotate-ping") { respond({ ok: true }); return }
    if (message.action === "pick") { setMode(message.mode, false); respond({ ok: true, mode }) }
    if (message.action === "markers") {
      const key = JSON.stringify([message.notes, message.draft, message.focus])
      if (key !== markerKey) {
        if (message.focus && message.focus !== markerFocus) highlighted = null
        markerKey = key; markers = message.notes || []; draftMarker = message.draft; markerFocus = message.focus
        targets.clear()
        draw()
      }
      respond({ ok: true })
    }
    if (message.action === "locate") respond({ states: message.anchors.map(anchor => targetFor(anchor).state) })
    if (message.action === "reveal") {
      const { state, element, ranges } = targetFor(message.anchor)
      if (state !== "located" && state !== "approximate") {
        respond({ ok: false, error: `This target is ${state}. Your feedback is kept.` })
        return
      }
      setMode(null, false)
      const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"
      if (message.anchor.type === "area") {
        const { x, y, width, height } = message.anchor.rect
        window.scrollTo({ left: x + (width - innerWidth) / 2, top: y + (height - innerHeight) / 2, behavior })
        respond({ ok: true }); return
      }
      if (ranges?.length) scrollToPhrase(ranges[0], behavior)
      else element.scrollIntoView({ block: "center", inline: "nearest", behavior })
      showHighlight(message.anchor)
      respond({ ok: true })
    }
  }
  chrome.runtime.onMessage.addListener(onMessage)
  function showHighlight(anchor) {
    highlighted = anchor; draw()
    clearTimeout(highlightTimer)
    highlightTimer = setTimeout(() => { highlighted = null; draw() }, 1600)
  }
  function resolve(anchor) {
    if (anchor.type === "area") return { state: "located" }
    try {
      const matches = document.querySelectorAll(anchor.selector)
      if (matches.length !== 1) return { state: matches.length ? "ambiguous" : "missing" }
      const element = matches[0]
      if (anchor.type === "text") {
        const ranges = AnnotateInspector.phraseRanges(element, anchor)
        return { element, ranges, state: ranges.length ? "located" : "approximate" }
      }
      return AnnotateInspector.text(element).includes(anchor.quote) ? { element, state: "located" } : { state: "changed" }
    } catch { return { state: "invalid selector" } }
  }
  function targetFor(anchor) {
    const key = JSON.stringify([anchor.type, anchor.selector, anchor.quote, anchor.prefix, anchor.suffix])
    // Include room for the 200-note round plus transient draft/locate requests.
    if (targets.size > 256) targets.clear()
    if (!targets.has(key)) targets.set(key, resolve(anchor))
    return targets.get(key)
  }
  function scrollToPhrase(range, behavior) {
    const parent = range.startContainer.parentElement
    parent.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" })
    for (let node = parent; node && node !== document.scrollingElement; node = node.parentElement) {
      const rect = range.getClientRects()[0], box = node.getBoundingClientRect()
      if (!rect) return
      if (rect.top < box.top || rect.bottom > box.bottom) node.scrollTop += rect.top - box.top - node.clientHeight / 2
      if (rect.left < box.left || rect.right > box.right) node.scrollLeft += rect.left - box.left - node.clientWidth / 2
    }
    const rect = range.getClientRects()[0]
    if (rect) window.scrollBy({ top: rect.top + rect.height / 2 - innerHeight / 2,
      left: rect.left < 0 || rect.right > innerWidth ? rect.left - innerWidth / 2 : 0, behavior })
  }
  function drawHighlight(anchor) {
    fragments.replaceChildren()
    if (!anchor) { highlight.remove(); return }
    const { element, ranges, state } = targetFor(anchor)
    if (ranges?.length) {
      highlight.remove()
      for (const range of ranges) for (const rect of range.getClientRects()) {
        const fragment = document.createElement("div"); fragment.className = "box phrase"
        paint(fragment, rect); fragments.append(fragment)
      }
    } else if (element) {
      highlight.classList.toggle("approximate", state === "approximate")
      paint(highlight, element.getBoundingClientRect())
      if (!highlight.isConnected) root.append(highlight)
    } else highlight.remove()
  }
  function drawAreaMarkers() {
    const draws = []
    for (const [index, marker] of [...markers, ...(draftMarker ? [draftMarker] : [])].entries()) {
      if (marker.anchor?.type !== "area") continue
      const isDraft = marker === draftMarker
      const selected = marker.id && (markerFocus ? marker.id === markerFocus : isDraft)
      const rect = areaDrag?.adjustable && areaDrag.marker.id === marker.id ? adjustRect(areaDrag) : marker.anchor.rect
      const mark = document.createElement("div")
      mark.className = `box area area-mark${selected ? " is-active" : ""}`
      if (marker.id) mark.dataset.markerId = marker.id
      paint(mark, areaRect({ rect }))
      if (selected) {
        for (const side of directions) {
          const handle = document.createElement("span"); handle.className = "handle"; handle.dataset.handle = side
          handle.style.cssText = `left:${side.includes("w") ? "0" : side.includes("e") ? "100%" : "50%"};top:${side.includes("n") ? "0" : side.includes("s") ? "100%" : "50%"};cursor:${side}-resize`
          mark.append(handle)
        }
      } else if (marker.id) {
        for (const side of ["n", "e", "s", "w"]) {
          const edge = document.createElement("span"); edge.className = "edge"; edge.dataset.side = side; mark.append(edge)
        }
      }
      if (!isDraft) {
        const pin = document.createElement("span"); pin.className = "pin"; pin.textContent = String(marker.number ?? index + 1)
        mark.append(pin)
      }
      draws.push(mark)
    }
    areaLayer.replaceChildren(...draws)
  }
  function footnotePosition(rects, width, height, occupied) {
    const visible = rects.filter(r => r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight)
    if (!visible.length) return
    const first = visible[0], last = visible.at(-1)
    // Try the superscript at the end, then the leading side. If both are
    // crowded, move vertically rather than covering a neighboring annotation.
    const sides = [[last.right + 1, last], [first.left - width - 1, first]]
    // A fully annotated line can still have room in its margin.
    let leftEdge = last.left, rightEdge = last.right
    for (const rect of occupied) {
      if (rect.bottom <= last.top - height || rect.top >= last.bottom) continue
      leftEdge = Math.min(leftEdge, rect.left); rightEdge = Math.max(rightEdge, rect.right)
    }
    sides.push([rightEdge + 1, last], [leftEdge - width - 1, last])
    for (let step = 0; step <= Math.ceil(innerHeight / height); step++) {
      for (const [x, line] of sides) {
        if (!step && (x < 0 || x + width > innerWidth)) continue
        const left = Math.max(0, Math.min(innerWidth - width, x))
        for (const dy of step ? [-step * height, step * height] : [0]) {
          const top = Math.max(0, Math.min(innerHeight - height, line.top - height + 2 + dy))
          const box = new DOMRect(left, top, width, height)
          if (!occupied.some(r => box.left < r.right && box.right > r.left && box.top < r.bottom && box.bottom > r.top)) return box
        }
      }
    }
  }
  function draw() {
    syncLayer()
    drawArea()
    drawAreaMarkers()
    const focused = markerFocus && markers.find(note => note.id === markerFocus)?.anchor
    drawHighlight(highlighted || (focused?.type === "text" && focused))
    for (const child of [...root.children]) if (child.classList.contains("pin")) child.remove()
    const phrases = markers.map(note => note.anchor?.type === "text"
      ? targetFor(note.anchor).ranges?.flatMap(range => [...range.getClientRects()]).filter(rect => rect.width && rect.height) : null)
    const occupied = phrases.flat().filter(Boolean)
    for (const [index, note] of markers.entries()) {
      if (!note.anchor || note.anchor.type === "area") continue
      const { element, state, ranges } = targetFor(note.anchor)
      if (!element) continue
      const pin = document.createElement("span"); pin.className = "pin"; pin.textContent = String(note.number ?? index + 1)
      if (ranges?.length) {
        pin.classList.add("footnote"); pin.dataset.index = index; root.append(pin)
        const size = pin.getBoundingClientRect()
        const position = footnotePosition(phrases[index], size.width, size.height, occupied)
        if (!position) { pin.remove(); continue }
        pin.style.left = `${position.left}px`; pin.style.top = `${position.top}px`
        occupied.push(position)
        continue
      }
      const rect = element.getBoundingClientRect()
      let x = rect.left - 10, y = rect.top - 10
      if (note.anchor.type === "text") {
        if (rect.right < 0 || rect.bottom < 0 || rect.left >= innerWidth || rect.top >= innerHeight) continue
        x = Math.max(0, Math.min(innerWidth - 30, x)); y = Math.max(0, Math.min(innerHeight - 30, y))
        if (state === "approximate") { pin.classList.add("approximate"); pin.textContent = `≈${pin.textContent}` }
      }
      pin.style.cssText = `left:${x}px;top:${y}px`; root.append(pin)
    }
  }
  function viewportChanged() { draw(); refreshHover() }
  on(document, "scroll", viewportChanged, { capture: true, passive: true })
  on(window, "resize", () => { targets.clear(); viewportChanged() })
  let redrawTimer
  const observer = new MutationObserver(records => {
    targets.clear()
    const structureChanged = records.some(record => record.type !== "attributes" || record.attributeName === "open")
    if (!structureChanged && !markers.some(note => note.anchor?.type === "text") && highlighted?.type !== "text") return
    // showModal/close mutate `open`; observe it as well as removed dialogs.
    // Force a raise even if a dialog closes and reopens in one mutation batch.
    syncLayer(records.some(record => record.attributeName === "open" && record.target.localName === "dialog"))
    if (structureChanged) refreshHover()
    if (!redrawTimer) redrawTimer = setTimeout(() => { redrawTimer = null; draw() }, 160)
  })
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true })
  on(document, "load", event => {
    if (["iframe", "frame"].includes(event.target.localName)) chrome.runtime.sendMessage({ action: "frames-changed" }).catch(() => {})
  }, { capture: true })
  const routeTimer = setInterval(() => {
    if (!active) { observer.disconnect(); return }
    if (url !== location.href) {
      url = location.href; setMode(null, false); cancelAdjust(false); markers = []; targets.clear(); highlighted = draftMarker = markerFocus = markerKey = null; draw(); send()
    }
  }, 700)
  function dispose() {
    if (!active) return
    active = false; setMode(null, false); cancelAdjust(false); listeners.abort(); clearInterval(routeTimer); clearTimeout(timer); clearTimeout(redrawTimer); clearTimeout(highlightTimer); observer.disconnect(); host.remove()
    try { chrome.runtime.onMessage.removeListener(onMessage) } catch { /* previous extension context may already be invalidated */ }
    delete globalThis.__opencodeAnnotate
  }
  globalThis.__opencodeAnnotate = { dispose, version: 14 }
  send(null, null, true, true)
})();
