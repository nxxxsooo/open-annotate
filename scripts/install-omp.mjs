import { mkdir, readFile, rm, rmdir, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const marker = "// Installed by Open Annotate (npm run install:omp)."
const command = fileURLToPath(new URL("../omp/command.ts", import.meta.url))

// omp's user agent directory: PI_CODING_AGENT_DIR overrides ~/.omp/agent.
export const agentDirectory = (env = process.env) => env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".omp/agent")

const entry = directory => path.join(directory, "commands/annotate/index.ts")

async function current(file) {
  try {
    return await readFile(file, "utf8")
  } catch (error) {
    if (error.code === "ENOENT") return undefined
    throw error
  }
}

// Writes the user command that replaces omp's bundled /annotate; never overwrites another one.
export async function installOmp({ directory = agentDirectory(), source = command } = {}) {
  const file = entry(directory)
  const text = `${marker}\nexport { default } from ${JSON.stringify(source)}\n`
  const existing = await current(file)
  if (existing !== undefined && !existing.startsWith(marker)) {
    throw new Error(`${file} holds another /annotate command; remove it first.`)
  }
  if (existing !== text) {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, text)
  }
  return file
}

export async function uninstallOmp({ directory = agentDirectory() } = {}) {
  const file = entry(directory)
  const existing = await current(file)
  if (existing === undefined) return undefined
  if (!existing.startsWith(marker)) throw new Error(`${file} was not installed by Open Annotate; left in place.`)
  await rm(file)
  await rmdir(path.dirname(file)).catch(error => {
    if (error.code !== "ENOTEMPTY") throw error
  })
  return file
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "--undo") {
    const file = await uninstallOmp()
    console.log(file ? `Removed ${file}. Restart omp to get its bundled /annotate back.` : "Nothing to remove.")
  } else {
    const file = await installOmp()
    console.log(`Installed ${file}. Restart omp (omp -c resumes the last session); /reload and /new keep the old command.`)
  }
}
