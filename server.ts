import { Plugin } from "@opencode/plugin"
import { registerConfiguration } from "./configuration.mjs"
import { registerReview } from "./review-server.mjs"

export default Plugin.define({
  id: "opencode-annotate",
  async setup(context) {
    await registerConfiguration(context)
    await registerReview(context)
  },
})
