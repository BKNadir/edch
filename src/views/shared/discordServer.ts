// How a linked Discord server is named on the pages (Settings → Discord, Sync, BGS objectives):
// its name, or its bot's address until the bot answered, and the member's rank there.

import { t } from "../../platform/i18n.js";
import type { LinkedServer } from "../../features/bgs/botSync.js";

/** The label of each rank on a server. */
export const RANK_LABELS = (): Record<string, string> => ({
  admin: t("discord.rankAdmin"),
  manager: t("discord.rankManager"),
  member: t("discord.rankMember"),
});

/** A server's name, or its bot's address until the bot answered. */
export const serverName = (server: LinkedServer) =>
  server.status.serverName ?? t("discord.serverUnnamed", { host: new URL(server.claims.bot).host });
