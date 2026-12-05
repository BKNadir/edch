// Several Discord servers linked to EDCH: the single key of older settings becomes the first link,
// the primary server comes first, the bot's answers (server, rank, objectives) are read safely,
// and objectives are ordered for the BGS page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { discordLinksOf, startSyncSettings } from "../dist/js/state/syncSettings.js";
import { botConfigOf, botObjectiveOf } from "../dist/js/services/discordBot.js";
import { linkedServers, primaryServer } from "../dist/js/features/bgs/botSync.js";
import { factionNow, managesObjectives, pastDeadline, sortObjectives } from "../dist/js/features/bgs/objectives.js";

const key = (guild, user = "1300000000000000001") =>
  `edch1.${Buffer.from(JSON.stringify({ b: "https://edch-discord.example.workers.dev", g: guild, c: "1500000000000000001", u: user, t: 1_790_000_000 })).toString("base64url")}.c2ln`;
const A = "1200000000000000001";
const B = "1200000000000000002";

test("older settings: the one key becomes the first linked server", () => {
  const sync = startSyncSettings({ discord: true, discordKey: key(A), discordBot: "" });
  assert.deepEqual(sync.discordLinks, [{ key: key(A), bot: "" }]);
  assert.equal(sync.discordKey, undefined);
  assert.equal(sync.discordPrimary, "");
  assert.deepEqual(discordLinksOf([{ key: key(B), bot: "https://own.example.org" }, { nope: 1 }], key(A)), [
    { key: key(B), bot: "https://own.example.org" },
  ]);
  assert.deepEqual(startSyncSettings(undefined).discordLinks, []);
});

test("the primary server comes first; without a choice, the first linked", () => {
  const links = [
    { key: key(A), bot: "" },
    { key: key(B), bot: "" },
    { key: "not a key", bot: "" },
  ];
  assert.equal(primaryServer({ discordLinks: links, discordPrimary: "" }), A);
  assert.equal(primaryServer({ discordLinks: links, discordPrimary: "1299999999999999999" }), A);
  const ordered = linkedServers({ discordLinks: links, discordPrimary: B });
  assert.deepEqual(
    ordered.map((s) => s.claims.guildId),
    [B, A],
  );
});

test("the bot's description of a server: name, a Discord link only, the rank", () => {
  const config = botConfigOf({
    faction: "A",
    factions: ["A", "B"],
    server: { id: A, name: "DIAVOL", bgsUrl: `https://discord.com/channels/${A}/1500000000000000009` },
    rank: "manager",
  });
  assert.deepEqual(config, {
    factions: ["A", "B"],
    serverName: "DIAVOL",
    bgsUrl: `https://discord.com/channels/${A}/1500000000000000009`,
    rank: "manager",
  });
  // An older bot: one faction, no server, a member. A link elsewhere than Discord is dropped.
  assert.deepEqual(botConfigOf({ faction: "A" }), {
    factions: ["A"],
    serverName: undefined,
    bgsUrl: undefined,
    rank: "member",
  });
  assert.equal(
    botConfigOf({ factions: [], server: { bgsUrl: "https://evil.example.org/x" }, rank: "root" }).bgsUrl,
    undefined,
  );
  assert.equal(botConfigOf({ factions: [], rank: "root" }).rank, "member");
  assert.equal(managesObjectives("manager"), true);
  assert.equal(managesObjectives("member"), false);
});

test("objectives: read safely, not done first, then high priority, then the nearest deadline", () => {
  const raw = (over) => ({
    id: "1600000000000000001",
    system: "Sol",
    faction: "A",
    kind: "defence",
    goal: "raiseInfluence",
    priority: "normal",
    description: "",
    done: false,
    ...over,
  });
  assert.equal(botObjectiveOf(raw({ kind: "siege" })), null);
  assert.equal(botObjectiveOf(raw({ id: "12" })), null);
  assert.equal(botObjectiveOf(raw({ priority: "urgent" })).priority, "normal");
  assert.equal(botObjectiveOf(raw({ state: "Not a state" })).state, undefined);
  const list = [
    botObjectiveOf(raw({ system: "Done", done: true, priority: "high" })),
    botObjectiveOf(raw({ system: "Later", deadline: "2026-12-30" })),
    botObjectiveOf(raw({ system: "Soon", deadline: "2026-12-10" })),
    botObjectiveOf(raw({ system: "High", priority: "high" })),
  ];
  assert.deepEqual(
    sortObjectives(list).map((o) => o.system),
    ["High", "Soon", "Later", "Done"],
  );
  assert.equal(pastDeadline("2026-12-01", Date.parse("2026-12-05T12:00:00Z")), true);
  assert.equal(pastDeadline("2026-12-05", Date.parse("2026-12-05T12:00:00Z")), false);
  assert.equal(pastDeadline(undefined), false);
});

test("objectives: the faction's influence now in the system (EDCN)", () => {
  const systems = new Map([
    ["sol", { name: "Sol", updatedAt: "", factions: [{ name: "A", influence: 34.2, state: "Boom", active: [] }] }],
  ]);
  const objective = botObjectiveOf({
    id: "1600000000000000001",
    system: "SOL",
    faction: "a",
    kind: "attack",
    goal: "lowerInfluence",
  });
  assert.deepEqual(factionNow(objective, systems), { influence: 34.2, state: "Boom" });
  assert.equal(factionNow({ ...objective, faction: "B" }, systems), undefined);
});
