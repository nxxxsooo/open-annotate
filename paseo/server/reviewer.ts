import { constants } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join, resolve } from "node:path";

export function reviewEnvironment(directory: string) {
  return {
    PLANNOTATOR_DATA_DIR: join(directory, "data"),
    PLANNOTATOR_FEEDBACK_HISTORY: "0",
    PLANNOTATOR_TUI_SEND_INTENT: join(directory, "send-intent"),
  };
}

export function reviewLaunch(binary: string, snapshot: string, directory: string) {
  const assignments = Object.entries(reviewEnvironment(directory)).map(([key, value]) => `${key}=${value}`);
  return {
    command: "/usr/bin/env",
    args: [...assignments, binary, snapshot],
    name: "Annotate",
  };
}

async function isExecutable(file: string) {
  try {
    if (!(await stat(file)).isFile()) return false;
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function resolveReviewer(
  plugins: Readonly<Record<string, object>> = {},
  {
    platform = process.platform,
    arch = process.arch,
    path = process.env.PATH ?? "",
    readManifest = (file: string) => readFile(file, "utf8"),
    executable = isExecutable,
  }: {
    platform?: string;
    arch?: string;
    path?: string;
    readManifest?: (file: string) => Promise<string>;
    executable?: (file: string) => Promise<boolean>;
  } = {},
) {
  if (platform !== "darwin" && platform !== "linux") {
    throw new Error("Annotate TUI requires a macOS or Linux Paseo host.");
  }
  for (const plugin of Object.values(plugins)) {
    if (!("path" in plugin) || typeof plugin.path !== "string" || !isAbsolute(plugin.path)) continue;
    const manifest: unknown = await readManifest(join(plugin.path, "paseo-plugin.json"))
      .then((text) => JSON.parse(text))
      .catch(() => null);
    if (!manifest || typeof manifest !== "object" || !("id" in manifest) || manifest.id !== "open-annotate") continue;
    const binary = resolve(plugin.path, "..", "tui", "bin", `${platform}-${arch}`, "annotate-tui");
    if (await executable(binary)) return binary;
  }
  for (const directory of path.split(delimiter)) {
    if (!directory) continue;
    const binary = resolve(directory, "annotate-tui");
    if (await executable(binary)) return binary;
  }
  throw new Error("Build Annotate TUI (npm run build:tui) or put annotate-tui on PATH.");
}
