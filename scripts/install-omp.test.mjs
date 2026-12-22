import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { installOmp, uninstallOmp } from "./install-omp.mjs"

async function agentDir(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "omp-agent-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test("install points omp's annotate command at this package, idempotently, and undo removes it", async t => {
  const directory = await agentDir(t)
  const file = await installOmp({ directory, source: "/pkg/omp/command.ts" })
  assert.equal(file, path.join(directory, "commands/annotate/index.ts"))
  const text = await readFile(file, "utf8")
  assert.match(text, /^export \{ default \} from "\/pkg\/omp\/command\.ts"$/m)
  await installOmp({ directory, source: "/pkg/omp/command.ts" })
  assert.equal(await readFile(file, "utf8"), text)
  await installOmp({ directory, source: "/moved/omp/command.ts" })
  assert.match(await readFile(file, "utf8"), /\/moved\/omp\/command\.ts/)

  assert.equal(await uninstallOmp({ directory }), file)
  assert.deepEqual(await readdir(path.join(directory, "commands")), [])
  assert.equal(await uninstallOmp({ directory }), undefined)
})

test("install and undo leave someone else's /annotate command alone", async t => {
  const directory = await agentDir(t)
  const file = path.join(directory, "commands/annotate/index.ts")
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, "export default () => ({})\n")
  await assert.rejects(installOmp({ directory, source: "/pkg/omp/command.ts" }), /holds another \/annotate command/)
  await assert.rejects(uninstallOmp({ directory }), /not installed by Open Annotate/)
  assert.equal(await readFile(file, "utf8"), "export default () => ({})\n")
})
