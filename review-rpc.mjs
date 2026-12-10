// The desktop window imports this contract object into the browser bundle, so this file
// stays free of imports and Node APIs. Implementations live in review-server.mjs.
const rejected = {
  type: "object",
  properties: { message: { type: "string" } },
  required: ["message"], additionalProperties: false,
}
const errors = { rejected }

const rangeNote = {
  type: "object",
  properties: {
    start: { type: "integer" }, end: { type: "integer" },
    kind: { type: "string" }, body: { type: "string" },
  },
  required: ["start", "end", "kind", "body"], additionalProperties: false,
}
const targetNote = {
  type: "object",
  properties: { target: { type: "integer" }, kind: { type: "string" }, body: { type: "string" } },
  required: ["target", "kind", "body"], additionalProperties: false,
}

export const reviewRPC = {
  id: "annotate.review",
  methods: {
    document: {
      input: {
        type: "object",
        properties: { directory: { type: "string" }, path: { type: "string" } },
        required: ["directory", "path"], additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          text: { type: "string" }, filePath: { type: "string" },
          sourceHash: { type: "string" }, snapshot: { type: "string" },
        },
        required: ["text", "filePath", "sourceHash", "snapshot"], additionalProperties: false,
      },
      errors,
    },
    eligible: {
      input: {
        type: "object",
        properties: { directory: { type: "string" }, paths: { type: "array", items: { type: "string" } } },
        required: ["directory", "paths"], additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          files: {
            type: "array",
            items: {
              type: "object",
              properties: { path: { type: "string" }, value: { type: "string" } },
              required: ["path", "value"], additionalProperties: false,
            },
          },
        },
        required: ["files"], additionalProperties: false,
      },
      errors,
    },
    targets: {
      input: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"], additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          targets: {
            type: "array",
            items: {
              type: "object",
              properties: {
                index: { type: "integer" }, block: { type: "integer" }, line: { type: "integer" },
                label: { type: "string" }, kind: { type: "string" }, id: { type: "string" },
                from: { type: "string" }, to: { type: "string" },
                start: { type: "integer" }, end: { type: "integer" },
              },
              required: ["index", "kind", "start", "end"], additionalProperties: true,
            },
          },
        },
        required: ["targets"], additionalProperties: false,
      },
      errors,
    },
    feedback: {
      input: {
        type: "object",
        properties: {
          snapshot: { type: "string" }, text: { type: "string" },
          notes: { type: "array", items: { oneOf: [rangeNote, targetNote] } },
        },
        required: ["snapshot", "text", "notes"], additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { feedback: { type: "string" }, count: { type: "integer" } },
        required: ["feedback", "count"], additionalProperties: false,
      },
      errors,
    },
  },
  events: {},
}
