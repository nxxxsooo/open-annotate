import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ReviewTheme } from "../shared/review.ts";

const execute = promisify(execFile);
const toolbarKeys = /^toolbar_(?:images|image_protocol|image_cell_size)\s*=/;
const markdownKeys = /^(?:heading|code|link|link-text|quote|strong|emphasis|list-item|list-number|rule)\s*=/;

function hex(value: string, role: string, background?: string) {
  let color = value.trim().toLowerCase();
  if (/^#[0-9a-f]{3,4}$/.test(color)) color = `#${[...color.slice(1)].map((digit) => digit.repeat(2)).join("")}`;
  if (/^#[0-9a-f]{6}$/.test(color)) return color;
  if (background && /^#[0-9a-f]{8}$/.test(color)) {
    const alpha = parseInt(color.slice(7), 16) / 255;
    return `#${[1, 3, 5].map((offset) => {
      const channel = parseInt(color.slice(offset, offset + 2), 16);
      const base = parseInt(background.slice(offset, offset + 2), 16);
      return Math.round(channel * alpha + base * (1 - alpha)).toString(16).padStart(2, "0");
    }).join("")}`;
  }
  throw new Error(`Paseo theme color ${role} must resolve to a hexadecimal color.`);
}

function luminance(color: string) {
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => {
    const channel = parseInt(color.slice(1 + index * 2, 3 + index * 2), 16) / 255;
    const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    return sum + weight * linear;
  }, 0);
}

function contrast(first: string, second: string) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function reviewPalette({ colors }: ReviewTheme) {
  const background = hex(colors.surface0, "surface0");
  const color = (role: keyof typeof colors) => hex(colors[role], role, background);
  const foreground = color("foreground");
  const accent = color("accent");
  const accentForeground = color("accentForeground");
  const sent = color("statusSuccess");
  const blocked = color("statusWarning");
  const toolbar = color("surface2");
  const focusedContrast = contrast(accent, accentForeground);
  const focused = focusedContrast < 4.5 && contrast(accent, foreground) > focusedContrast
    ? foreground : accentForeground;
  const legibility = (label: string) => Math.min(...[accent, sent, blocked].map((fill) => contrast(fill, label)));
  const sendForeground = [foreground, accentForeground].reduce(
    (best, label) => legibility(label) > legibility(best) ? label : best, background,
  );
  return {
    // Halfway between black and white in contrast, not in encoded RGB.
    mode: luminance(background) > Math.sqrt(1.05 * 0.05) - 0.05 ? "light" : "dark",
    colors: {
      foreground, background, muted: color("foregroundMuted"), border: color("border"), accent,
      block: color("surface1"), toolbar, "comment-bg": toolbar, send: accent, cursor: accent,
      selection: accent, "cursor-fg": focused, "selection-fg": focused, sent, "looks-good": sent,
      blocked, comment: blocked, delete: color("statusDanger"), "send-fg": sendForeground,
    },
  };
}

// `annotate-tui config` serializes single-line [ui] options and puts [colors] last.
export function rewriteConfig(normalized: string, chrome?: Record<string, string>) {
  const marker = normalized.lastIndexOf("\n[colors]\n");
  const uiStart = normalized.indexOf("\n[ui]\n");
  const uiEnd = normalized.indexOf("\n[", uiStart + 1);
  if (marker < 0 || uiStart < 0 || uiEnd < 0 || uiEnd > marker) {
    throw new Error("Annotate TUI did not return its UI and color configuration.");
  }
  const ui = normalized.slice(uiStart, uiEnd).split("\n").filter((line) => !toolbarKeys.test(line));
  const preserved = chrome ? normalized.slice(marker + "\n[colors]\n".length).trim().split("\n").filter((line) => {
    const role = line.split("=")[0].trim();
    // Omitting Markdown overrides selects the reviewer's built-in palette for this mode.
    return role && !Object.hasOwn(chrome, role) && !markdownKeys.test(line);
  }) : [];
  const palette = Object.entries(chrome ?? {}).map(([role, value]) => `${role} = "${value}"`);
  return `${normalized.slice(0, uiStart)}${ui.join("\n")}${normalized.slice(uiEnd, marker)}\n[colors]\n${[...preserved, ...palette].join("\n")}\n`;
}

export async function prepareReviewTheme(
  binary: string, directory: string, env: Record<string, string>, theme: ReviewTheme | undefined, signal: AbortSignal,
) {
  const { mode, colors } = theme ? reviewPalette(theme) : { mode: "auto", colors: undefined };
  const themedEnv = { ...env, PLANNOTATOR_TUI_THEME: mode };
  const config = async (overrides: NodeJS.ProcessEnv) => (await execute(binary, ["config"], {
    cwd: directory, env: { ...process.env, ...overrides }, signal, timeout: 15000, maxBuffer: 1024 * 1024,
  })).stdout;
  const filename = join(directory, "theme.toml");
  await writeFile(filename, rewriteConfig(await config(themedEnv), colors), { mode: 0o600 });
  const result = { ...themedEnv, PLANNOTATOR_TUI_CONFIG: filename };
  const effective = (await config(result)).split("\n");
  if (effective.some((line) => toolbarKeys.test(line)) || !effective.includes(`theme = "${mode}"`)) {
    throw new Error("Annotate TUI did not apply the Paseo theme and text toolbar.");
  }
  for (const [role, value] of Object.entries(colors ?? {})) {
    if (!effective.includes(`${role} = "${value}"`)) {
      throw new Error(`Annotate TUI did not apply ${role}. Its launcher must honor PLANNOTATOR_TUI_CONFIG.`);
    }
  }
  return result;
}
