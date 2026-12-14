import { createReceiver } from "./bridge/receiver.mjs"

// Desktop has no TUI router: every executing top-level session is a plausible destination.
export function createServerTargets(context, options = {}) {
  const limit = options.limit ?? 20
  const receivers = new Map(), started = new Map(), registrations = new Map(), deleted = new Set()
  const controller = new AbortController(), client = { session: context.session }
  let disposed = false, handling = Promise.resolve()
  // Events are server-wide while each location loads its own plugin instance; only the owner registers.
  const here = location => location?.directory === context.location?.directory &&
    (location.workspaceID ?? "") === (context.location?.workspaceID ?? "")

  async function drop(sessionID) {
    started.delete(sessionID)
    const receiver = receivers.get(sessionID)
    receivers.delete(sessionID)
    await receiver?.close()
  }
  async function close(sessionID) {
    deleted.add(sessionID)
    await registrations.get(sessionID)
    await drop(sessionID)
  }
  async function register(sessionID) {
    const session = await context.session.get({ sessionID })
    if (disposed || deleted.has(sessionID) || session?.parentID || !here(session.location)) return
    const receiver = await createReceiver({ sessionID, title: session.title || sessionID,
      directory: session.location?.directory || "", client, ...options.receiver })
    if (disposed || deleted.has(sessionID)) { await receiver.close(); return }
    receivers.set(sessionID, receiver)
    started.set(sessionID, Date.now())
    while (receivers.size > limit) await drop([...started].sort((a, b) => a[1] - b[1])[0][0])
  }
  function start(sessionID) {
    if (receivers.has(sessionID)) started.set(sessionID, Date.now())
    if (disposed || deleted.has(sessionID) || receivers.has(sessionID)) return Promise.resolve()
    if (!registrations.has(sessionID)) {
      const registration = register(sessionID).catch(() => {}).finally(() => registrations.delete(sessionID))
      registrations.set(sessionID, registration)
    }
    return registrations.get(sessionID)
  }

  const loop = (async () => {
    while (!disposed) {
      try {
        const events = context.event.subscribe({ types: ["session.execution.started", "session.deleted"], signal: controller.signal })
        for await (const event of events) {
          if (disposed) return
          const sessionID = event.data.sessionID
          // Serialize so a deletion cannot interleave with the registration it must cancel.
          handling = handling.then(() => event.type === "session.deleted" ? close(sessionID) : start(sessionID)).catch(() => {})
        }
      } catch {}
      if (!disposed) await new Promise(resolve => {
        const timer = setTimeout(resolve, options.retry ?? 1000)
        controller.signal.addEventListener("abort", () => { clearTimeout(timer); resolve() }, { once: true })
      })
    }
  })()
  loop.catch(() => {})

  return {
    async dispose() {
      disposed = true
      controller.abort()
      await handling
      await Promise.allSettled([...registrations.values()])
      await Promise.all([...receivers.keys()].map(drop))
    },
  }
}
