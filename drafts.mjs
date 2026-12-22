import { readdir, readFile } from "node:fs/promises"
import path from "node:path"

// Notes the reviewer archived instead of sending; a review keeps its draft while any remain.
export async function archivedNotes(data) {
  let count = 0
  for (const name of await readdir(data, { recursive: true })) {
    if (path.basename(name) !== "annotations.json") continue
    const record = JSON.parse(await readFile(path.join(data, name), "utf8"))
    count += record.archived?.length ?? 0
  }
  return count
}
