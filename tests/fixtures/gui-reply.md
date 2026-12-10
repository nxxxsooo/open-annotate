# Release plan

Alpha **bold** paragraph with `code`, a [link](https://example.com), an entity &lt;tag&gt; &amp; more,
and a soft-wrapped second line. 中文段落：**题库：**把内容整理好 😀。

## Steps

1. First step with *emphasis*
2. Second step
   - nested bullet one
   - nested bullet two with `inline`

   ```sh
   echo "inside item"
   ```
3. Third step

- [ ] open task
- [x] finished task

> Quoted line one
> continues here.

| Name | Value |
|------|-------|
| a    | 1     |
| b    |       |

```ts
const x = 1
function greet(name: string) {
  return `hello ${name}`
}
```

```mermaid
flowchart LR
  A[API] -->|Read| B[Store]
  subgraph backend [Backend]
    B --> C[(DB)]
  end
```

```mermaid
sequenceDiagram
  Alice->>Bob: Hello
  Bob-->>Alice: Hi
```

Loose list:

- loose one

- loose two

Final paragraph.
