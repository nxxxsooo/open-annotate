import { Plugin } from "@opencode/plugin"
import { registerConfiguration } from "./configuration.mjs"
import { registerReview } from "./review-server.mjs"
import { createServerTargets } from "./server-targets.mjs"

export default Plugin.define({
  id: "opencode-annotate",
  async setup(context) {
    await registerConfiguration(context)
    await registerReview(context)
    const targets = createServerTargets(context)
    return () => targets.dispose()
  },
})
