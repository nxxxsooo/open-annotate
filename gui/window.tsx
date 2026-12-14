import { onCleanup } from "solid-js"
import { Command, MenuItem, Panel, Style, type MountedSession, type PanelTab, type Plugin } from "@opencode/plugin/gui"
import type { definition, Review } from "./definition"
import css from "./style.css?inline"
import { createReview, prune, sourceKey, title } from "./notes.mjs"
import { ReviewDialog, ReviewPanel, rpcMessage } from "./review"
import { findFiles } from "../files.mjs"
import { compact, latestReply, preview, recentTexts } from "../replies.mjs"
import { reviewRPC } from "../review-rpc.mjs"
import { wantsBrowser } from "../targets.mjs"

interface Source {
  text: string
  id?: string
  progress?: boolean
  selection?: boolean
  filePath?: string
  sourceHash?: string
  snapshot?: string
}

export const setup: Plugin.Setup<typeof definition> = ctx => {
  ctx.add(Style, css)
  const notice = (key: string, variant: "default" | "error" = "default") =>
    void ctx.toast.show({ title: ctx.t("title"), description: ctx.t(key), variant })
  const rpc = (session: MountedSession) => session.server.client.rpc(reviewRPC as any) as any

  // Capture the session before the first await: changing tabs must never redirect a review.
  function start(resolve: (session: MountedSession, client: any) => Promise<Source | undefined>) {
    const session = ctx.sessions.current()
    if (!session) return notice("notice.session")
    void resolve(session, session.server.client).then(source => {
      if (!source || ctx.signal.aborted) return
      const store = ctx.stores.reviews(session)
      const key = sourceKey(source)
      let id = store.value?.reviews.find(review => review.key === key)?.id
      if (!id) {
        const review = createReview(source, { id: `r${crypto.randomUUID().slice(0, 8)}`, now: Date.now() })
        id = review.id as string
        store.update(draft => {
          draft.reviews.push(review as any)
          prune(draft.reviews, [...ctx.layout.stored(session), ...floating, review.id])
        })
      }
      float(session, id)
    }).catch(error => {
      if (ctx.signal.aborted) return
      ctx.toast.show({
        variant: "error", title: ctx.t("title"), duration: 15000,
        description: error?.type === "rpc.unavailable" ? ctx.t("notice.server") : rpcMessage(error),
      })
    })
  }
  // Reviews open as a floating dialog; the dialog can hand its review to a side-panel tab.
  const floating = new Set<string>()
  function float(session: MountedSession, id: string) {
    if (floating.has(id)) return
    floating.add(id)
    ctx.dialogs.open(dialog => {
      onCleanup(() => floating.delete(id))
      return (
        <ReviewDialog
          id={id} session={session} close={dialog.close}
          dock={() => { dialog.close(); ctx.layout.open(`${ctx.id}:${id}`, session) }}
        />
      )
    })
  }
  const read = (session: MountedSession, path: string): Promise<Source> =>
    rpc(session).document({ directory: session.directory, path }, { signal: ctx.signal })

  // The host clears nothing on a command, but the palette takes focus; keep the last selection per session.
  let selection: { text: string; key: string } | undefined
  const remember = () => {
    const current = document.getSelection()
    const text = current?.toString() ?? ""
    const node = current?.anchorNode
    const element = node?.nodeType === 1 ? (node as Element) : node?.parentElement
    const session = ctx.sessions.current()
    if (text.trim() && session && !element?.closest("[data-annotate-review], [role='dialog']")) selection = { text, key: session.key }
  }
  document.addEventListener("selectionchange", remember)
  onCleanup(() => document.removeEventListener("selectionchange", remember))

  const group = () => ctx.t("command.group")
  ctx.add(Command, (): Command => ({
    id: "annotate",
    title: ctx.t("command.annotate"),
    description: ctx.t("command.annotate.description"),
    group: group(),
    slash: { name: "annotate", arguments: true },
    run: (input = "") => {
      const target = input.trim()
      if (/^\d+$/.test(target)) return notice("notice.numbered", "error")
      if (wantsBrowser(target)) return notice("notice.web")
      start(async (session, client) => {
        if (target) return read(session, target)
        const reply = await latestReply(client, session.id, ctx.signal)
        if (!reply) notice("notice.reply")
        return reply
      })
    },
  }))
  ctx.add(Command, (): Command => ({
    id: "annotate-file",
    title: ctx.t("command.file"),
    description: ctx.t("command.file.description"),
    group: group(),
    slash: { name: "annotate-file", arguments: true },
    run: (query = "") => start(async (session, client) => {
      const directory = session.directory
      const found = await findFiles(client, directory, query.trim(), ctx.signal)
      const paths = found.data.flatMap((entry: any) => (entry.type === "file" ? [entry.path] : []))
      const { files } = await rpc(session).eligible({ directory: found.location?.directory ?? directory, paths }, { signal: ctx.signal })
      if (!files.length) return void notice("notice.files")
      const chosen = await ctx.dialogs.select<string>({
        title: ctx.t("file.title"),
        options: files.map((file: any) => ({ title: file.path, value: file.value, description: file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "." })),
      })
      return chosen === undefined ? undefined : read(session, chosen)
    }),
  }))
  ctx.add(Command, (): Command => ({
    id: "annotate-pick",
    title: ctx.t("command.pick"),
    description: ctx.t("command.pick.description"),
    group: group(),
    slash: { name: "annotate-pick" },
    run: () => start(async (session, client) => {
      const texts = await recentTexts(client, session.id, ctx.signal, 30)
      if (!texts.length) return void notice("notice.text")
      const time = new Intl.DateTimeFormat(ctx.locale.locale(), { hour: "2-digit", minute: "2-digit" })
      const chosen = await ctx.dialogs.select<string>({
        title: ctx.t("pick.title"),
        options: texts.map((text: any) => ({
          title: preview(text.text, 60), value: text.id,
          description: `${ctx.t(text.progress ? "pick.progress" : "pick.reply")} · ${time.format(text.created)}`,
        })),
      })
      return texts.find((text: any) => text.id === chosen)
    }),
  }))
  ctx.add(Command, (): Command => ({
    id: "annotate-selection",
    title: ctx.t("command.selection"),
    description: ctx.t("command.selection.description"),
    group: group(),
    slash: { name: "annotate-selection" },
    run: () => start(async (session, client) => {
      const selected = selection?.key === session.key ? selection.text : ""
      const needle = compact(selected)
      if (!needle) return void notice("notice.selection")
      const texts = await recentTexts(client, session.id, ctx.signal, 200)
      return texts.find((text: any) => compact(text.text).includes(needle)) ?? { text: selected, selection: true }
    }),
  }))

  ctx.add(MenuItem, (): MenuItem => ({
    menu: "session.panel",
    id: "annotate",
    title: ctx.t("command.annotate"),
    order: 100,
    icon: "comment",
    keybind: `${ctx.id}.annotate`,
    run: () => void ctx.commands.run(`${ctx.id}.annotate`),
  }))

  // The host keeps a tab while `list` returns the same object for it.
  const tabs = new Map<string, PanelTab>()
  const tab = (session: MountedSession, id: string, review: Review | undefined): PanelTab => {
    const key = `${session.key}\n${id}\n${review ? "ready" : "loading"}`
    let entry = tabs.get(key)
    if (!entry) tabs.set(key, entry = review ? { id, title: title(review), closable: "compact" } : { id, title: ctx.t("title"), hidden: true })
    return entry
  }
  const unsent = (session: MountedSession, id: string) => {
    const review = ctx.stores.reviews(session).value?.reviews.find(review => review.id === id)
    return review ? review.notes.filter(note => !note.sent).length : 0
  }
  ctx.add(Panel, {
    id: "review",
    region: "side",
    list: input => {
      const reviews = ctx.stores.reviews(input.session).value?.reviews
      return input.open.flatMap(id => {
        if (!reviews) return [tab(input.session, id, undefined)]
        const review = reviews.find(review => review.id === id)
        return review ? [tab(input.session, id, review as Review)] : []
      })
    },
    render: props => <ReviewPanel tab={props.tab} session={props.session} screen={props.screen} />,
    // A closed review keeps its unsent notes, so reopening the tab restores them.
    closed: input => {
      const count = unsent(input.session, input.tab.id)
      return count ? { icon: "speech-bubble", detail: ctx.plural("closed.detail", count) } : false
    },
    close: input => {
      const session = input.session, id = input.tab.id
      if (unsent(session, id)) return
      ctx.stores.reviews(session).update(draft => {
        const index = draft.reviews.findIndex(review => review.id === id)
        if (index >= 0) draft.reviews.splice(index, 1)
      })
    },
    enter: input => (document.querySelector(`[data-annotate-review="${input.tab.id}"]`) as HTMLElement | null)?.focus(),
  })
}
