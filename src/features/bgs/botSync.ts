// Sending the member's BGS work to the Discord servers they linked (EDCH-Discord, one key per
// server, Settings → Discord): only when the member ticked "Send BGS reports". Right after a new
// action or arrival, or every 5 or 15 minutes (the member's choice, `discordEvery`), and on
// request, the actions since the last report that concern the factions each server follows go
// to that server's bot, one report per faction, with the systems visited where one of them is
// (features/bgs/report.ts); a bot counts an action sent twice once, so a retry is harmless. Then
// what each server's members saw comes back (state/bgsShared.ts) for the BGS page.
// At the same time, even without reports, each server's name, link, objectives and what the member
// may do there are read (BGS page, Settings → Discord).
// This is the only place BGS data leaves the PC in BGS or Invisible mode: the member chose these
// bots, which write to their servers' own Discord channels.

import { SOFTWARE_VERSION } from "../../platform/version.js";
import { log } from "../../platform/logger.js";
import { trustBots } from "../../platform/bridge.js";
import {
  BotError,
  DISCORD_CHANNEL_LINK,
  botConfig,
  botObjectiveOf,
  botObjectives,
  botSystems,
  readBotKey,
  sendBotReport,
  type BotKey,
  type BotObjective,
  type BotRank,
} from "../../services/discordBot.js";
import { recordShared } from "../../state/bgsShared.js";
import type { Store } from "../../state/store.js";
import type { DiscordEvery, DiscordLink, SyncSettings } from "../../state/syncSettings.js";
import { isHistoryRead } from "../missions/live.js";
import { bgsReport, systemsSeen } from "./report.js";

/** The periods of the "every 5 / 15 minutes" choices; "now" also checks every 15 minutes. */
const PERIOD_MS: Record<DiscordEvery, number> = { now: 15 * 60_000, "5min": 5 * 60_000, "15min": 15 * 60_000 };
/** "Now": the report goes this soon after an action or arrival (a burst makes one report). */
const SOON_MS = 5_000;
/** How often the timer looks whether a report is due. */
const TICK_MS = 30_000;
/** Lines kept for the Sync page's activity list. */
const MAX_LOG = 40;
/** The first report goes back this far at most (the journal holds 60 days). */
const FIRST_REPORT_DAYS = 7;
/** Actions per call: the bot accepts up to 2000. */
const CHUNK = 1500;
/** Systems per report: the bot accepts up to 200. */
const MAX_SYSTEMS = 200;
const SENT_KEY = "edch.discord.sent";
/** What each linked server said last time, shown at start-up until it answers again. */
const SERVERS_KEY = "edch.discord.servers";

/** What the Sync page shows: every linked server together. */
export interface BotSyncStatus {
  state: "off" | "sending" | "ok" | "error";
  /** When the last report went out. */
  lastSent?: string;
  /** Actions sent by the last round. */
  lastCount?: number;
  /** A server's refusal or "unavailable" (translated as `discordError.<code>`). */
  error?: string;
}

/** Where the reports stand, all servers together (updated by `sendBgsNow`). */
export const botSync: BotSyncStatus = { state: "off" };

/** One linked server as EDCH last heard from it. */
export interface LinkStatus {
  guildId: string;
  state: "waiting" | "sending" | "ok" | "error";
  serverName?: string;
  /** Opens the server's #edch-bgs in Discord. */
  bgsUrl?: string;
  rank: BotRank;
  /** The factions the server follows, the default first. */
  factions: string[];
  objectives: BotObjective[];
  lastSent?: string;
  lastCount?: number;
  error?: string;
}

/** Each linked server's status, by server id. */
export const botLinks = new Map<string, LinkStatus>();

/** What is kept of a server between sessions: what its bot said, nothing the member typed. */
type KeptServer = Pick<LinkStatus, "serverName" | "bgsUrl" | "rank" | "factions" | "objectives">;

/** The server as its bot last described it (an empty object when unknown or unreadable). */
function keptServer(guildId: string): Partial<KeptServer> {
  try {
    const kept = JSON.parse(localStorage.getItem(SERVERS_KEY) ?? "{}")[guildId];
    if (!kept || typeof kept !== "object") return {};
    return {
      serverName: typeof kept.serverName === "string" ? kept.serverName : undefined,
      bgsUrl: typeof kept.bgsUrl === "string" && DISCORD_CHANNEL_LINK.test(kept.bgsUrl) ? kept.bgsUrl : undefined,
      rank: kept.rank === "admin" || kept.rank === "manager" ? kept.rank : "member",
      factions: Array.isArray(kept.factions) ? kept.factions.filter((f: unknown) => typeof f === "string") : [],
      objectives: Array.isArray(kept.objectives)
        ? kept.objectives.map(botObjectiveOf).filter((o: BotObjective | null): o is BotObjective => o !== null)
        : [],
    };
  } catch {
    return {};
  }
}

/** Keeps what the linked servers said, so the next start shows it at once (unlinked ones dropped). */
function keepServers(servers: LinkedServer[]) {
  const kept: Record<string, KeptServer> = {};
  for (const { status } of servers)
    if (status.serverName)
      kept[status.guildId] = {
        serverName: status.serverName,
        bgsUrl: status.bgsUrl,
        rank: status.rank,
        factions: status.factions,
        objectives: status.objectives,
      };
  try {
    localStorage.setItem(SERVERS_KEY, JSON.stringify(kept));
  } catch {
    // Not kept: the next start waits for the bots, as before.
  }
}

/** A linked server: its link (key, confirmed bot), what the key says, and its status. */
export interface LinkedServer {
  link: DiscordLink;
  claims: BotKey;
  status: LinkStatus;
}

/** The server id of the primary link: the one chosen, or the first linked. */
export function primaryServer(sync: Pick<SyncSettings, "discordLinks" | "discordPrimary">): string | undefined {
  const ids = sync.discordLinks.map((l) => readBotKey(l.key)?.guildId).filter((id): id is string => Boolean(id));
  return ids.includes(sync.discordPrimary) ? sync.discordPrimary : ids[0];
}

/** The linked servers, the primary first (keys that can't be read left out). */
export function linkedServers(sync: Pick<SyncSettings, "discordLinks" | "discordPrimary">): LinkedServer[] {
  const primary = primaryServer(sync);
  const servers: LinkedServer[] = [];
  for (const link of sync.discordLinks) {
    const claims = readBotKey(link.key);
    if (!claims) continue;
    let status = botLinks.get(claims.guildId);
    if (!status) {
      status = {
        guildId: claims.guildId,
        state: "waiting",
        rank: "member",
        factions: [],
        objectives: [],
        ...keptServer(claims.guildId),
      };
      botLinks.set(claims.guildId, status);
    }
    servers.push({ link, claims, status });
  }
  return servers.sort((a, b) => Number(b.claims.guildId === primary) - Number(a.claims.guildId === primary));
}

/** The confirmed bots, for the Rust side (it reaches only those and the shared one). */
export function trustLinkedBots(sync: Pick<SyncSettings, "discordLinks">) {
  const bots = [...new Set(sync.discordLinks.map((l) => l.bot).filter(Boolean))];
  void trustBots(bots).catch(() => undefined);
}

/** One exchange with a bot, for the Sync page's activity list (nothing private in it). */
export interface BotLogEntry {
  at: number;
  ok: boolean;
  /** "report" (sent), or "systems" (received from the squadron). */
  what: "report" | "systems";
  /** Actions sent, or systems received. */
  count: number;
  /** Systems sent with the report. */
  systems?: number;
  /** The server's name, when known. */
  server?: string;
  /** The refusal or "unavailable" (translated as `discordError.<code>`). */
  error?: string;
}

/** The exchanges with the bots this session, newest first, and their counts. */
export const botLog: { entries: BotLogEntry[]; sent: number; failed: number } = { entries: [], sent: 0, failed: 0 };

function logBot(entry: Omit<BotLogEntry, "at">) {
  botLog.entries.unshift({ at: Date.now(), ...entry });
  botLog.entries.length = Math.min(botLog.entries.length, MAX_LOG);
  if (entry.ok) botLog.sent += 1;
  else botLog.failed += 1;
}

/** The chosen period, an unknown value (an older or edited setting) read as "now". */
export const discordEvery = (value: unknown): DiscordEvery => (value === "5min" || value === "15min" ? value : "now");

/** When the last round was attempted (this session), for the periods. */
let lastAttempt = 0;

/** When the last report for this member and server ended (per key's server and member). */
function lastSentFor(id: string): string | undefined {
  try {
    const all = JSON.parse(localStorage.getItem(SENT_KEY) ?? "{}");
    return typeof all[id] === "string" && Number.isFinite(Date.parse(all[id])) ? all[id] : undefined;
  } catch {
    return undefined;
  }
}

function setLastSent(id: string, at: string) {
  try {
    const all = JSON.parse(localStorage.getItem(SENT_KEY) ?? "{}");
    all[id] = at;
    localStorage.setItem(SENT_KEY, JSON.stringify(all));
  } catch {
    // Not saved: the next report starts further back, the bot skips what it already has.
  }
}

let running = false;

/** What a server is, what the member may do there and its objectives, from its bot. */
async function readServer(server: LinkedServer) {
  const { link, status } = server;
  const config = await botConfig(link.key);
  Object.assign(status, {
    serverName: config.serverName,
    bgsUrl: config.bgsUrl,
    rank: config.rank,
    factions: config.factions,
  });
  status.objectives = await botObjectives(link.key);
}

/** One server: what it is and its objectives, then (when the member sends reports) the report. */
async function syncServer(store: Store, server: LinkedServer, sendReports: boolean): Promise<number> {
  const { link, claims, status } = server;
  await readServer(server);
  const config = { factions: status.factions };
  if (!sendReports || !config.factions.length) return 0;
  const id = `${claims.guildId}:${claims.userId}`;
  const factions = config.factions;
  const now = Date.now();
  const to = new Date(now).toISOString();
  const oldest = new Date(now - FIRST_REPORT_DAYS * 86_400_000).toISOString();
  const last = lastSentFor(id);
  const from = last && last > oldest ? last : oldest;
  let sent = 0;
  const systemsSent = systemsSeen(store.state.activity.bgs.observed, factions, from, to).length;
  log.debug("discord", `Report: ${factions.length} faction(s), ${systemsSent} system(s) seen since ${from}`);
  // The systems seen go once, with the first faction's report (the bot keeps those where any
  // followed faction is). Only the journal's own visits: never what others shared.
  let systems = systemsSeen(store.state.activity.bgs.observed, factions, from, to).slice(-MAX_SYSTEMS);
  for (const faction of factions) {
    const report = bgsReport(store.state.activity.bgs.actions, faction, from, to, SOFTWARE_VERSION);
    for (let start = 0; start < report.actions.length || systems.length; start += CHUNK) {
      sent += await sendBotReport(link.key, {
        ...report,
        actions: report.actions.slice(start, start + CHUNK),
        ...(systems.length ? { systems } : {}),
      });
      systems = [];
    }
  }
  if (sent || systemsSent)
    logBot({
      ok: true,
      what: "report",
      count: sent,
      systems: Math.min(systemsSent, MAX_SYSTEMS),
      server: status.serverName,
    });
  // What the squadron saw, for the BGS page (kept between sessions; servers merged, newest wins).
  const received = await botSystems(link.key);
  recordShared(received);
  logBot({ ok: true, what: "systems", count: received.length, server: status.serverName });
  log.debug("discord", `Systems received from a server: ${received.length}`);
  // Only once every faction went out: after a failure, the next try covers the same period.
  setLastSent(id, to);
  Object.assign(status, { lastSent: to, lastCount: sent });
  if (sent) log.info("discord", `BGS report sent: ${sent} actions`);
  return sent;
}

/** Sends what is new now to each linked server, and reads their objectives. */
export async function sendBgsNow(store: Store): Promise<void> {
  const settings = store.state.settings.sync;
  const servers = linkedServers(settings);
  if (!servers.length) {
    Object.assign(botSync, { state: "off", error: undefined });
    return;
  }
  // Not before the journal archive is read: the report would miss actions and skip them for good.
  if (running || !isHistoryRead()) return;
  running = true;
  lastAttempt = Date.now();
  Object.assign(botSync, { state: "sending" });
  for (const { status } of servers) status.state = "sending";
  store.notify();
  let total = 0;
  let error: string | undefined;
  try {
    for (const server of servers) {
      try {
        total += await syncServer(store, server, settings.discord);
        Object.assign(server.status, { state: "ok", error: undefined });
      } catch (failure) {
        const code = failure instanceof BotError ? failure.code : "unavailable";
        Object.assign(server.status, { state: "error", error: code });
        error ??= code;
        if (settings.discord)
          logBot({ ok: false, what: "report", count: 0, error: code, server: server.status.serverName });
        log.warn("discord", `A Discord server didn't answer: ${code}`);
      }
      store.notify();
    }
    keepServers(servers);
    Object.assign(botSync, {
      state: !settings.discord ? "off" : error ? "error" : "ok",
      lastSent: settings.discord && !error ? new Date().toISOString() : botSync.lastSent,
      lastCount: total,
      error,
    });
  } finally {
    running = false;
    store.notify();
  }
}

/**
 * What the journal added for the BGS since the last look: an action, or an arrival somewhere.
 * Compared by count and newest arrival, so redrawing the page for other reasons does nothing.
 */
function bgsMark(store: Store): string {
  const bgs = store.state.activity.bgs;
  let newest = "";
  for (const seen of Object.values(bgs.observed)) if (seen.at > newest) newest = seen.at;
  return `${bgs.actions.length}|${newest}`;
}

/**
 * Asks each linked server for news right away, without waiting for the journal archive (only the
 * reports need it): the pages show what was kept from last time meanwhile, with a small loader.
 */
export async function refreshServers(store: Store) {
  const sync = store.state.settings.sync;
  const servers = linkedServers(sync);
  if (!servers.length || running) return;
  // The confirmed bots first: the Rust side reaches only those (and the shared one).
  await trustBots([...new Set(sync.discordLinks.map((l) => l.bot).filter(Boolean))]).catch(() => undefined);
  for (const { status } of servers) status.state = "sending";
  store.notify();
  await Promise.all(
    servers.map(async (server) => {
      try {
        await readServer(server);
        Object.assign(server.status, { state: "ok", error: undefined });
      } catch (failure) {
        const code = failure instanceof BotError ? failure.code : "unavailable";
        Object.assign(server.status, { state: "error", error: code });
        log.warn("discord", `A Discord server didn't answer: ${code}`);
      }
      store.notify();
    }),
  );
  keepServers(servers);
}

/** Starts the reports; called once the journal is read. */
export function startBotSync(store: Store) {
  trustLinkedBots(store.state.settings.sync);
  // The first report once the journal archive is read (it takes a few seconds at start-up).
  const first = setInterval(() => {
    if (!isHistoryRead()) return;
    clearInterval(first);
    void sendBgsNow(store);
  }, 10_000);
  log.debug("discord", `Reports: ${discordEvery(store.state.settings.sync.discordEvery)}`);
  // Every 5 or 15 minutes, as chosen ("now" also checks every 15 minutes, for the squadron's news).
  setInterval(() => {
    const every = discordEvery(store.state.settings.sync.discordEvery);
    if (isHistoryRead() && Date.now() - lastAttempt >= PERIOD_MS[every]) void sendBgsNow(store);
  }, TICK_MS);
  // "Now": a few seconds after a new action or arrival, so the squadron sees it while it matters.
  let mark = "";
  let soon: ReturnType<typeof setTimeout> | undefined;
  store.subscribe(() => {
    const settings = store.state.settings.sync;
    if (!isHistoryRead() || !settings.discord || !settings.discordLinks.length) return;
    const next = bgsMark(store);
    if (!mark) mark = next;
    if (next === mark) return;
    mark = next;
    if (discordEvery(settings.discordEvery) !== "now") return;
    clearTimeout(soon);
    log.debug("discord", "New BGS action or arrival: report in a few seconds");
    soon = setTimeout(() => void sendBgsNow(store), SOON_MS);
  });
}
