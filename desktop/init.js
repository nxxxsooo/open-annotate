// OpenCode Desktop reviewer. The document reads as rendered Markdown, one block per row;
// pressing a block opens its source in place, where a selection (or the whole block, or
// a diagram element) takes a preset. Notes persist per session until they are sent.
// The window has no file or process access: documents, diagram targets and feedback text
// come from the annotate.review RPC in review-server.mjs.
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const review = require("./lib/review")
const shared = require("./lib/shared")
const { createClient } = require("./lib/client")

const RPC = "annotate.review"
const DIALOG = "review"
const NOTES_WIDTH = 320
const SOURCE_KEYS = ["a", "c", "Enter", "g", "w", "d", "y", "q", "Escape"]

module.exports = plugin.defineWindow((ctx) => {
  const { Server, Sessions, Dialog, Toast, Store, System, I18n } = ctx.services
  const t = (key, args) => I18n.T(key, args)
  /** @type {SessionStoreValue<{ reviews: any[] }>} */
  const stored = Store.SessionValue("reviews", { reviews: [] })
  const changed = ctx.CreateSignal()
  const sourceEditor = ctx.CreateEditor()
  const commentEditor = ctx.CreateEditor()
  const message = (error) => error instanceof Error ? error.message : String(error)
  const notice = (key, error = false) => Toast.Show({ title: t("title"), description: t(key), variant: error ? "error" : "default" })

  /**
   * @typedef {{ session: any, id: any, blocks: any[], targets: any[], expanded: number | undefined, target: number | undefined,
   *   compose: any, active: string | undefined, scrollTo: number | undefined, sending: boolean }} State
   */
  // The open review: its session and id; the record itself lives in the store.
  let st = fresh()
  /** @returns {State} */
  function fresh(session = undefined, id = undefined) {
    return {
      session, id, blocks: [], targets: [], expanded: undefined, target: undefined,
      compose: undefined, active: undefined, scrollTo: undefined, sending: false,
    }
  }
  function touch() { changed.Fire() }

  const options = (session) => ({ server: session.serverId, directory: session.directory })
  const clientFor = (session) => createClient((method, path, body) => Server.RequestAsync(method, path, body, options(session)))
  async function rpc(session, method, input) {
    const res = await Server.RpcAsync(RPC, method, input, options(session))
    const output = res.ok ? res.json?.output : undefined
    if (output && typeof output === "object") return output
    const body = res.json
    if (body?.type === "rpc.unavailable") throw new Error(t("notice.server"))
    throw new Error(body?.message ?? body?.data?.message ?? res.error ?? `HTTP ${res.status}`)
  }

  const reviews = (sessionId) => stored.Get(sessionId).reviews
  const current = () => st.session && st.id ? reviews(st.session.id).find((item) => item.id === st.id) : undefined
  function update(change) {
    const sessionId = st.session.id
    const list = JSON.parse(JSON.stringify(reviews(sessionId)))
    const record = list.find((item) => item.id === st.id)
    if (!record) return
    change(record)
    stored.Set(sessionId, { reviews: list })
    touch()
  }

  // Opening the same reply or document version again restores its notes.
  function open(session, source) {
    const key = review.sourceKey(source)
    let list = reviews(session.id)
    let record = list.find((item) => item.key === key)
    if (!record) {
      record = review.createReview(source, { id: System.RandomId(), now: System.Now() })
      list = review.prune([...list, record], [record.id])
      stored.Set(session.id, { reviews: list })
    }
    st = fresh(session, record.id)
    st.blocks = review.blocks(record.text)
    Dialog.Open(DIALOG)
    touch()
    if (st.blocks.some((block) => block.kind === "mermaid")) {
      const mine = st
      rpc(session, "targets", { text: record.text }).then(({ targets }) => {
        if (st !== mine) return
        st.targets = targets
        touch()
      }, (error) => Toast.Show({ title: t("title"), description: message(error), variant: "error" }))
    }
  }

  function routed() {
    const session = Sessions.Routed()
    if (!session) notice("notice.session")
    return session
  }

  async function annotate(input) {
    const session = routed()
    if (!session) return
    const argument = (input ?? "").trim()
    if (/^\d+$/.test(argument)) return notice("notice.numbered")
    if (/^https?:\/\//i.test(argument) || /\.html?$/i.test(argument)) return notice("notice.web")
    try {
      if (argument) return open(session, await rpc(session, "document", { directory: session.directory, path: argument }))
      const reply = await shared.latestReply(clientFor(session), session.id, task.signal)
      if (!reply) return notice("notice.reply")
      open(session, reply)
    } catch (error) {
      Toast.Show({ title: t("title"), description: message(error), variant: "error" })
    }
  }

  async function pickFile(input) {
    const session = routed()
    if (!session) return
    try {
      const found = await shared.findFiles(clientFor(session), session.directory, (input ?? "").trim(), task.signal)
      const directory = found.location?.directory ?? session.directory
      const { files } = await rpc(session, "eligible", { directory, paths: found.data.map((entry) => entry.path) })
      if (!files.length) return notice("notice.files")
      const value = await Dialog.SelectAsync({
        title: t("file.title"),
        options: files.map((file) => ({ value: file.value, label: file.path })),
      })
      if (value) open(session, await rpc(session, "document", { directory, path: value }))
    } catch (error) {
      Toast.Show({ title: t("title"), description: message(error), variant: "error" })
    }
  }

  async function pickText() {
    const session = routed()
    if (!session) return
    try {
      const texts = await shared.recentTexts(clientFor(session), session.id, task.signal, 30)
      if (!texts.length) return notice("notice.text")
      const value = await Dialog.SelectAsync({
        title: t("pick.title"),
        options: texts.map((text) => ({
          value: text.id, label: shared.preview(text.text, 90),
          description: `${t(text.progress ? "pick.progress" : "pick.reply")} · ${I18n.Date(text.created, "monthDayTime")}`,
        })),
      })
      const text = texts.find((item) => item.id === value)
      if (text) open(session, text)
    } catch (error) {
      Toast.Show({ title: t("title"), description: message(error), variant: "error" })
    }
  }

  // The timeline's message menu replaces the old last-selection command: it names the message.
  async function annotateMessage(messageId, context) {
    const session = context?.sessionId ? Sessions.Get(context.sessionId) : Sessions.Routed()
    if (!session) return notice("notice.session")
    try {
      const texts = await shared.recentTexts(clientFor(session), session.id, task.signal, 200)
      const text = texts.find((item) => item.id === messageId)
      if (text) return open(session, text)
      if (context?.text?.trim()) return open(session, { text: context.text, selection: true })
      notice("notice.text")
    } catch (error) {
      Toast.Show({ title: t("title"), description: message(error), variant: "error" })
    }
  }

  // Editing --------------------------------------------------------------------------------

  function expand(index) {
    const block = st.blocks[index]
    if (!block) return
    st.expanded = index
    st.target = undefined
    st.compose = undefined
    sourceEditor.SetText(block.text)
    touch()
    task.defer(() => sourceEditor.Focus())
  }

  function collapse() {
    st.expanded = undefined
    st.target = undefined
    st.compose = undefined
    touch()
  }

  // The range a preset applies to: the selected diagram element, the source selection, or the block.
  function selection() {
    const block = st.expanded === undefined ? undefined : st.blocks[st.expanded]
    if (!block) return
    if (st.target !== undefined) return { target: st.target }
    const raw = sourceEditor.SelectionUtf16()
    const start = Math.min(raw.start, raw.stop), end = Math.max(raw.start, raw.stop)
    const range = review.range(block, end > start ? { start, end } : undefined)
    return range.end > range.start ? range : undefined
  }

  function quoted(record, note) {
    if (note.target !== undefined) {
      const target = st.targets[note.target]
      return target ? `${target.kind} ${target.label || target.id || ""}`.trim() : `#${note.target}`
    }
    return record.text.slice(note.start, note.end)
  }

  function save(spot, kind, body) {
    const id = System.RandomId()
    update((record) => review.addNote(record, { id, ...spot, kind, body, created: System.Now() }))
    st.active = id
    st.target = undefined
    touch()
  }

  function preset(item) {
    const record = current()
    const spot = selection()
    if (!record || !spot) return
    if (!item.kind) {
      const text = quoted(record, spot)
      System.CopyText(text)
      return Toast.Show({ title: t("copied", { count: text.length }) })
    }
    if (item.id === "comment") {
      st.compose = { spot }
      commentEditor.SetText("")
      touch()
      return task.defer(() => commentEditor.Focus())
    }
    save(spot, item.kind, item.body)
  }

  function editNote(note) {
    const record = current()
    if (!record) return
    const index = note.target === undefined
      ? st.blocks.findIndex((block) => note.start >= block.start && note.start < block.end)
      : st.blocks.findIndex((block) => st.targets[note.target] && st.targets[note.target].start >= block.start && st.targets[note.target].start < block.end)
    if (index >= 0 && st.expanded !== index) expand(index)
    st.compose = { note: note.id }
    st.active = note.id
    commentEditor.SetText(note.body)
    touch()
    task.defer(() => commentEditor.Focus())
  }

  function submitComment(andSend = false) {
    const compose = st.compose
    if (!compose) return
    const body = commentEditor.Text().trimEnd()
    if (compose.note) update((record) => review.editNote(record, compose.note, body))
    else if (body.trim()) save(compose.spot, "comment", body)
    st.compose = undefined
    touch()
    if (andSend) void send(true)
    else task.defer(() => sourceEditor.Focus())
  }

  function focusNote(note) {
    st.active = note.id
    const index = note.target === undefined
      ? st.blocks.findIndex((block) => note.start < block.end && note.end > block.start)
      : st.blocks.findIndex((block) => st.targets[note.target] && st.targets[note.target].start >= block.start && st.targets[note.target].start < block.end)
    if (index >= 0) st.scrollTo = index
    touch()
  }

  // Sending ---------------------------------------------------------------------------------

  async function compose(record, notes) {
    const { feedback } = await rpc(st.session, "feedback", { snapshot: record.snapshot, text: record.text, notes: review.exported(notes) })
    return { feedback, text: `${shared.feedbackSubject({ ...record.source, text: record.text })}\n\n${feedback}` }
  }

  async function send(close = false) {
    const record = current()
    if (!record || st.sending) return
    const list = review.pending(record.notes)
    if (!list.length) {
      if (close) finish()
      return notice("send.none")
    }
    const sent = list.map((note) => ({ id: note.id, body: note.body }))
    const session = st.session
    st.sending = true
    touch()
    try {
      const client = clientFor(session)
      const composed = await compose(record, list)
      const skills = await shared.whatSkills(client, ctx.options.whatSkill, composed.feedback, session.id, task.signal)
      await client.session.prompt(shared.feedbackInput({
        sessionID: session.id, id: `msg_${System.RandomId().replaceAll("-", "")}`, text: composed.text,
        ...(skills.length ? { skills } : {}),
      }))
      update((item) => review.markSent(item, sent))
      const count = shared.annotationCount(composed.feedback)
      Toast.Show({ title: t("title"), description: t("send.done", { count }), variant: "success" })
      if (close) finish()
    } catch (error) {
      Toast.Show({ title: t("title"), description: t("send.failed", { message: message(error) }), variant: "error", duration: 15000 })
    } finally {
      st.sending = false
      touch()
    }
  }

  async function copyFeedback() {
    const record = current()
    if (!record || !record.notes.length) return
    try {
      const list = review.pending(record.notes)
      const composed = await compose(record, list.length ? list : review.ordered(record.notes))
      System.CopyText(composed.text)
      Toast.Show({ title: t("menu.copied") })
    } catch (error) {
      Toast.Show({ title: t("title"), description: message(error), variant: "error" })
    }
  }

  function finish() {
    st = fresh()
    Dialog.Close()
  }

  sourceEditor.KeyPressed.Connect((key) => {
    if (st.expanded === undefined) return
    if (key === "Escape") return collapse()
    if (key === "q") return void send(true)
    const item = review.presetForKey(key)
    if (item) preset(item)
  })
  commentEditor.KeyPressed.Connect((key) => {
    if (key === "Escape") {
      st.compose = undefined
      touch()
      task.defer(() => sourceEditor.Focus())
    } else if (key === "Enter") submitComment()
    else if (key === "Mod+Enter") submitComment(true)
  })

  // Drawing ---------------------------------------------------------------------------------

  function presetBar() {
    return ui.row({ gap: 4, align: "center", wrap: true }, review.presets.map((item) => ui.button({
      key: item.id, text: item.glyph, variant: "ghost", size: "small",
      help: `${t(`preset.${item.id}`)} (${item.key})`, label: t(`preset.${item.id}`),
      disabled: st.sending, onPress: () => preset(item),
    })))
  }

  function targetRow(block) {
    const targets = st.targets.map((target, index) => ({ target, index }))
      .filter(({ target }) => target.start >= block.start && target.start < block.end)
    if (!targets.length) return null
    return ui.row({ gap: 4, wrap: true }, targets.map(({ target, index }) => ui.button({
      key: `target-${index}`, size: "small", variant: st.target === index ? "primary" : "outline",
      text: target.kind === "edge" ? `${target.from} → ${target.to}${target.label ? ` (${target.label})` : ""}` : `${target.kind} ${target.label || target.id}`,
      onPress: () => { st.target = st.target === index ? undefined : index; touch() },
    })))
  }

  function commentBox() {
    return ui.col({ gap: 6 }, [
      ui.field({
        editor: commentEditor, multiline: true, minH: 60, maxH: 180, keys: ["Enter", "Mod+Enter", "Escape"],
        placeholder: t("editor.placeholder"), label: t("editor.placeholder"),
      }),
      ui.row({ gap: 6, justify: "end" }, [
        ui.button({ text: t("editor.cancel"), variant: "ghost", size: "small", onPress: () => { st.compose = undefined; touch() } }),
        ui.button({ text: t("editor.send"), variant: "outline", size: "small", onPress: () => submitComment(true) }),
        ui.button({ text: t("editor.save"), variant: "primary", size: "small", onPress: () => submitComment() }),
      ]),
    ])
  }

  function blockRow(record, block) {
    const notes = review.notesIn(block, record.notes, st.targets)
    if (st.expanded === block.index) {
      return ui.col({ key: `block-${block.index}`, gap: 8, pad: 10, radius: 8, fill: "surface-1", border: "border-base" }, [
        ui.field({ editor: sourceEditor, readOnly: true, multiline: true, mono: true, keys: SOURCE_KEYS, label: t("source.block") }),
        block.kind === "mermaid" ? targetRow(block) : null,
        ui.row({ gap: 8, align: "center" }, [
          presetBar(),
          ui.spacer({}),
          ui.text(t(st.target !== undefined ? "hint.target" : "hint.source"), { size: 12, color: "text-weaker", truncate: true, shrink: true }),
          ui.iconButton({ icon: "close-small", size: "small", label: t("editor.cancel"), help: "Esc", onPress: collapse }),
        ]),
        st.compose ? commentBox() : null,
      ])
    }
    return ui.box({
      key: `block-${block.index}`, px: 10, py: 4, radius: 8, hover: "surface-hover", cursor: "pointer",
      border: notes.some((note) => !note.sent) ? "border-weak" : undefined,
      onPress: () => expand(block.index), help: t("hint.expand"), helpSide: "left",
    }, [ui.markdown({ source: block.text, highlights: review.highlights(block, record.notes, st.active) })])
  }

  function noteRow(record, note) {
    const line = note.target === undefined ? review.lineOf(record.text, note.start) : undefined
    return ui.option({
      key: note.id, direction: "col", gap: 2, pad: 8, radius: 6, selected: st.active === note.id,
      onPress: () => focusNote(note),
    }, [
      ui.row({ gap: 6, align: "center" }, [
        ui.text(review.glyph(note), { size: 13 }),
        ui.text(quoted(record, note), { grow: 1, shrink: true, truncate: true, color: "text-weak", mono: true, size: 12 }),
        line ? ui.text(t("notes.line", { line }), { size: 11, color: "text-weaker", noWrap: true }) : null,
      ]),
      note.body && note.kind === "comment" ? ui.text(note.body, { maxLines: 4, color: "text-base" }) : null,
      ui.row({ gap: 4, align: "center" }, [
        note.sent ? ui.pill({ text: t("notes.sent") }) : null,
        ui.spacer({}),
        note.kind === "comment" ? ui.iconButton({ icon: "edit-small-2", size: "small", label: t("notes.edit"), help: t("notes.edit"), onPress: () => editNote(note) }) : null,
        ui.iconButton({ icon: "outline-trash", size: "small", label: t("notes.remove"), help: t("notes.remove"), onPress: () => update((item) => review.removeNote(item, note.id)) }),
      ]),
    ])
  }

  function body() {
    const record = current()
    if (!record) return ui.box({ grow: 1, center: true }, [ui.text(t("missing"), { color: "text-weak" })])
    const notes = review.ordered(record.notes)
    const pending = notes.filter((note) => !note.sent).length
    const label = record.source.filePath
      ? record.source.filePath.startsWith(`${st.session.directory}/`) ? record.source.filePath.slice(st.session.directory.length + 1) : record.source.filePath
      : t(record.source.selection ? "source.selection" : record.source.progress ? "source.progress" : "source.reply")
    const header = ui.row({ gap: 8, align: "center" }, [
      ui.col({ grow: 1, shrink: true, gap: 0 }, [
        ui.text(review.title(record), { size: 15, weight: "semibold", color: "text-strong", truncate: true }),
        ui.text(label, { size: 12, color: "text-weak", truncate: true }),
      ]),
      ui.button({ text: t("menu.copy"), icon: "copy", variant: "ghost", size: "small", disabled: !notes.length, onPress: () => void copyFeedback() }),
      ui.button({
        text: pending ? t("send.count", { count: pending }) : t("send"), variant: "primary", size: "small",
        loading: st.sending, disabled: !pending, help: "q", onPress: () => void send(),
      }),
    ])
    const document = ui.virtualList({
      grow: 1, minH: 0, count: st.blocks.length, estimatedRowHeight: 48, gap: 2,
      version: `${changed.Version()}:${stored.Version()}`, scrollToIndex: st.scrollTo,
      rowKey: (index) => `block-${index}`, renderRow: (index) => blockRow(record, st.blocks[index]),
    })
    const side = ui.col({ w: NOTES_WIDTH, minH: 0, gap: 6 }, [
      ui.text(`${t("notes.title")} · ${notes.length}`, { size: 12, weight: "semibold", color: "text-weak" }),
      notes.length
        ? ui.col({ grow: 1, minH: 0, scrollY: true, gap: 4 }, notes.map((note) => noteRow(record, note)))
        : ui.text(t("notes.empty"), { color: "text-weaker", size: 12 }),
    ])
    return ui.col({ w: "full", h: "full", pad: 16, gap: 12 }, [
      header,
      ui.row({ grow: 1, minH: 0, gap: 16, align: "stretch" }, [ui.col({ grow: 1, minH: 0, shrink: true }, [document]), ui.divider({ vertical: true }), side]),
    ])
  }

  ctx.AddDialog({
    id: DIALOG,
    title: t("title"),
    size: "fullscreen",
    onDismiss: () => { st = fresh() },
    render: (view) => view.Memo("review", `${changed.Version()}:${stored.Version()}:${sourceEditor.Version()}:${commentEditor.Version()}`, body),
  })

  const command = (id, key, run, args = false) => ctx.AddCommand({
    id, title: t(`command.${key}`), description: t(`command.${key}.description`), group: t("command.group"),
    section: "session", requiresSession: true, slash: { name: id, arguments: args }, run,
  })
  command("annotate", "annotate", (input) => { void annotate(input) }, true)
  command("annotate-file", "file", (input) => { void pickFile(input) }, true)
  command("annotate-pick", "pick", () => { void pickText() })

  ctx.AddMenuItem({
    menu: "session.message", id: "annotate-message", title: t("command.message"), icon: "comment",
    when: (_messageId, context) => context?.role === "assistant",
    run: (messageId, context) => { void annotateMessage(messageId, context) },
  })
})
