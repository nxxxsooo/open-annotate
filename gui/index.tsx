import { Plugin } from "@opencode/plugin/gui"
import { definition } from "./definition"
import { setup } from "./window"

export default Plugin.define({ ...definition, setup })
