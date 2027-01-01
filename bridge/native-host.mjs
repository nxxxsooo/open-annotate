import { readFile } from "node:fs/promises"
import { decodeStream, encode, request } from "./wire.mjs"
import { listTargets, dedupeTargets } from "./receiver.mjs"
import { installedManifestVersions } from "../scripts/chrome-companion.mjs"

const configPath = process.argv[2]
const origin = process.argv[3]
const config = JSON.parse(await readFile(configPath, "utf8"))
if (origin !== `chrome-extension://${config.extensionID}/`) throw new Error("Unapproved extension origin")
let handled = false
const timeout = setTimeout(() => process.exit(1), 20000)
decodeStream(process.stdin, async message => {
  if (handled) return
  handled = true; process.stdin.pause()
  let response
  try {
    const targets = await listTargets(config.targetsDirectory)
    if (message.action === "targets") {
      const probes = targets.map(async target => {
        try {
          const result = await request(target.socket, { action: "info", targetID: target.id })
          return result.ok && result.target ? result.target : null
        } catch { return null }
      })
      const [live, diskVersions] = await Promise.all([
        Promise.all(probes),
        message.checkForUpdate === true ? installedManifestVersions(config.profileDirectory, config.extensionID) : [],
      ])
      response = { ok: true, targets: dedupeTargets(live.filter(Boolean)), ...(diskVersions.length ? { diskVersions } : {}) }
    } else {
      const target = targets.find(target => target.id === message.targetID)
      if (!target) throw new Error("Paired session is offline; reopen it in OpenCode or AGY to reconnect")
      response = await request(target.socket, message)
    }
  } catch (error) { response = { ok: false, error: error.message } }
  clearTimeout(timeout); process.stdout.end(encode(response))
}, error => { clearTimeout(timeout); process.stdout.end(encode({ ok: false, error: error.message })) })
