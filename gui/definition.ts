import { Schema } from "effect"
import { Plugin, Store } from "@opencode/plugin/gui"
import { en, zh } from "./i18n.mjs"

const Note = Schema.Struct({
  id: Schema.String,
  start: Schema.Number,
  end: Schema.Number,
  kind: Schema.String,
  body: Schema.String,
  created: Schema.Number,
  target: Schema.optional(Schema.Number),
  label: Schema.optional(Schema.String),
  sent: Schema.optional(Schema.Boolean),
})

const Review = Schema.Struct({
  id: Schema.String,
  key: Schema.String,
  opened: Schema.Number,
  snapshot: Schema.String,
  text: Schema.String,
  source: Schema.Struct({
    id: Schema.optional(Schema.String),
    filePath: Schema.optional(Schema.String),
    sourceHash: Schema.optional(Schema.String),
    selection: Schema.optional(Schema.Boolean),
    progress: Schema.optional(Schema.Boolean),
  }),
  notes: Schema.Array(Note),
})

export type Note = typeof Note.Type
export type Review = typeof Review.Type

export const definition = Plugin.define({
  stores: { reviews: Store.session(Schema.Struct({ reviews: Schema.Array(Review) }), { reviews: [] }) },
  i18n: { en, zh, zht: zh },
})
