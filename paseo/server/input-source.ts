import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { promisify } from "node:util";

const execute = promisify(execFile);
const slashSaver = "/Applications/Slash Saver.app/Contents/MacOS/SlashSaver";

export function createInputSource({
  platform = process.platform,
  access = accessSync,
  run = async (command: string, args: string[]) => (await execute(command, args, { timeout: 3000 })).stdout,
} = {}) {
  const command = platform === "darwin" ? findHelper() : undefined;

  function findHelper() {
    try {
      access(slashSaver, constants.X_OK);
      return slashSaver;
    } catch {
      return undefined;
    }
  }

  async function quietly(args: string[]) {
    if (!command) return;
    try {
      return (await run(command, ["input-source", ...args])).trim() || undefined;
    } catch {
      return undefined;
    }
  }

  return {
    command,
    ascii: () => quietly(["ascii"]),
    select: (id: string | undefined) => id ? quietly(["select", id]) : Promise.resolve(undefined),
  };
}

// Overlapping reviews share one capture of the original input source.
export function holdAscii(inputSource: ReturnType<typeof createInputSource>) {
  let count = 0;
  let previous: string | undefined;
  let pending: Promise<unknown> = Promise.resolve();

  function queue<T>(step: () => Promise<T>) {
    const next = pending.then(step);
    pending = next;
    return next;
  }

  return () => queue(async () => {
    if (count++ === 0) previous = await inputSource.ascii();
    const env: Record<string, string> = inputSource.command && previous ? {
      PLANNOTATOR_TUI_INPUT_SOURCE: inputSource.command,
      PLANNOTATOR_TUI_TEXT_INPUT_SOURCE: previous,
    } : {};
    let released = false;
    return {
      env,
      release: () => queue(async () => {
        if (released) return;
        released = true;
        if (--count === 0) {
          const restore = previous;
          previous = undefined;
          await inputSource.select(restore);
        }
      }),
    };
  });
}
