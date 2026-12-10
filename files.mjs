// OpenCode's fuzzy file search returns nothing for an empty query (seen on 2.5.1), so an
// unfiltered picker asks for the common document kinds instead.
const broad = [".md", ".json", ".yaml", ".toml", ".txt", "."]

export async function findFiles(client, directory, query, signal) {
  const pages = await Promise.all((query ? [query] : broad).map(query =>
    client.file.find({ query, type: "file", limit: 200, location: { directory } }, { signal })))
  const seen = new Set()
  return {
    location: pages[0].location,
    data: pages.flatMap(page => page.data).filter(entry => !seen.has(entry.path) && seen.add(entry.path)),
  }
}
