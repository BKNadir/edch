// EDCH-Discord, the squadron's Discord bot (its own repository, edch-discord): a member links EDCH
// with the key `/bgs link` gives them on each server (squadron, allies, other groups), and EDCH
// sends their BGS reports (docs/BGS_SYNC.md). It also reads each server's objectives (set by its
// admins and BGS managers, who can change them from EDCH) and lets admins change the factions the
// server follows. The bot keeps nothing itself: everything is in the server's own channels.
//
// The key ("edch1.<payload>.<signature>") is signed by the bot; EDCH reads the payload only to
// know which bot to call and to show who it's linked to. Calls go through Rust (discord_bot.rs),
// which reaches only the shared bot and a squadron's own bot the member confirmed.

import { botFetch } from "../platform/bridge.js";
import { type SharedSystem, validSharedSystem } from "../state/bgsShared.js";

/** The shared bot (EDCH-Discord hosted for every squadron). Same value as discord_bot.rs. */
export const SHARED_BOT = "https://edch-discord.default-community.workers.dev";
/** The bot's code and hosting guide, for a squadron that hosts its own copy. */
export const BOT_SOURCE = "https://github.com/BKNadir/edch-discord";

/** What a key says (not checked: only the bot can check its signature). */
export interface BotKey {
  /** The bot's address, "https://host". */
  bot: string;
  guildId: string;
  userId: string;
  /** When the key was made. */
  issuedAt: string;
}

const SNOWFLAKE = /^\d{17,20}$/;

/** The key's payload when it looks like an EDCH-Discord key; null otherwise. */
export function readBotKey(key: string): BotKey | null {
  const parts = key.trim().split(".");
  if (parts.length !== 3 || parts[0] !== "edch1" || parts[1].length > 1000 || !/^[A-Za-z0-9_-]+$/.test(parts[2]))
    return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const raw = JSON.parse(atob(base64 + "===".slice((base64.length + 3) % 4)));
    const bot = typeof raw.b === "string" ? raw.b : "";
    if (!/^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z0-9-]+(:\d{1,5})?$/.test(bot)) return null;
    if (!SNOWFLAKE.test(raw.g) || !SNOWFLAKE.test(raw.u) || !Number.isInteger(raw.t)) return null;
    return { bot, guildId: raw.g, userId: raw.u, issuedAt: new Date(raw.t * 1000).toISOString() };
  } catch {
    return null;
  }
}

/** A refusal from the bot, by code (translated as `discordError.<code>`). */
export class BotError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** The bot's error codes EDCH knows (anything else is shown as "unavailable"). */
const KNOWN_ERRORS = new Set([
  "badKey",
  "noFaction",
  "otherServer",
  "notSetUp",
  "revoked",
  "roleMissing",
  "badFormat",
  "unknownVersion",
  "otherFaction",
  "tooLarge",
  "notFound",
  "notAllowed",
  "tooMany",
  "alreadyFollowed",
  "notFollowed",
]);

async function call(
  key: string,
  path: string,
  body?: unknown,
  method?: "GET" | "POST" | "DELETE",
): Promise<Record<string, unknown>> {
  const claims = readBotKey(key);
  if (!claims) throw new BotError("badKey");
  const reply = await botFetch(
    claims.bot,
    path,
    key.trim(),
    body === undefined ? undefined : JSON.stringify(body),
    method,
  );
  let answer: Record<string, unknown> = {};
  try {
    answer = JSON.parse(reply.body);
  } catch {
    // Not the bot's JSON (a proxy's page…): handled below by the status.
  }
  if (reply.status >= 200 && reply.status < 300) return answer;
  const code = typeof answer.error === "string" && KNOWN_ERRORS.has(answer.error) ? answer.error : "unavailable";
  throw new BotError(code);
}

/** What a member may do on a server: read (member), set the objectives (manager), and more (admin). */
export type BotRank = "admin" | "manager" | "member";

/** A linked server, as its bot describes it. */
export interface BotConfig {
  /** The factions the server follows, the default first (may be empty when none is set yet). */
  factions: string[];
  /** The server's name, and the link opening its #edch-bgs in Discord (older bots: none). */
  serverName?: string;
  bgsUrl?: string;
  rank: BotRank;
}

/** Only links to a Discord channel are opened from EDCH. */
/** A link to one channel of a Discord server, the only kind of link a bot may give. */
export const DISCORD_CHANNEL_LINK = /^https:\/\/discord\.com\/channels\/\d{17,20}\/\d{17,20}$/;

/** Reads the bot's answer to /v1/config (exported for the tests). */
export function botConfigOf(answer: Record<string, unknown>): BotConfig {
  const list = Array.isArray(answer.factions) ? answer.factions : [answer.faction];
  const factions = list.filter((f): f is string => typeof f === "string" && f.trim().length > 0).slice(0, 20);
  const server = (answer.server ?? {}) as Record<string, unknown>;
  const name = typeof server.name === "string" && server.name.trim() ? server.name.trim().slice(0, 100) : undefined;
  const url = typeof server.bgsUrl === "string" && DISCORD_CHANNEL_LINK.test(server.bgsUrl) ? server.bgsUrl : undefined;
  const rank: BotRank = answer.rank === "admin" || answer.rank === "manager" ? answer.rank : "member";
  return { factions, serverName: name, bgsUrl: url, rank };
}

/**
 * The server as the bot describes it (also checks the key, the role and the server's set-up): the
 * factions it follows, the default first, its name and link, and the member's rank.
 */
export async function botConfig(key: string): Promise<BotConfig> {
  return botConfigOf(await call(key, "/v1/config"));
}

/** The factions the squadron follows, the default first (none followed: an error). */
export async function botFactions(key: string): Promise<string[]> {
  const { factions } = await botConfig(key);
  if (!factions.length) throw new BotError("noFaction");
  return factions;
}

/** Objective kinds, goals and priorities: the same lists as the bot (edch-discord objectives.ts). */
export const OBJECTIVE_KINDS = ["attack", "defence"] as const;
export const OBJECTIVE_GOALS = [
  "raiseInfluence",
  "lowerInfluence",
  "reachState",
  "avoidState",
  "winConflict",
  "loseConflict",
] as const;
export const OBJECTIVE_PRIORITIES = ["high", "normal"] as const;
/** Faction states an objective can aim at, as the game names them in English. */
export const OBJECTIVE_STATES = [
  "Blight",
  "Boom",
  "Bust",
  "Civil Liberty",
  "Civil Unrest",
  "Civil War",
  "Drought",
  "Election",
  "Expansion",
  "Famine",
  "Infrastructure Failure",
  "Investment",
  "Lockdown",
  "Natural Disaster",
  "Outbreak",
  "Pirate Attack",
  "Public Holiday",
  "Retreat",
  "Terrorism",
  "War",
] as const;
export const OBJECTIVE_DESCRIPTION_MAX = 500;

/** A server's BGS objective: attack or defend a faction in a system. */
export interface BotObjective {
  /** Set by the bot ("" before it is saved). */
  id: string;
  system: string;
  faction: string;
  kind: (typeof OBJECTIVE_KINDS)[number];
  goal: (typeof OBJECTIVE_GOALS)[number];
  /** The state aimed at (reachState, avoidState). */
  state?: string;
  /** The influence to reach or to bring the faction under (raise / lower), percent. */
  target?: number;
  priority: (typeof OBJECTIVE_PRIORITIES)[number];
  /** The day it must be done by (YYYY-MM-DD). */
  deadline?: string;
  description: string;
  done: boolean;
  /** When it was last changed. */
  updated?: string;
}

const oneOf = <T extends string>(list: readonly T[], value: unknown, fallback?: T): T | undefined =>
  list.includes(value as T) ? (value as T) : fallback;

/** Reads one objective from the bot, checked; null when it isn't one. */
export function botObjectiveOf(raw: unknown): BotObjective | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
  const id = typeof r.id === "string" && /^\d{17,20}$/.test(r.id) ? r.id : undefined;
  const system = text(r.system, 100);
  const faction = text(r.faction, 100);
  const kind = oneOf(OBJECTIVE_KINDS, r.kind);
  const goal = oneOf(OBJECTIVE_GOALS, r.goal);
  if (!id || !system || !faction || !kind || !goal) return null;
  return {
    id,
    system,
    faction,
    kind,
    goal,
    state: oneOf(OBJECTIVE_STATES, r.state),
    target: typeof r.target === "number" && r.target >= 0 && r.target <= 100 ? r.target : undefined,
    priority: oneOf(OBJECTIVE_PRIORITIES, r.priority, "normal")!,
    deadline: typeof r.deadline === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.deadline) ? r.deadline : undefined,
    description: text(r.description, OBJECTIVE_DESCRIPTION_MAX) ?? "",
    done: r.done === true,
    updated: text(r.updated, 40),
  };
}

/** The server's objectives. */
export async function botObjectives(key: string): Promise<BotObjective[]> {
  const answer = await call(key, "/v1/objectives");
  const list = Array.isArray(answer.objectives) ? answer.objectives.slice(0, 50) : [];
  return list.map(botObjectiveOf).filter((o): o is BotObjective => o !== null);
}

/** Saves an objective (a new one when it has no id); gives it back as the bot kept it. */
export async function saveBotObjective(key: string, objective: BotObjective): Promise<BotObjective> {
  const { id, updated: _updated, ...fields } = objective;
  const answer = await call(key, id ? `/v1/objectives/${id}` : "/v1/objectives", fields, "POST");
  const saved = botObjectiveOf(answer.objective);
  if (!saved) throw new BotError("unavailable");
  return saved;
}

/** Removes an objective. */
export async function deleteBotObjective(key: string, id: string): Promise<void> {
  await call(key, `/v1/objectives/${id}`, undefined, "DELETE");
}

/** Adds a faction to those the server follows, or removes one (admins); gives the new list. */
export async function changeBotFaction(key: string, change: "add" | "remove", name: string): Promise<string[]> {
  const answer = await call(key, `/v1/factions/${change}`, { name });
  return Array.isArray(answer.factions) ? answer.factions.filter((f): f is string => typeof f === "string") : [];
}

/**
 * What the squadron's members saw over the last days (the newest snapshot of each system where a
 * faction the server follows is), checked entry by entry.
 */
export async function botSystems(key: string): Promise<SharedSystem[]> {
  const answer = await call(key, "/v1/systems");
  const list = Array.isArray(answer.systems) ? answer.systems.slice(0, 500) : [];
  return list.map(validSharedSystem).filter((s): s is SharedSystem => s !== null);
}

/** Sends a report; returns how many actions the bot accepted. */
export async function sendBotReport(key: string, report: unknown): Promise<number> {
  const answer = await call(key, "/v1/report", report);
  return typeof answer.accepted === "number" ? answer.accepted : 0;
}
