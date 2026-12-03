import type { PluginTerminalCreateRequest } from "@getpaseo/plugin/server";

export type TerminalLaunches = Map<string, { binary: string; env: Record<string, string> }>;

export function terminalReviewEnvironment(pending: TerminalLaunches, request: PluginTerminalCreateRequest) {
  if (request.args.length !== 1) return;
  const launch = pending.get(request.args[0]);
  if (launch && request.command === launch.binary) {
    return { ...request, env: { ...request.env, ...launch.env } };
  }
}
