import assert from "node:assert/strict"
import { test } from "node:test"
import { align, createMap, pair, sourceLeaves } from "./srcmap.mjs"

const leaf = (kind, text) => ({ kind, text })
const span = (source, needle, nth = 0) => {
  let start = -1
  for (let i = 0; i <= nth; i++) start = source.indexOf(needle, start + 1)
  assert.notEqual(start, -1, `${needle} not in source`)
  return { start, end: start + needle.length }
}
const select = (map, rendered, l, needle, nth = 0) => {
  let char = -1
  for (let i = 0; i <= nth; i++) char = rendered[l].text.indexOf(needle, char + 1)
  assert.notEqual(char, -1, `${needle} not in leaf ${l}`)
  return map.toSourceRange({ leaf: l, char }, { leaf: l, char: char + needle.length })
}
const whole = (map, rendered, l) => map.toSourceRange({ leaf: l, char: 0 }, { leaf: l, char: rendered[l].text.length })

test("sourceLeaves lists leaf blocks with kinds, ranges and plain text", () => {
  const source = [
    "# Title *one*", "", "Alpha **bold** [link](http://x.test)", "", "- tight a", "- tight b", "", "---", "",
    "[ref]: http://x.test", "", "```js", "let a", "```", "", "    indented", "", "<div>raw</div>", "",
    "| h1 | h2 |", "|----|----|", "| c1 |    |", "",
  ].join("\n")
  const leaves = sourceLeaves(source)
  assert.deepEqual(leaves.map((l) => [l.kind, source.slice(l.start, l.end), l.text]), [
    ["heading", "Title *one*", "Title one"],
    ["paragraph", "Alpha **bold** [link](http://x.test)", "Alpha bold link"],
    ["item", "tight a", "tight a"],
    ["item", "tight b", "tight b"],
    ["code", "let a", "let a"],
    ["code", "    indented", "indented"],
    ["other", "<div>raw</div>", "raw"],
    ["cell", "h1", "h1"],
    ["cell", "h2", "h2"],
    ["cell", "c1", "c1"],
    ["cell", "", ""],
  ])
})

test("selections inside, across and at the edges of inline markup", () => {
  const source = "# Title *one*\n\nAlpha **bold** and [link](http://example.com/x) `code` end\n\n![img](a.png)\n"
  const rendered = [leaf("heading", "Title one"), leaf("paragraph", "Alpha bold and link code end"), leaf("paragraph", "")]
  const map = createMap(source, rendered)
  assert.deepEqual(select(map, rendered, 1, "bold"), span(source, "bold"))
  assert.deepEqual(select(map, rendered, 1, "Alpha bold"), span(source, "Alpha **bold"))
  assert.deepEqual(select(map, rendered, 1, "bold and link"), span(source, "bold** and [link"))
  assert.deepEqual(select(map, rendered, 1, "link"), span(source, "link"))
  assert.deepEqual(select(map, rendered, 1, "code"), span(source, "code"))
  assert.deepEqual(whole(map, rendered, 0), span(source, "Title *one"))
  assert.deepEqual(whole(map, rendered, 1), span(source, "Alpha **bold** and [link](http://example.com/x) `code` end"))
  assert.equal(map.toSource(1, 0), source.indexOf("Alpha"))
  assert.equal(map.toSource(1, 6), source.indexOf("bold"))
  assert.equal(map.toSource(1, rendered[1].text.length), source.indexOf(" end") + 4)
  assert.equal(map.toSource(2, 0), -1)
  assert.equal(map.toSourceRange({ leaf: 2, char: 0 }, { leaf: 2, char: 0 }), undefined)
})

test("a selection across two leaves spans from the first character to the last", () => {
  const source = "# Title *one*\n\nAlpha **bold** tail\n"
  const rendered = [leaf("heading", "Title one"), leaf("paragraph", "Alpha bold tail")]
  const map = createMap(source, rendered)
  const r = map.toSourceRange({ leaf: 0, char: 6 }, { leaf: 1, char: 5 })
  assert.equal(source.slice(r.start, r.end), "one*\n\nAlpha")
  const all = map.toSourceRange({ leaf: 0, char: 0 }, { leaf: 1, char: rendered[1].text.length })
  assert.equal(source.slice(all.start, all.end), "Title *one*\n\nAlpha **bold** tail")
  const open = map.toSourceRange({ leaf: 0, char: 0 }, { leaf: 1, char: 0 })
  assert.equal(source.slice(open.start, open.end), "Title *one")
})

test("tight, loose, nested and task lists", () => {
  const tight = "- one\n- two **b**\n  - nested item\n    wraps\n- [ ] todo\n- [x] done\n"
  const tr = [leaf("item", "one"), leaf("item", "two b"), leaf("item", "nested item\nwraps"), leaf("item", "todo"), leaf("item", "done")]
  const tm = createMap(tight, tr)
  assert.deepEqual(whole(tm, tr, 0), span(tight, "one"))
  assert.deepEqual(select(tm, tr, 1, "two b"), span(tight, "two **b"))
  assert.deepEqual(select(tm, tr, 2, "item\nwraps"), span(tight, "item\n    wraps"))
  assert.deepEqual(whole(tm, tr, 3), span(tight, "todo"))
  assert.deepEqual(select(tm, tr, 4, "done"), span(tight, "done"))
  const loose = "1. first\n\n   second *para*\n2. third\n\n- [x] checked\n\n  tail\n"
  const lr = [leaf("paragraph", "first"), leaf("paragraph", "second para"), leaf("paragraph", "third"), leaf("paragraph", "checked"), leaf("paragraph", "tail")]
  const lm = createMap(loose, lr)
  assert.deepEqual(select(lm, lr, 1, "para"), span(loose, "para"))
  assert.deepEqual(whole(lm, lr, 2), span(loose, "third"))
  assert.deepEqual(whole(lm, lr, 3), span(loose, "checked"))
  assert.deepEqual(whole(lm, lr, 4), span(loose, "tail"))
})

test("code maps exactly, including inside nested list items and blockquotes", () => {
  const source = [
    "- item one", "", "  ```js", "  const a = 1", "    indented()", "", "  done()", "  ```", "", "  - nested", "",
    "    ```", "    deep", "    ```", "", "- item two", "", "> quote", ">", "> ```", "> x < y", "> z", "> ```", "", "    four", "    spaces", "",
  ].join("\n")
  const rendered = [
    leaf("paragraph", "item one"), leaf("code", "const a = 1\n  indented()\n\ndone()\n"), leaf("paragraph", "nested"),
    leaf("code", "deep"), leaf("paragraph", "item two"), leaf("paragraph", "quote"), leaf("code", "x < y\nz\n"), leaf("code", "four\nspaces"),
  ]
  const map = createMap(source, rendered)
  assert.deepEqual(select(map, rendered, 1, "indented()"), span(source, "indented()"))
  assert.deepEqual(select(map, rendered, 1, "a = 1\n  indented"), span(source, "a = 1\n    indented"))
  assert.deepEqual(select(map, rendered, 1, "indented()\n\ndone"), span(source, "indented()\n\n  done"))
  assert.equal(map.toSource(1, rendered[1].text.indexOf("done")), source.indexOf("done()"))
  assert.deepEqual(whole(map, rendered, 1), span(source, "const a = 1\n    indented()\n\n  done()"))
  assert.deepEqual(select(map, rendered, 3, "deep"), span(source, "deep"))
  assert.deepEqual(select(map, rendered, 6, "y\nz"), span(source, "y\n> z"))
  assert.deepEqual(select(map, rendered, 6, "<"), span(source, "<"))
  assert.deepEqual(select(map, rendered, 7, "r\nsp"), span(source, "r\n    sp"))
  assert.equal(map.toSource(7, 0), source.indexOf("four"))
})

test("code mapping stays exact with CRLF line endings and tabs", () => {
  const source = "```\r\nfirst\r\n\tsecond\r\n```\r\n\r\nafter *it*\r\n"
  const rendered = [leaf("code", "first\n\tsecond"), leaf("paragraph", "after it")]
  const map = createMap(source, rendered)
  assert.deepEqual(select(map, rendered, 0, "t\n\tsec"), span(source, "t\r\n\tsec"))
  assert.deepEqual(select(map, rendered, 1, "it"), span(source, "it"))
  assert.deepEqual(sourceLeaves(source).map((l) => source.slice(l.start, l.end)), ["first\r\n\tsecond", "after *it*"])
})

test("tables keep cells apart, including empty cells and escaped pipes", () => {
  const source = "| Name | Note |\n|------|------|\n| a    |      |\n| b \\| c | `x` |\n"
  const rendered = [
    leaf("cell", "Name"), leaf("cell", "Note"), leaf("cell", "a"), leaf("cell", ""), leaf("cell", "b | c"), leaf("cell", "x"),
  ]
  const map = createMap(source, rendered)
  assert.deepEqual(whole(map, rendered, 0), span(source, "Name"))
  assert.deepEqual(whole(map, rendered, 2), span(source, "a", 1))
  assert.equal(whole(map, rendered, 3), undefined)
  assert.equal(map.toSource(3, 0), -1)
  assert.deepEqual(whole(map, rendered, 4), span(source, "b \\| c"))
  assert.deepEqual(select(map, rendered, 5, "x"), span(source, "x"))
  const across = map.toSourceRange({ leaf: 1, char: 2 }, { leaf: 4, char: 1 })
  assert.equal(source.slice(across.start, across.end), "te |\n|------|------|\n| a    |      |\n| b")
})

test("Chinese text and surrogate pairs are never split", () => {
  const source = "你好 **世界** 🎉 end 😀x\n\n- 项目 *一*\n"
  const rendered = [leaf("paragraph", "你好 世界 🎉 end 😀x"), leaf("item", "项目 一")]
  const map = createMap(source, rendered)
  assert.deepEqual(select(map, rendered, 0, "世界"), span(source, "世界"))
  assert.deepEqual(select(map, rendered, 0, "好 世"), span(source, "好 **世"))
  assert.deepEqual(select(map, rendered, 0, "🎉"), span(source, "🎉"))
  assert.deepEqual(select(map, rendered, 0, "😀x"), span(source, "😀x"))
  assert.deepEqual(select(map, rendered, 1, "一"), span(source, "一"))
  const emoji = rendered[0].text.indexOf("🎉")
  assert.deepEqual(map.toSourceRange({ leaf: 0, char: emoji + 1 }, { leaf: 0, char: emoji + 1 }), undefined)
  assert.deepEqual(map.toSourceRange({ leaf: 0, char: emoji + 1 }, { leaf: 0, char: emoji + 2 }), span(source, "🎉"))
  assert.deepEqual(map.toSourceRange({ leaf: 0, char: emoji }, { leaf: 0, char: emoji + 1 }), span(source, "🎉"))
})

test("decoded entities map back to the whole entity", () => {
  const source = "a &lt; b &amp; c &#169; d &quot;q&quot; &copy;\n"
  const rendered = [leaf("paragraph", 'a < b & c © d "q" ©')]
  const map = createMap(source, rendered)
  assert.deepEqual(select(map, rendered, 0, "<"), span(source, "&lt;"))
  assert.deepEqual(select(map, rendered, 0, "&"), span(source, "&amp;"))
  assert.deepEqual(select(map, rendered, 0, "©"), span(source, "&#169;"))
  assert.deepEqual(select(map, rendered, 0, "©", 1), span(source, "&copy;"))
  assert.deepEqual(select(map, rendered, 0, "b & c"), span(source, "b &amp; c"))
  assert.deepEqual(select(map, rendered, 0, "d"), span(source, "d"))
  assert.deepEqual(select(map, rendered, 0, '"q"'), span(source, "&quot;q&quot;"))
  assert.deepEqual(whole(map, rendered, 0), span(source, source.trimEnd()))
})

test("soft and hard breaks, autolinks and images", () => {
  const source = "line one  \nline two\nline three <https://example.com/a> ![pic](p.png) and https://b.org/c\n"
  const withNewlines = [leaf("paragraph", "line one\nline two\nline three https://example.com/a  and https://b.org/c")]
  const withSpaces = [leaf("paragraph", "line one\nline two line three https://example.com/a  and https://b.org/c")]
  for (const rendered of [withNewlines, withSpaces]) {
    const map = createMap(source, rendered)
    assert.deepEqual(select(map, rendered, 0, "two"), span(source, "two"))
    assert.deepEqual(select(map, rendered, 0, "one\nline"), span(source, "one  \nline"))
    assert.deepEqual(select(map, rendered, 0, "example.com/a"), span(source, "example.com/a"))
    assert.deepEqual(select(map, rendered, 0, "b.org/c"), span(source, "b.org/c"))
    assert.deepEqual(select(map, rendered, 0, "three https"), span(source, "three <https"))
  }
})

test("blockquotes, headings, html blocks and thematic breaks", () => {
  const source = "> first *line*\n> second line\n\n---\n\nSetext\n======\n\n<div>raw *text*</div>\n\n## End ##\n"
  const rendered = [leaf("paragraph", "first line\nsecond line"), leaf("heading", "Setext"), leaf("other", "raw *text*"), leaf("heading", "End")]
  const map = createMap(source, rendered)
  assert.deepEqual(select(map, rendered, 0, "line\nsecond"), span(source, "line*\n> second"))
  assert.deepEqual(whole(map, rendered, 1), span(source, "Setext"))
  assert.deepEqual(select(map, rendered, 2, "raw"), span(source, "raw"))
  assert.deepEqual(whole(map, rendered, 3), span(source, "End"))
})

test("a renderer that emits an extra leaf or drops one still pairs the rest", () => {
  const source = "# Head\n\nfirst paragraph\n\nsecond paragraph\n\nthird paragraph\n\n- fourth item\n- fifth item\n"
  const texts = ["Head", "first paragraph", "second paragraph", "third paragraph", "fourth item", "fifth item"]
  const kinds = ["heading", "paragraph", "paragraph", "paragraph", "item", "item"]
  const full = texts.map((t, i) => leaf(kinds[i], t))
  const leaves = sourceLeaves(source)
  assert.deepEqual(Array.from(pair(full, leaves)), [0, 1, 2, 3, 4, 5])

  const extra = [...full.slice(0, 3), leaf("other", "injected widget text"), ...full.slice(3)]
  assert.deepEqual(Array.from(pair(extra, leaves)), [0, 1, 2, -1, 3, 4, 5])
  const extraMap = createMap(source, extra)
  assert.deepEqual(whole(extraMap, extra, 4), span(source, "third paragraph"))
  assert.deepEqual(whole(extraMap, extra, 6), span(source, "fifth item"))
  assert.equal(extraMap.toSource(3, 0), -1)

  const dropped = [...full.slice(0, 2), ...full.slice(3)]
  assert.deepEqual(Array.from(pair(dropped, leaves)), [0, 1, 3, 4, 5])
  const droppedMap = createMap(source, dropped)
  assert.deepEqual(whole(droppedMap, dropped, 2), span(source, "third paragraph"))
  assert.deepEqual(whole(droppedMap, dropped, 4), span(source, "fifth item"))
  assert.deepEqual(droppedMap.toRenderedRange(source.indexOf("second"), source.indexOf("second") + 6), [])

  const noisy = [leaf("cell", ""), ...full.slice(0, 2), leaf("cell", ""), ...full.slice(2)]
  assert.deepEqual(Array.from(pair(noisy, leaves)), [-1, 0, 1, -1, 2, 3, 4, 5])
})

test("pair treats long leaves containing one another as the same leaf", () => {
  const leaves = [{ kind: "item", start: 0, end: 1, text: "a long list item with enough characters" }, { kind: "paragraph", start: 2, end: 3, text: "tail" }]
  const rendered = [leaf("item", "a long list item with enough characters\nnested child text"), leaf("paragraph", "tail")]
  assert.deepEqual(Array.from(pair(rendered, leaves)), [0, 1])
})

test("align is monotonic and falls back to proportional mapping past the diff bound", () => {
  const source = "x".repeat(4000) + "\n"
  const text = "y".repeat(3000)
  const offsets = align(text, source, 0, 4000)
  assert.equal(offsets.length, text.length + 1)
  assert.equal(offsets[0], 0)
  assert.equal(offsets[text.length], 4000)
  for (let i = 1; i < offsets.length; i++) assert.ok(offsets[i] >= offsets[i - 1])
  const small = align("a b", "a  **b**", 0, 8)
  assert.deepEqual(Array.from(small), [0, 1, 5, 6])
  const absent = align("a<b", "a&lt;b", 0, 6)
  assert.deepEqual(Array.from(absent), [0, 1, 5, 6])
})

test("toRendered and toRenderedRange invert the mapping", () => {
  const source = "Alpha **bold** [link](http://x.test)\n\n- item two\n"
  const rendered = [leaf("paragraph", "Alpha bold link"), leaf("item", "item two")]
  const map = createMap(source, rendered)
  assert.deepEqual(map.toRendered(source.indexOf("bold")), { leaf: 0, char: 6 })
  assert.deepEqual(map.toRendered(source.indexOf("old")), { leaf: 0, char: 7 })
  assert.deepEqual(map.toRendered(source.indexOf("** [")), { leaf: 0, char: 10 })
  assert.deepEqual(map.toRendered(source.indexOf("two")), { leaf: 1, char: 5 })
  assert.deepEqual(map.toRendered(source.indexOf("](http")), { leaf: 0, char: 15 })
  assert.equal(map.toRendered(source.indexOf("\n\n") + 1), undefined)
  assert.deepEqual(map.toRenderedRange(0, source.length), [{ leaf: 0, from: 0, to: 15 }, { leaf: 1, from: 0, to: 8 }])
  assert.deepEqual(map.toRenderedRange(source.indexOf("bold"), source.indexOf("link") + 2), [{ leaf: 0, from: 6, to: 13 }])
  assert.deepEqual(map.toRenderedRange(source.indexOf("**bold"), source.indexOf("**bold") + 2), [])
})

test("toSourceRange then toRenderedRange returns the selected rendered spans", () => {
  const source = [
    "# Mixed *doc* & more", "", "Plain **bold text** and [a link](http://x.test) with `code` &lt;tag&gt; 你好 🎉 done", "",
    "- tight one", "- tight **two**", "  - nested three", "", "```js", "let x = 1", "  y(x)", "```", "",
    "| h1 | h2 |", "|----|----|", "| c1 | c2 |", "", "> quoted *words*", "> here", "",
  ].join("\n")
  const rendered = [
    leaf("heading", "Mixed doc & more"), leaf("paragraph", "Plain bold text and a link with code <tag> 你好 🎉 done"),
    leaf("item", "tight one"), leaf("item", "tight two"), leaf("item", "nested three"), leaf("code", "let x = 1\n  y(x)\n"),
    leaf("cell", "h1"), leaf("cell", "h2"), leaf("cell", "c1"), leaf("cell", "c2"), leaf("paragraph", "quoted words\nhere"),
  ]
  const map = createMap(source, rendered)
  const words = rendered.map((l) => [...l.text.matchAll(/\S+/g)].map((m) => [m.index, m.index + m[0].length]))
  let checked = 0
  rendered.forEach((l, i) => {
    for (const [a, b] of words[i]) {
      const r = map.toSourceRange({ leaf: i, char: a }, { leaf: i, char: b })
      assert.ok(r, `${l.text.slice(a, b)} maps`)
      assert.deepEqual(map.toRenderedRange(r.start, r.end), [{ leaf: i, from: a, to: b }], `word ${JSON.stringify(l.text.slice(a, b))}`)
      checked++
    }
    if (i + 1 < rendered.length && words[i].length && words[i + 1].length) {
      const [a] = words[i][0]
      const [, b] = words[i + 1].at(-1)
      const r = map.toSourceRange({ leaf: i, char: a }, { leaf: i + 1, char: b })
      assert.deepEqual(map.toRenderedRange(r.start, r.end), [
        { leaf: i, from: a, to: rendered[i].text.trimEnd().length },
        { leaf: i + 1, from: 0, to: b },
      ])
    }
  })
  assert.equal(checked, words.flat().length)
})

test("createMap on a large generated document stays fast", () => {
  const source = []
  const rendered = []
  let size = 0
  for (let i = 0; size < 1 << 20; i++) {
    const before = source.length
    source.push(`## Section ${i}`, "", `Paragraph ${i} with **bold ${i}** and [link ${i}](http://example.com/${i}) plus \`code\` &amp; more.`, "")
    rendered.push(leaf("heading", `Section ${i}`), leaf("paragraph", `Paragraph ${i} with bold ${i} and link ${i} plus code & more.`))
    if (i % 4 === 0) {
      source.push(`- item a ${i}`, `- item b *${i}*`, "")
      rendered.push(leaf("item", `item a ${i}`), leaf("item", `item b ${i}`))
    }
    if (i % 8 === 0) {
      source.push("| col a | col b |", "|---|---|", `| x${i} | y${i} |`, "", "```", `code line ${i}`, "```", "")
      rendered.push(leaf("cell", "col a"), leaf("cell", "col b"), leaf("cell", `x${i}`), leaf("cell", `y${i}`), leaf("code", `code line ${i}\n`))
    }
    for (let k = before; k < source.length; k++) size += source[k].length + 1
  }
  const text = source.join("\n")
  const t0 = performance.now()
  const map = createMap(text, rendered)
  const elapsed = performance.now() - t0
  assert.ok(elapsed < 1500, `createMap took ${elapsed.toFixed(0)} ms`)
  const last = rendered.length - 1
  const n = rendered[last].text.match(/\d+/)[0]
  const r = whole(map, rendered, last)
  assert.equal(text.slice(r.start, r.end), `Paragraph ${n} with **bold ${n}** and [link ${n}](http://example.com/${n}) plus \`code\` &amp; more.`)
  const mid = rendered.findIndex((l) => l.text.startsWith("Paragraph 1000 "))
  const m = select(map, rendered, mid, "bold 1000")
  assert.equal(text.slice(m.start, m.end), "bold 1000")
})
