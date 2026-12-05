// The BGS objectives of the linked Discord servers (set by each server's admins and BGS managers,
// kept by its bot), and what a member may change from EDCH: objectives (admins and managers) and
// the factions a server follows (admins). Every change goes to the bot, which checks the member's
// rank on Discord again; the bot's answer then replaces what EDCH shows.

import { log } from "../../platform/logger.js";
import {
  changeBotFaction,
  deleteBotObjective,
  saveBotObjective,
  type BotObjective,
  type BotRank,
} from "../../services/discordBot.js";
import { edcnSystems } from "../../services/edcn.js";
import type { EliteBgsSystem } from "../../services/eliteBgs.js";
import type { Store } from "../../state/store.js";
import { linkedServers, type LinkedServer } from "./botSync.js";

/** Whether a rank may set the objectives (admins and BGS managers). */
export const managesObjectives = (rank: BotRank) => rank === "admin" || rank === "manager";

/** Objectives not done first, then high priority, then the nearest deadline. */
export function sortObjectives(list: BotObjective[]): BotObjective[] {
  return [...list].sort(
    (a, b) =>
      Number(a.done) - Number(b.done) ||
      Number(a.priority !== "high") - Number(b.priority !== "high") ||
      (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999") ||
      a.system.localeCompare(b.system),
  );
}

/** Whether a deadline (YYYY-MM-DD) is past, on the day `now` falls (UTC, the game's time). */
export const pastDeadline = (deadline: string | undefined, now = Date.now()) =>
  Boolean(deadline) && deadline! < new Date(now).toISOString().slice(0, 10);

/** A new objective's fields, before the form is filled. */
export function blankObjective(system = "", faction = ""): BotObjective {
  return {
    id: "",
    system,
    faction,
    kind: "defence",
    goal: "raiseInfluence",
    priority: "normal",
    description: "",
    done: false,
  };
}

/** The linked server of that id, when still linked. */
function serverOf(store: Store, guildId: string): LinkedServer | undefined {
  return linkedServers(store.state.settings.sync).find((s) => s.claims.guildId === guildId);
}

/** Saves an objective on a server (a new one when it has no id), then shows it. */
export async function saveObjective(store: Store, guildId: string, objective: BotObjective): Promise<BotObjective> {
  const server = serverOf(store, guildId);
  if (!server) throw new Error("unlinked");
  const saved = await saveBotObjective(server.link.key, objective);
  const others = server.status.objectives.filter((o) => o.id !== saved.id);
  server.status.objectives = sortObjectives([...others, saved]);
  log.info("discord", objective.id ? "Objective changed" : "Objective added");
  store.notify();
  return saved;
}

/** Removes an objective from a server. */
export async function removeObjective(store: Store, guildId: string, id: string): Promise<void> {
  const server = serverOf(store, guildId);
  if (!server) throw new Error("unlinked");
  await deleteBotObjective(server.link.key, id);
  server.status.objectives = server.status.objectives.filter((o) => o.id !== id);
  log.info("discord", "Objective removed");
  store.notify();
}

/** Adds a faction to those a server follows, or removes one (admins). */
export async function changeFaction(store: Store, guildId: string, change: "add" | "remove", name: string) {
  const server = serverOf(store, guildId);
  if (!server) throw new Error("unlinked");
  server.status.factions = await changeBotFaction(server.link.key, change, name);
  log.info("discord", change === "add" ? "Faction followed on a server" : "Faction no longer followed on a server");
  store.notify();
}

/**
 * Each objective system's factions now (EDCN), by system name in lower case: to show the influence
 * of the objective's faction next to it. Ten systems at most per call.
 */
export async function objectiveSystems(objectives: BotObjective[]): Promise<Map<string, EliteBgsSystem>> {
  const names = [...new Set(objectives.filter((o) => !o.done).map((o) => o.system))].slice(0, 10);
  const systems = names.length ? await edcnSystems(names) : [];
  return new Map(systems.map((s) => [s.name.toLowerCase(), s]));
}

/** The objective's faction in a system as EDCN knows it: influence (percent) and state. */
export function factionNow(
  objective: BotObjective,
  systems: Map<string, EliteBgsSystem>,
): { influence: number; state?: string } | undefined {
  const faction = systems
    .get(objective.system.toLowerCase())
    ?.factions.find((f) => f.name.toLowerCase() === objective.faction.toLowerCase());
  return faction && Number.isFinite(faction.influence)
    ? { influence: faction.influence, state: faction.state }
    : undefined;
}
