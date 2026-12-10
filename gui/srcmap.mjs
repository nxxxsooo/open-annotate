import { marked } from "marked"

const NAMED = new Map(Object.entries({
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", copy: "©", reg: "®", trade: "™", hellip: "…",
  mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", middot: "·",
  bull: "•", times: "×", divide: "÷", deg: "°", plusmn: "±", euro: "€", pound: "£", yen: "¥", cent: "¢", sect: "§",
  para: "¶", larr: "←", rarr: "→", uarr: "↑", darr: "↓", hearts: "♥",
}))
const ENTITY = /&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/y
const ENTITY_ALL = /&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/g

const LOOKAHEAD = 12
const LONG_LEAF = 20
const DIFF_CEILING = 500
const DIFF_BUDGET = 4_000_000

function decodeEntity(body) {
  if (body[0] !== "#") return NAMED.get(body)
  const cp = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
  return cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : "\ufffd"
}

const decodeText = (s) => s.replace(ENTITY_ALL, (whole, body) => decodeEntity(body) ?? whole)

const isSpace = (c) =>
  c === 32 || (c >= 9 && c <= 13) || c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) ||
  c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff

const isPrefix = (c) => c === 32 || c === 9 || c === 62

function isBlank(src, from, to) {
  for (let i = from; i < to; i++) {
    const c = src.charCodeAt(i)
    if (c !== 32 && c !== 9) return false
  }
  return true
}

function trim(src, s, e) {
  while (s < e && isSpace(src.charCodeAt(s))) s++
  while (e > s && isSpace(src.charCodeAt(e - 1))) e--
  return [s, e]
}

const isLow = (s, i) => (s.charCodeAt(i) & 0xfc00) === 0xdc00 && (s.charCodeAt(i - 1) & 0xfc00) === 0xd800
const snap = (s, i) => (isLow(s, i) ? i - 1 : i)

// Finds `line` as the tail of the source line spanning [p, e), after any indent or `>` container prefix.
function lineMatch(src, line, p, e) {
  for (let q = p; ; q++) {
    const stop = q + line.length
    if (stop <= e && src.startsWith(line, q) && isBlank(src, stop, e)) return q
    if (q >= e || !isPrefix(src.charCodeAt(q))) return -1
  }
}

function follow(src, lines, k, bound) {
  const starts = [k]
  const ends = [k + lines[0].length]
  for (let i = 1; i < lines.length; i++) {
    let p = src.indexOf("\n", ends[i - 1])
    if (p < 0 || p >= bound || !isBlank(src, ends[i - 1], p)) return null
    p++
    let e = src.indexOf("\n", p)
    if (e < 0 || e > bound) e = bound
    const q = lineMatch(src, lines[i], p, e)
    if (q < 0) return null
    starts.push(q)
    ends.push(q + lines[i].length)
  }
  return { starts, ends }
}

// Token raws lose container prefixes (indent, `> `), so each raw line is matched against the source line that carries it.
function locate(src, raw, from, bound) {
  const lines = raw.replace(/\n+$/, "").split("\n")
  const window = src.slice(from, bound)
  let first = -1
  for (let at = 0, tries = 0; tries < 4; tries++) {
    const k = window.indexOf(lines[0], at)
    if (k < 0) break
    if (first < 0) first = k
    const hit = follow(src, lines, from + k, bound)
    if (hit) return hit
    at = k + 1
  }
  if (first < 0) return null
  const starts = []
  const ends = []
  let p = from + first
  for (const line of lines) {
    starts.push(Math.min(p, bound))
    p += line.length
    ends.push(Math.min(p, bound))
    p++
  }
  return { starts, ends }
}

function inlineText(tokens = []) {
  let out = ""
  for (const t of tokens) {
    if (t.type === "br") out += "\n"
    else if (t.type === "codespan" || t.type === "escape") out += t.text
    else if (t.type === "image" || t.type === "html" || t.type === "checkbox") continue
    else out += t.tokens ? inlineText(t.tokens) : decodeText(t.text ?? "")
  }
  return out
}

function cellRanges(src, s, e) {
  const cuts = []
  for (let i = s; i < e; i++) {
    if (src.charCodeAt(i) === 92) i++
    else if (src.charCodeAt(i) === 124) cuts.push(i)
  }
  const segs = []
  let from = s
  for (const c of cuts) {
    segs.push([from, c])
    from = c + 1
  }
  segs.push([from, e])
  if (isBlank(src, segs[0][0], segs[0][1])) segs.shift()
  if (segs.length && isBlank(src, segs.at(-1)[0], segs.at(-1)[1])) segs.pop()
  return segs.map(([a, b]) => trim(src, a, b))
}

function walk(src, tokens, pos, bound, out) {
  const leaf = (kind, s, e, text, keepEmpty) => {
    const [a, b] = kind === "code" || keepEmpty ? [s, e] : trim(src, s, e)
    if (b > a || keepEmpty) out.push({ kind, start: a, end: b, text })
  }
  for (const t of tokens) {
    if (t.type === "space" || t.type === "checkbox") continue
    const loc = locate(src, t.raw, pos, bound)
    if (!loc) continue
    const start = loc.starts[0]
    const end = loc.ends.at(-1)
    pos = end
    switch (t.type) {
      case "heading": {
        const h = t.text && locate(src, t.text, start, end)
        if (h) leaf("heading", h.starts[0], h.ends.at(-1), inlineText(t.tokens))
        break
      }
      case "paragraph":
        leaf("paragraph", start, end, inlineText(t.tokens))
        break
      case "text":
        leaf("item", start, end, inlineText(t.tokens))
        break
      case "code": {
        const first = t.codeBlockStyle === "indented" ? 0 : 1
        const last = Math.min(first + t.text.split("\n").length - 1, loc.starts.length - 1)
        if (t.text && first <= last) leaf("code", loc.starts[first], loc.ends[last], t.text)
        break
      }
      case "html": {
        const text = decodeText(t.raw.replace(/<!--[\s\S]*?-->|<[^>]*>/g, ""))
        if (text.trim()) leaf("other", start, end, text)
        break
      }
      case "blockquote":
      case "list_item":
        walk(src, t.tokens, start, end, out)
        break
      case "list":
        walk(src, t.items, start, end, out)
        break
      case "table":
        ;[t.header, ...t.rows].forEach((cells, r) => {
          const line = r === 0 ? 0 : r + 1
          if (line >= loc.starts.length) return
          const segs = cellRanges(src, loc.starts[line], loc.ends[line])
          for (let i = 0; i < cells.length && i < segs.length; i++) {
            leaf("cell", segs[i][0], segs[i][1], inlineText(cells[i].tokens), true)
          }
        })
        break
    }
  }
}

function build(src) {
  const out = []
  walk(src, marked.lexer(src, { gfm: true }), 0, src.length, out)
  return out
}

export function sourceLeaves(source) {
  if (!source.includes("\r")) return build(source)
  const collapsed = []
  let shift = 0
  for (const m of source.matchAll(/\r\n/g)) collapsed.push(m.index - shift++)
  const back = (o) => {
    let lo = 0
    let hi = collapsed.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (collapsed[mid] < o) lo = mid + 1
      else hi = mid
    }
    return o + lo
  }
  return build(source.replace(/\r\n?/g, "\n")).map((l) => ({ ...l, start: back(l.start), end: back(l.end) }))
}

const keyOf = (s) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") || s.replace(/\s+/g, "")
const same = (a, b) => a === b || (Math.min(a.length, b.length) >= LONG_LEAF && (a.includes(b) || b.includes(a)))

export function pair(rendered, leaves) {
  const out = new Int32Array(rendered.length).fill(-1)
  const rs = []
  const rk = []
  rendered.forEach((l, i) => {
    const k = keyOf(l.text)
    if (k) (rs.push(i), rk.push(k))
  })
  const ss = []
  const sk = []
  leaves.forEach((l, i) => {
    const k = keyOf(l.text)
    if (k) (ss.push(i), sk.push(k))
  })
  let i = 0
  let j = 0
  while (i < rs.length && j < ss.length) {
    if (same(rk[i], sk[j])) {
      out[rs[i++]] = ss[j++]
      continue
    }
    let skip
    for (let d = 1; d <= 2 * LOOKAHEAD && !skip; d++) {
      for (let a = Math.max(0, d - LOOKAHEAD); a <= Math.min(d, LOOKAHEAD); a++) {
        if (i + a < rs.length && j + d - a < ss.length && same(rk[i + a], sk[j + d - a])) {
          skip = [a, d - a]
          break
        }
      }
    }
    if (skip) (i += skip[0], j += skip[1])
    else (i++, j++)
  }
  return out
}

// Whitespace runs collapse to one unit (code -1) so any run equals any run; source entities decode to one unit.
function units(str, from, to, entities) {
  const code = new Int32Array(to - from)
  const at = new Int32Array(to - from)
  const until = new Int32Array(to - from)
  let n = 0
  let plainSpace = false
  for (let i = from; i < to; ) {
    let c = str.codePointAt(i)
    let len = c > 0xffff ? 2 : 1
    let entity = false
    if (entities && c === 38) {
      ENTITY.lastIndex = i
      const m = ENTITY.exec(str)
      const decoded = m && i + m[0].length <= to ? decodeEntity(m[1]) : undefined
      if (decoded !== undefined) (c = decoded.codePointAt(0), len = m[0].length, entity = true)
    }
    if (isSpace(c)) {
      if (!entity && plainSpace && until[n - 1] === i) until[n - 1] = i + len
      else (code[n] = -1, at[n] = i, until[n++] = i + len)
      plainSpace = !entity
    } else {
      code[n] = c
      at[n] = i
      until[n++] = i + len
      plainSpace = false
    }
    i += len
  }
  return { code: code.subarray(0, n), at, until, count: n }
}

// Myers O(ND) shortest edit script; returns, for each unit of `a`, the matching unit of `b` or -1, or null past the edit limit.
function diff(a, b, limit) {
  const n = a.length
  const m = b.length
  const match = new Int32Array(n).fill(-1)
  let lo = 0
  while (lo < n && lo < m && a[lo] === b[lo]) match[lo] = lo++
  let hi = 0
  while (hi < n - lo && hi < m - lo && a[n - 1 - hi] === b[m - 1 - hi]) (match[n - 1 - hi] = m - 1 - hi, hi++)
  const N = n - lo - hi
  const M = m - lo - hi
  if (N === 0 || M === 0) return match
  const max = Math.min(N + M, limit)
  const off = max + 1
  const v = new Int32Array(2 * max + 3)
  const trace = []
  let found = -1
  search: for (let d = 0; d <= max; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2))
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1
      let y = x - k
      while (x < N && y < M && a[lo + x] === b[lo + y]) (x++, y++)
      v[off + k] = x
      if (x >= N && y >= M) {
        found = d
        break search
      }
    }
  }
  if (found < 0) return null
  let x = N
  let y = M
  for (let d = found; d > 0; d--) {
    const s = trace[d]
    const base = d + 1
    const k = x - y
    const down = k === -d || (k !== d && s[k - 1 + base] < s[k + 1 + base])
    const pk = down ? k + 1 : k - 1
    const px = s[pk + base]
    const mx = down ? px : px + 1
    const my = mx - k
    while (x > mx && y > my) (x--, y--, match[lo + x] = lo + y)
    x = px
    y = px - pk
  }
  while (x > 0 && y > 0) (x--, y--, match[lo + x] = lo + y)
  return match
}

function finish(from, to, end) {
  const n = to.length
  let last = n - 1
  while (last >= 0 && to[last] < 0) last--
  from[n] = last >= 0 ? to[last] : end
  let next = from[n]
  for (let i = n - 1; i >= 0; i--) {
    if (to[i] >= 0) next = from[i]
    else from[i] = next
  }
}

// Rendered text that is a verbatim run of source lines (code blocks) maps arithmetically, line by line.
function exact(text, source, start, end) {
  const n = text.length
  const from = new Int32Array(n + 1)
  const to = new Int32Array(n).fill(-1)
  let p = start
  let i = 0
  for (;;) {
    const nl = text.indexOf("\n", i)
    const stop = nl < 0 ? n : nl
    let le = source.indexOf("\n", p)
    if (le < 0 || le > end) le = end
    const ce = le > p && le < end && source.charCodeAt(le - 1) === 13 ? le - 1 : le
    const line = text.slice(i, stop)
    const q = lineMatch(source, line, p, ce)
    if (q < 0) return null
    for (let t = 0; t < line.length; t++) (from[i + t] = q + t, to[i + t] = q + t + 1)
    const s = q + line.length
    if (nl < 0) {
      from[n] = s
      return { from, to }
    }
    if (le < end) {
      from[nl] = ce
      to[nl] = le + 1
      p = le + 1
      i = nl + 1
    } else if (nl + 1 === n) {
      from[nl] = s
      from[n] = s
      return { from, to }
    } else return null
  }
}

function proportional(n, source, start, end) {
  const from = new Int32Array(n + 1)
  const to = new Int32Array(n)
  for (let i = 0; i < n; i++) from[i] = snap(source, start + Math.floor((i * (end - start)) / n))
  from[n] = end
  for (let i = 0; i < n; i++) to[i] = i === n - 1 ? end : from[i + 1]
  return { from, to }
}

function diffed(text, source, start, end) {
  const n = text.length
  const r = units(text, 0, n, false)
  const s = units(source, start, end, true)
  const match = diff(r.code, s.code, Math.max(16, Math.min(DIFF_CEILING, Math.floor(DIFF_BUDGET / (n + end - start + 1)))))
  if (!match) return proportional(n, source, start, end)
  const from = new Int32Array(n + 1)
  const to = new Int32Array(n).fill(-1)
  for (let u = 0; u < r.count; u++) {
    const i = match[u]
    if (i < 0) continue
    const rs = r.at[u]
    const len = r.until[u] - rs
    const ss = s.at[i]
    const se = s.until[i]
    if (r.code[u] === -1) {
      for (let t = 0; t < len; t++) {
        from[rs + t] = ss + Math.min(t, se - ss - 1)
        to[rs + t] = t === len - 1 ? se : from[rs + t] + 1
      }
    } else if (se - ss === len) {
      for (let t = 0; t < len; t++) (from[rs + t] = ss + t, to[rs + t] = ss + t + 1)
    } else {
      for (let t = 0; t < len; t++) (from[rs + t] = ss, to[rs + t] = se)
    }
  }
  finish(from, to, end)
  return { from, to }
}

function alignment(text, source, start, end) {
  if (!text) return { from: Int32Array.of(end), to: new Int32Array(0) }
  return exact(text, source, start, end) ?? diffed(text, source, start, end)
}

export function align(text, source, start, end) {
  return alignment(text, source, start, end).from
}

const floorPair = (s, i) => (i > 0 && i < s.length ? snap(s, i) : i)
const ceilPair = (s, i) => (i > 0 && i < s.length && isLow(s, i) ? i + 1 : i)

export function createMap(source, rendered) {
  const leaves = sourceLeaves(source)
  const link = pair(rendered, leaves)
  const back = new Int32Array(leaves.length).fill(-1)
  link.forEach((s, r) => {
    if (s >= 0) back[s] = r
  })
  const cache = new Map()
  const alignOf = (r) => {
    let a = cache.get(r)
    if (!a) {
      const l = leaves[link[r]]
      cache.set(r, (a = alignment(rendered[r].text, source, l.start, l.end)))
    }
    return a
  }
  const firstEnding = (offset) => {
    let lo = 0
    let hi = leaves.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (leaves[mid].end < offset) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const spanOf = (l, c0, c1) => {
    if (l < 0 || l >= rendered.length || link[l] < 0 || c0 >= c1) return null
    const text = rendered[l].text
    const { from, to } = alignOf(l)
    let a = floorPair(text, c0)
    let b = ceilPair(text, c1)
    while (a < b && to[a] < 0) a++
    while (b > a && to[b - 1] < 0) b--
    return a < b ? [from[a], to[b - 1]] : null
  }
  return {
    toSource(leaf, char) {
      if (leaf < 0 || leaf >= rendered.length || link[leaf] < 0 || char < 0 || char > rendered[leaf].text.length) return -1
      return alignOf(leaf).from[char]
    },
    toSourceRange(a, b) {
      if (a.leaf < 0 || b.leaf >= rendered.length || a.leaf > b.leaf) return undefined
      const bounds = (l) => [l === a.leaf ? a.char : 0, l === b.leaf ? b.char : rendered[l].text.length]
      let head
      for (let l = a.leaf; l <= b.leaf && !head; l++) head = spanOf(l, ...bounds(l))
      let tail
      for (let l = b.leaf; l >= a.leaf && !tail; l--) tail = spanOf(l, ...bounds(l))
      if (!head || !tail) return undefined
      const [start, end] = trim(source, head[0], tail[1])
      return end > start ? { start, end } : undefined
    },
    toRendered(offset) {
      const idx = firstEnding(offset)
      if (idx >= leaves.length || leaves[idx].start > offset || back[idx] < 0) return undefined
      const r = back[idx]
      const { to } = alignOf(r)
      let c = 0
      while (c < to.length && !(to[c] > offset)) c++
      return { leaf: r, char: c }
    },
    toRenderedRange(start, end) {
      const out = []
      for (let idx = firstEnding(start + 1); idx < leaves.length && leaves[idx].start < end; idx++) {
        const r = back[idx]
        if (r < 0) continue
        const lo = Math.max(start, leaves[idx].start)
        const hi = Math.min(end, leaves[idx].end)
        const { from, to } = alignOf(r)
        let a = 0
        while (a < to.length && !(to[a] > lo && from[a] < hi)) a++
        let b = to.length
        while (b > a && !(to[b - 1] > lo && from[b - 1] < hi)) b--
        if (a < b) out.push({ leaf: r, from: a, to: b })
      }
      return out
    },
  }
}
