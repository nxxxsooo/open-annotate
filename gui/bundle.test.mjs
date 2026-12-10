import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { readFile, rm } from "node:fs/promises"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

// The package ships the built bundle; a source change without `npm run build:gui` must not pass.
test("dist/gui-experimental.cjs is built from the current sources", async t => {
  const directory = fileURLToPath(new URL("./", import.meta.url))
  t.after(() => rm(new URL("./.bundle-check", import.meta.url), { recursive: true, force: true }))
  await promisify(execFile)(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--logLevel", "error"], {
    cwd: directory, env: { ...process.env, GUI_BUNDLE_OUT: ".bundle-check/gui-experimental.cjs" },
  })
  const [built, committed] = await Promise.all([".bundle-check/gui-experimental.cjs", "dist/gui-experimental.cjs"]
    .map(file => readFile(new URL(file, import.meta.url), "utf8")))
  assert.equal(built === committed, true, "Run `npm run build:gui` and commit gui/dist/gui-experimental.cjs.")
})
