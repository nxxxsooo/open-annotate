import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { usePlugin, type MountedSession, type PanelProps } from "@opencode/plugin/gui"
import type { definition, Note, Review } from "./definition"
import { createDocumentMap } from "./dom.mjs"
import { describe, elementsOf, targetAt } from "./diagram.mjs"
import { addNote, editNote, exported, glyph, markSent, ordered, pending, presetFor, presets, removeNote, title } from "./notes.mjs"
import { annotationCount, feedbackInput, feedbackSubject, whatSkills } from "../delivery.mjs"
import { reviewRPC } from "../review-rpc.mjs"

interface Pending {
  start: number
  end: number
  target?: number
  label?: string
  x: number
  top: number
  bottom: number
}

// One set of named highlights per window; each review adds and removes its own ranges.
const highlights = new Map<string, Highlight>()
function highlight(name: string) {
  let entry = highlights.get(name)
  if (!entry) {
    entry = new Highlight()
    if (name === "oa-active" || name === "oa-pending") entry.priority = 1
    highlights.set(name, entry)
    CSS.highlights.set(name, entry)
  }
  return entry
}

export const rpcMessage = (error: any) => error?.data?.message ?? error?.message ?? String(error)

export function ReviewPanel(props: PanelProps) {
  const ctx = usePlugin<typeof definition>()
  const store = () => ctx.stores.reviews(props.session)
  const current = createMemo(() => {
    const review = store().value?.reviews.find(review => review.id === props.tab.id)
    return review && { review, session: props.session }
  }, undefined, { equals: (a, b) => a?.review.id === b?.review.id && a?.session.key === b?.session.key })
  return (
    <Show when={current()} keyed fallback={<Show when={store().ready()}><div class="oa-missing">{ctx.t("missing")}</div></Show>}>
      {item => <ReviewBody review={item.review as Review} session={item.session} />}
    </Show>
  )
}

// The same reviewer as a floating dialog: `q` sends the pending notes and closes it.
export function ReviewDialog(props: { id: string; session: MountedSession; close(): void; dock(): void }) {
  const ctx = usePlugin<typeof definition>()
  const review = createMemo(() => ctx.stores.reviews(props.session).value?.reviews.find(review => review.id === props.id) as Review | undefined,
    undefined, { equals: (a, b) => a?.id === b?.id })
  return (
    <Show when={review()} keyed>
      {item => (
        <ctx.ui.Dialog title={title(item)} size="x-large">
          <div class="oa-dialog">
            <ReviewBody review={item} session={props.session} close={props.close} dock={props.dock} />
          </div>
        </ctx.ui.Dialog>
      )}
    </Show>
  )
}

function ReviewBody(props: { review: Review; session: MountedSession; close?: () => void; dock?: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  // The review belongs to this session for its whole life; a later route never retargets it.
  const session = props.session
  const id = props.review.id
  const text = props.review.text
  const store = ctx.stores.reviews(session)
  const update = (change: (review: Review) => void) => store.update(draft => {
    const review = draft.reviews.find(review => review.id === id)
    if (review) change(review as Review)
  })
  const rpc = () => session.server.client.rpc(reviewRPC as any) as any

  let root!: HTMLDivElement, scroller!: HTMLDivElement, doc!: HTMLDivElement
  let map: ReturnType<typeof createDocumentMap> | undefined
  const [version, setVersion] = createSignal(0)
  const [targets, setTargets] = createSignal<any[]>([])
  const [selected, setSelected] = createSignal<Pending>()
  const [composing, setComposing] = createSignal(false)
  const [editing, setEditing] = createSignal<string>()
  const [active, setActive] = createSignal<string>()
  const [sending, setSending] = createSignal(false)
  const notes = createMemo(() => ordered(props.review.notes) as Note[])
  const unsent = createMemo(() => pending(props.review.notes) as Note[])
  const markdown = () => (doc.querySelector("[data-component='markdown']") as HTMLElement | null) ?? doc

  const rebuild = () => {
    map = createDocumentMap(markdown(), text)
    setVersion(value => value + 1)
  }
  onMount(() => {
    let frame = 0
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(rebuild)
    })
    observer.observe(doc, { childList: true, subtree: true, characterData: true })
    rebuild()
    if (props.close) root.focus({ preventScroll: true })
    // A drag that starts in the document may end anywhere; other clicks never reselect.
    let dragging = false
    const press = () => { dragging = true }
    const release = () => {
      if (dragging) capture()
      dragging = false
    }
    doc.addEventListener("mousedown", press)
    document.addEventListener("mouseup", release)
    onCleanup(() => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      document.removeEventListener("mouseup", release)
    })
    if (/^[\s>]*(```|~~~)\s*mermaid\b/m.test(text)) {
      void rpc().targets({ text }, { signal: ctx.signal }).then(
        (result: any) => setTargets(result.targets),
        (error: any) => ctx.toast.show({ variant: "error", title: ctx.t("title"), description: rpcMessage(error) }),
      )
    }
  })

  // Paint notes without touching the host's Markdown: text through CSS highlights,
  // diagram targets through a data attribute on the element that drew them.
  let owned: [string, Range][] = []
  let marked: Element[] = []
  const unpaint = () => {
    for (const [name, range] of owned) highlights.get(name)?.delete(range)
    for (const element of marked) {
      element.removeAttribute("data-oa-note")
      element.removeAttribute("data-oa-pending")
    }
    owned = []
    marked = []
  }
  const paintText = (name: string, start: number, end: number) => {
    for (const range of map?.ranges(start, end) ?? []) {
      highlight(name).add(range)
      owned.push([name, range])
    }
  }
  const paintTarget = (index: number, attribute: string, value: string) => {
    const target = targets()[index]
    if (!target) return
    for (const element of elementsOf(markdown(), target, targets())) {
      element.setAttribute(attribute, value)
      marked.push(element)
    }
  }
  createEffect(() => {
    version()
    unpaint()
    for (const note of notes()) {
      if (note.target !== undefined) paintTarget(note.target, "data-oa-note", note.kind)
      else paintText(note.id === active() ? "oa-active" : note.sent ? "oa-sent" : note.kind === "looks_good" ? "oa-good" : `oa-${note.kind}`, note.start, note.end)
    }
    const pick = selected()
    if (pick?.target !== undefined) paintTarget(pick.target, "data-oa-pending", "")
    else if (pick) paintText("oa-pending", pick.start, pick.end)
  })
  onCleanup(unpaint)

  const place = (rects: { left: number; top: number; bottom: number }[]): Pick<Pending, "x" | "top" | "bottom"> => {
    const frame = scroller.getBoundingClientRect()
    const first = rects[0], last = rects.at(-1)!
    return {
      x: first.left - frame.left + scroller.scrollLeft,
      top: first.top - frame.top + scroller.scrollTop,
      bottom: last.bottom - frame.top + scroller.scrollTop,
    }
  }
  const dismiss = () => {
    setSelected(undefined)
    setComposing(false)
  }
  function capture() {
    if (composing()) return
    const selection = document.getSelection()
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return
    const range = selection.getRangeAt(0)
    if (!range.intersectsNode(doc)) return
    const source = map?.sourceRange(range)
    const rects = [...range.getClientRects()].filter(rect => rect.width > 0)
    if (!source || !rects.length) {
      if (selection.toString().trim() && doc.contains(range.commonAncestorContainer)) ctx.toast.show({ title: ctx.t("notes.unmapped") })
      return setSelected(undefined)
    }
    setSelected({ ...source, ...place(rects) })
  }
  const click = (event: MouseEvent) => {
    if (composing()) return
    const hit = targetAt(markdown(), event, targets())
    if (hit) {
      document.getSelection()?.removeAllRanges()
      setSelected({ start: hit.target.start, end: hit.target.end, target: hit.target.index, label: describe(hit.target), ...place([hit.element.getBoundingClientRect()]) })
      return
    }
    if (!document.getSelection()?.isCollapsed) return
    setSelected(undefined)
    const caret = document.caretPositionFromPoint?.(event.clientX, event.clientY)
    const legacy = caret ? undefined : document.caretRangeFromPoint?.(event.clientX, event.clientY)
    const node = caret?.offsetNode ?? legacy?.startContainer
    const offset = node && map ? map.sourceOffset(node, caret?.offset ?? legacy!.startOffset) : -1
    const note = offset < 0 ? undefined : notes().find(note => note.target === undefined && note.start <= offset && offset < note.end)
    setActive(note?.id)
    if (note) root.querySelector(`[data-note="${note.id}"]`)?.scrollIntoView({ block: "nearest" })
  }

  const save = (kind: string, body: string) => {
    const pick = selected()
    if (!pick) return
    const note = {
      id: crypto.randomUUID(), start: pick.start, end: pick.end, kind, body, created: Date.now(),
      ...(pick.target === undefined ? {} : { target: pick.target, label: pick.label }),
    }
    update(review => addNote(review, note))
    document.getSelection()?.removeAllRanges()
    dismiss()
    setActive(note.id)
    root.focus({ preventScroll: true })
  }
  const apply = (preset: (typeof presets)[number]) => {
    const pick = selected()
    if (!pick) return
    if (preset.id === "copy") {
      const source = text.slice(pick.start, pick.end)
      void ctx.system.copy(source).then(() => ctx.toast.show({ title: ctx.t("copied", { count: [...source].length }) }), failed)
    } else if (preset.id === "comment") setComposing(true)
    else save(preset.kind!, preset.body!)
  }
  const finish = () => {
    if (!unsent().length) return props.close!()
    void send().then(sent => sent && props.close!())
  }
  const keydown = (event: KeyboardEvent) => {
    if ((event.target as HTMLElement).closest("textarea, input, button")) return
    if (props.close && !composing() && event.key === "q" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.isComposing) {
      event.preventDefault()
      event.stopPropagation()
      return finish()
    }
    if (!selected()) return
    if (event.key === "Escape") {
      document.getSelection()?.removeAllRanges()
      dismiss()
    } else {
      const preset = presetFor(event)
      if (!preset) return
      apply(preset)
    }
    event.preventDefault()
    event.stopPropagation()
  }

  const reveal = (note: Note) => {
    setActive(note.id)
    const element = note.target === undefined
      ? map?.ranges(note.start, note.end)[0]?.startContainer.parentElement
      : elementsOf(markdown(), targets()[note.target], targets())[0]
    element?.scrollIntoView({ block: "center", behavior: "smooth" })
  }
  const lines = (note: Note) => {
    const line = (offset: number) => text.slice(0, offset).split("\n").length
    const from = line(note.start), to = line(Math.max(note.start, note.end - 1))
    return from === to ? ctx.t("notes.line", { line: from }) : ctx.t("notes.lines", { from, to })
  }

  // The reviewer formats the notes, so the text matches what the terminal sends.
  const compose = async (list: Note[]) => {
    const { feedback } = await rpc().feedback({ snapshot: props.review.snapshot, text, notes: exported(list) }, { signal: ctx.signal })
    return { feedback: feedback as string, text: `${feedbackSubject({ ...props.review.source, text })}\n\n${feedback}` }
  }
  const failed = (error: unknown) => ctx.toast.show({
    variant: "error", title: ctx.t("title"), duration: 15000,
    description: ctx.t("send.failed", { message: (error as any)?.type === "rpc.unavailable" ? ctx.t("notice.server") : rpcMessage(error) }),
  })
  const send = async () => {
    const list = unsent()
    if (!list.length || sending()) return false
    const sent = list.map(note => ({ id: note.id, body: note.body }))
    setSending(true)
    try {
      const client = session.server.client as any
      const composed = await compose(list)
      const skills = await whatSkills(client, ctx.options.whatSkill, composed.feedback, session.id, ctx.signal)
      await client.session.prompt(feedbackInput({
        sessionID: session.id, id: `msg_${crypto.randomUUID().replaceAll("-", "")}`, text: composed.text,
        ...(skills.length ? { skills } : {}),
      }))
      update(review => markSent(review, sent))
      setActive(undefined)
      ctx.toast.show({ variant: "success", title: ctx.t("title"), description: ctx.plural("send.done", annotationCount(composed.feedback)) })
      return true
    } catch (error) {
      failed(error)
      return false
    } finally {
      setSending(false)
    }
  }
  const copy = () => void compose(unsent().length ? unsent() : notes())
    .then(composed => ctx.system.copy(composed.text))
    .then(() => ctx.toast.show({ title: ctx.t("menu.copied") }), failed)

  const label = () => {
    const source = props.review.source
    if (source.filePath) {
      const base = `${session.directory}/`
      return source.filePath.startsWith(base) ? source.filePath.slice(base.length) : source.filePath
    }
    return ctx.t(source.selection ? "source.selection" : source.progress ? "source.progress" : "source.reply")
  }

  function Editor(editor: { value: string; submit(body: string, send: boolean): void; cancel(): void }) {
    let area!: HTMLTextAreaElement
    onMount(() => {
      area.focus()
      area.setSelectionRange(area.value.length, area.value.length)
    })
    const submit = (send: boolean) => (area.value.trim() ? editor.submit(area.value.trim(), send) : editor.cancel())
    return (
      <div class="oa-editor" onMouseDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
        <textarea
          ref={area}
          value={editor.value}
          placeholder={ctx.t("editor.placeholder")}
          aria-label={ctx.t("editor.placeholder")}
          onKeyDown={event => {
            event.stopPropagation()
            if (event.isComposing || event.keyCode === 229) return
            if (event.key === "Escape") editor.cancel()
            else if (event.key === "Enter" && !event.shiftKey && !event.altKey) submit(event.metaKey || event.ctrlKey)
            else if (event.key.toLowerCase() === "s" && (event.metaKey || event.ctrlKey)) submit(true)
            else return
            event.preventDefault()
          }}
        />
        <div class="oa-editor-row">
          <ui.Button size="small" variant="ghost" onClick={editor.cancel}>{ctx.t("editor.cancel")}</ui.Button>
          <ui.Button size="small" variant="contrast" onClick={() => submit(false)}>{ctx.t("editor.save")}</ui.Button>
        </div>
      </div>
    )
  }

  const names: Record<string, string> = {
    good: "preset.good", comment: "preset.comment", done: "preset.done", get: "preset.get",
    what: "preset.what", delete: "preset.delete", copy: "preset.copy",
  }
  // Above the selection's first line, or below its last when the top edge is too close.
  const floating = (pick: Pending) => {
    const above = pick.top - scroller.scrollTop > 44
    return {
      left: `${Math.max(8, Math.min(pick.x, scroller.clientWidth - (composing() ? 360 : 268)))}px`,
      top: `${above ? pick.top - 6 : pick.bottom + 6}px`,
      transform: above ? "translateY(-100%)" : "none",
    }
  }

  return (
    <div class="oa-review" data-annotate-review={id} tabindex="-1" ref={root} onKeyDown={keydown}>
      <div class="oa-header">
        <div class="oa-source">
          <ui.Icon name={props.review.source.filePath ? "file-document" : "speech-bubble"} size="small" />
          <span title={props.review.source.filePath ?? label()}>{label()}</span>
        </div>
        <div class="oa-actions">
          <Show when={props.dock}>
            <span class="oa-dock">
              <ui.IconButton icon="layout-right" size="small" variant="ghost-muted" label={ctx.t("dock")} onClick={() => props.dock!()} />
            </span>
          </Show>
          <ui.Tooltip value={ctx.t(props.close ? "send.finish" : "send")} keys={props.close ? ["Q"] : []}>
            <ui.Button
              size="small" variant={unsent().length ? "contrast" : "neutral"} busy={sending()}
              disabled={!unsent().length} onClick={() => props.close ? finish() : void send()}
            >
              {unsent().length ? ctx.t("send.count", { count: unsent().length }) : ctx.t("send")}
            </ui.Button>
          </ui.Tooltip>
          <ui.Menu
            label={ctx.t("menu")} icon="outline-dots" placement="bottom-end" disabled={!notes().length}
            items={[
              { label: ctx.t("menu.copy"), icon: "copy", onSelect: copy },
              { type: "separator" },
              { label: ctx.t("menu.clear"), icon: "outline-trash", onSelect: () => update(review => { (review.notes as Note[]).length = 0 }) },
            ]}
          />
        </div>
      </div>
      <div class="oa-body">
        <div class="oa-scroller" ref={scroller}>
          <div class="oa-doc" ref={doc} onClick={click}>
            <ui.Markdown text={text} />
          </div>
          <Show when={selected()}>
            {pick => (
              <div class="oa-float" data-annotate-toolbar style={floating(pick())} onMouseDown={event => event.preventDefault()}>
                <Show
                  when={composing()}
                  fallback={
                    <For each={presets}>
                      {preset => (
                        <>
                          <Show when={preset.id === "what"}><span class="oa-sep" /></Show>
                          <ui.Tooltip value={ctx.t(names[preset.id])} keys={[preset.key === "Enter" ? "↵" : preset.key.toUpperCase()]}>
                            <button
                              type="button" class="oa-preset" data-preset={preset.id} aria-label={ctx.t(names[preset.id])}
                              onClick={event => { event.stopPropagation(); apply(preset) }}
                            >
                              {preset.glyph}
                            </button>
                          </ui.Tooltip>
                        </>
                      )}
                    </For>
                  }
                >
                  <Editor
                    value=""
                    cancel={() => { setComposing(false); root.focus({ preventScroll: true }) }}
                    submit={(body, deliver) => { save("comment", body); if (deliver) void send() }}
                  />
                </Show>
              </div>
            )}
          </Show>
        </div>
        <div class="oa-rail" role="list" aria-label={ctx.t("notes.title")}>
          <div class="oa-rail-title"><span>{ctx.t("notes.title")}</span><span>{notes().length || ""}</span></div>
          <Show when={notes().length} fallback={<div class="oa-empty">{ctx.t("notes.empty")}</div>}>
            <For each={notes()}>
              {(note, index) => (
                <div
                  class="oa-note" role="listitem" data-note={note.id} data-kind={note.kind}
                  data-active={note.id === active() ? "" : undefined} data-sent={note.sent ? "" : undefined}
                  onClick={() => reveal(note)}
                >
                  <span class="oa-note-mark"><b>{index() + 1}</b><span>{glyph(note)}</span></span>
                  <span class="oa-note-quote">{note.label ?? text.slice(note.start, note.end)}</span>
                  <span class="oa-note-tools" onClick={event => event.stopPropagation()}>
                    <ui.IconButton icon="pencil-line" size="small" variant="ghost-muted" label={ctx.t("notes.edit")} onClick={() => setEditing(note.id)} />
                    <ui.IconButton icon="outline-trash" size="small" variant="ghost-muted" label={ctx.t("notes.remove")} onClick={() => update(review => removeNote(review, note.id))} />
                  </span>
                  <Show
                    when={editing() === note.id}
                    fallback={<Show when={note.body}><span class="oa-note-body">{note.body}</span></Show>}
                  >
                    <Editor
                      value={note.body}
                      cancel={() => setEditing(undefined)}
                      submit={(body, deliver) => {
                        update(review => editNote(review, note.id, body))
                        setEditing(undefined)
                        if (deliver) void send()
                      }}
                    />
                  </Show>
                  <span class="oa-note-meta">{lines(note)}{note.sent ? ` · ${ctx.t("notes.sent")}` : ""}</span>
                </div>
              )}
            </For>
          </Show>
        </div>
      </div>
    </div>
  )
}
