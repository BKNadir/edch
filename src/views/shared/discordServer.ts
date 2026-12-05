// How a linked Discord server is named on the pages (Settings → Discord, Sync, BGS objectives):
// its name, or its bot's address until the bot answered, the member's rank there, the button
// opening its #edch-bgs channel and the loader shown while EDCH asks it for news.

import { openUrl } from "../../platform/bridge.js";
import { t } from "../../platform/i18n.js";
import { h, icon } from "../../ui/dom.js";
import type { LinkStatus, LinkedServer } from "../../features/bgs/botSync.js";

/** A small Discord logo opening the server's #edch-bgs channel (nothing until the bot gave the link). */
export function discordButton(status: LinkStatus): HTMLElement | null {
  const url = status.bgsUrl;
  if (!url) return null;
  const label = t("discord.openChannel");
  return h(
    "button.icon-btn.discord-open",
    { title: label, "aria-label": label, onclick: () => openUrl(url) },
    icon("discord"),
  );
}

/** The small loader while EDCH asks the server for news (what is shown meanwhile is the last known). */
export function updating(status: LinkStatus): HTMLElement | null {
  if (status.state !== "waiting" && status.state !== "sending") return null;
  const label = t("discord.updating");
  return h("span.spinner", { title: label, role: "status", "aria-label": label });
}

/** The label of each rank on a server. */
export const RANK_LABELS = (): Record<string, string> => ({
  admin: t("discord.rankAdmin"),
  manager: t("discord.rankManager"),
  member: t("discord.rankMember"),
});

/** A server's name, or its bot's address until the bot answered. */
export const serverName = (server: LinkedServer) =>
  server.status.serverName ?? t("discord.serverUnnamed", { host: new URL(server.claims.bot).host });
