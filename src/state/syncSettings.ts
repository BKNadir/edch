// Settings of the data sharing services (Sync page): EDDN, EDSM and Inara, with the API keys, and
// the Discord servers linked to EDCH's bot (EDCH-Discord, Settings → Discord) with the member's
// key for each. The keys never leave the PC (not sent to phones, never written to the logs).

/**
 * What EDCH shares with EDDN, EDSM and Inara (the switch in the top bar):
 * - "normal": everything each enabled service takes;
 * - "invisible": nothing at all, not even with EDDN (public data is still read).
 */
export type ShareMode = "normal" | "invisible";

/** The share mode EDCH starts in: always invisible or normal, or the last one used. */
export type StartShareMode = ShareMode | "last";

export interface SyncSettings {
  /** What is shared with the three services. */
  shareMode: ShareMode;
  /** The mode at start-up: invisible (the default), normal, or the last one used. */
  startShareMode: StartShareMode;
  eddn: boolean;
  edsm: boolean;
  edsmCommander: string;
  edsmKey: string;
  inara: boolean;
  inaraKey: string;
  /** Send BGS reports to the linked Discord servers' bots (off until the member ticks it). */
  discord: boolean;
  /** The Discord servers linked, one key each (a new key for a server replaces its old one). */
  discordLinks: DiscordLink[];
  /**
   * The linked server shown first (its id): its objectives and factions come first, and it wins
   * when two servers follow the same faction. Empty: the first linked.
   */
  discordPrimary: string;
  /**
   * When BGS reports go to the bot: right after a new action or arrival ("now", a few seconds to
   * group a burst), or every 5 or 15 minutes. What the squadron saw comes back at the same time.
   */
  discordEvery: DiscordEvery;
}

/** A Discord server linked to EDCH. */
export interface DiscordLink {
  /** The key `/bgs link` gave the member ("edch1.…"): it names the bot, server and member. */
  key: string;
  /**
   * A squadron's own bot the member confirmed ("https://host"); empty for the shared bot. EDCH
   * reaches no other bot address.
   */
  bot: string;
}

/** How often the BGS reports go to the squadron's Discord bot. */
export type DiscordEvery = "now" | "5min" | "15min";

export const DEFAULT_SYNC: SyncSettings = {
  shareMode: "invisible",
  startShareMode: "invisible",
  eddn: true,
  edsm: false,
  edsmCommander: "",
  edsmKey: "",
  inara: false,
  inaraKey: "",
  discord: false,
  discordLinks: [],
  discordPrimary: "",
  discordEvery: "now",
};

/**
 * The Sync settings as saved, with the mode EDCH starts in: the chosen start mode, or the last one
 * used. The former "bgs" mode (it shared everything but the BGS data) becomes invisible.
 */
export function startSyncSettings(saved: Partial<SyncSettings> | undefined): SyncSettings {
  const { discordKey, discordBot, ...rest } = (saved ?? {}) as Partial<SyncSettings> & {
    discordKey?: unknown;
    discordBot?: unknown;
  };
  const sync = { ...DEFAULT_SYNC, ...rest };
  sync.discordLinks = discordLinksOf(sync.discordLinks, discordKey, discordBot);
  if (typeof sync.discordPrimary !== "string") sync.discordPrimary = "";
  const start: StartShareMode = ["normal", "invisible", "last"].includes(sync.startShareMode)
    ? sync.startShareMode
    : "invisible";
  const last: ShareMode = sync.shareMode === "normal" ? "normal" : "invisible";
  return { ...sync, startShareMode: start, shareMode: start === "last" ? last : start };
}

/**
 * The saved links, checked; settings saved before several servers could be linked held one key
 * (`discordKey`, with `discordBot`): it becomes the first link.
 */
export function discordLinksOf(saved: unknown, oldKey?: unknown, oldBot?: unknown): DiscordLink[] {
  const links = Array.isArray(saved)
    ? saved
        .filter((l) => l && typeof l.key === "string" && l.key.trim())
        .map((l) => ({ key: l.key.trim(), bot: typeof l.bot === "string" ? l.bot : "" }))
    : [];
  if (!links.length && typeof oldKey === "string" && oldKey.trim())
    links.push({ key: oldKey.trim(), bot: typeof oldBot === "string" ? oldBot : "" });
  return links.slice(0, 20);
}
