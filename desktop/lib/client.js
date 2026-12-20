// The parts of the OpenCode SDK client the shared modules use (replies, files, delivery),
// over the window's Server service. `request(method, path, body)` resolves to the
// Server.RequestAsync response: { ok, status, json, text, error }.

function query(params) {
  const parts = []
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue
    if (key === "location") {
      if (value?.directory) parts.push(`location[directory]=${encodeURIComponent(value.directory)}`)
      continue
    }
    parts.push(`${key}=${encodeURIComponent(String(value))}`)
  }
  return parts.length ? `?${parts.join("&")}` : ""
}

function createClient(request) {
  const call = async (method, path, body) => {
    const res = await request(method, path, body)
    if (!res.ok) {
      const detail = res.json && typeof res.json === "object" ? res.json.message ?? res.json.data?.message : undefined
      throw new Error(`${method} ${path.split("?")[0]} failed${res.status ? ` with HTTP ${res.status}` : ""}: ${detail ?? res.error ?? res.text ?? "no details"}`)
    }
    return res.json
  }
  const session = id => `/api/session/${encodeURIComponent(id)}`
  return {
    message: {
      list: ({ sessionID, ...params }) => call("GET", `${session(sessionID)}/message${query(params)}`),
    },
    file: {
      find: params => call("GET", `/api/fs/find${query(params)}`),
    },
    skill: {
      list: (params = {}) => call("GET", `/api/skill${query(params)}`),
    },
    session: {
      get: async ({ sessionID }) => (await call("GET", session(sessionID)))?.data,
      prompt: async ({ sessionID, ...body }) => (await call("POST", `${session(sessionID)}/prompt`, body))?.data,
    },
  }
}

module.exports = { createClient, query }
