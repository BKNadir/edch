// Settings → Discord: the Discord servers linked to EDCH's bot (EDCH-Discord), one key from
// `/bgs link` each. For every server: its name, what the member may do there (admin, BGS manager
// or member), the factions it follows, a link opening its #edch-bgs in Discord, and buttons to
// make it the primary server or unlink it. Admins also add or remove followed factions here. The
// switch that sends the BGS reports and how often are here too.

import { openUrl } from "../../../platform/bridge.js";
import { t } from "../../../platform/i18n.js";
import { log } from "../../../platform/logger.js";
import {
  botLinks,
  botSync,
  discordEvery,
  linkedServers,
  primaryServer,
  sendBgsNow,
  trustLinkedBots,
  type LinkedServer,
} from "../../../features/bgs/botSync.js";
import { changeFaction } from "../../../features/bgs/objectives.js";
import { BOT_SOURCE, BotError, readBotKey, SHARED_BOT } from "../../../services/discordBot.js";
import { clearShared } from "../../../state/bgsShared.js";
import type { Ctx } from "../../../state/context.js";
import type { DiscordEvery, SyncSettings } from "../../../state/syncSettings.js";
import { dialog } from "../../../ui/dialog.js";
import { h, icon, replace, toast } from "../../../ui/dom.js";
import { relTime } from "../../../ui/format.js";
import { factionField } from "../../shared/factionField.js";
import { RANK_LABELS, serverName } from "../../shared/discordServer.js";

/** The error of a bot call, translated. */
const errorText = (error: unknown) => t(`discordError.${error instanceof BotError ? error.code : "unavailable"}`);

/** The Discord card: built once with the Settings page, its list redrawn by `refresh`. */
export function discordCard(ctx: Ctx): { card: HTMLElement; refresh: () => void } {
  const store = ctx.store;
  const sync = () => store.state.settings.sync;
  const set = (patch: Partial<SyncSettings>) => store.updateSettings({ sync: { ...sync(), ...patch } });
  const list = h("div.discord-servers");

  const keyInput = h("input", {
    type: "password",
    spellcheck: false,
    autocomplete: "off",
    placeholder: "edch1.…",
  }) as HTMLInputElement;

  /** A pasted key: checked, a bot other than the shared one confirmed first; a server linked again replaces its key. */
  async function addKey() {
    const key = keyInput.value.trim();
    if (!key) return;
    const claims = readBotKey(key);
    if (!claims) {
      toast(t("discordError.badKey"));
      return;
    }
    const links = sync().discordLinks;
    let bot = "";
    if (claims.bot !== SHARED_BOT) {
      if (!links.some((l) => l.bot === claims.bot)) {
        const answer = await dialog(
          t("discord.otherBotTitle"),
          [h("p", null, t("discord.otherBot", { host: new URL(claims.bot).host }))],
          [
            { label: t("common.cancel"), value: "no" },
            { label: t("discord.trustBot"), value: "yes", primary: true },
          ],
        );
        if (answer !== "yes") return;
      }
      bot = claims.bot;
    }
    const others = links.filter((l) => readBotKey(l.key)?.guildId !== claims.guildId);
    if (others.length < links.length) toast(t("discord.replaced"));
    set({ discordLinks: [...others, { key, bot }] });
    trustLinkedBots(sync());
    keyInput.value = "";
    // Never the key itself, nor the server or member it names.
    log.info("discord", `Discord server linked (${bot ? "a squadron's own bot, confirmed" : "the shared bot"})`);
    refresh();
    void sendBgsNow(store);
  }

  async function unlink(server: LinkedServer) {
    const answer = await dialog(
      t("discord.unlink"),
      [h("p", null, t("discord.unlinkConfirm", { server: serverName(server) }))],
      [
        { label: t("common.cancel"), value: "no" },
        { label: t("discord.unlink"), value: "yes", primary: true },
      ],
    );
    if (answer !== "yes") return;
    const links = sync().discordLinks.filter((l) => l.key !== server.link.key);
    botLinks.delete(server.claims.guildId);
    set({
      discordLinks: links,
      discordPrimary: sync().discordPrimary === server.claims.guildId ? "" : sync().discordPrimary,
      ...(links.length ? {} : { discord: false }),
    });
    // No server left: what the squadrons shared isn't shown any more.
    if (!links.length) clearShared();
    trustLinkedBots(sync());
    log.info("discord", "Discord server unlinked");
    refresh();
  }

  async function removeFaction(server: LinkedServer, faction: string) {
    const answer = await dialog(
      t("discord.removeFaction", { faction }),
      [h("p", null, t("discord.removeFactionConfirm", { faction, server: serverName(server) }))],
      [
        { label: t("common.cancel"), value: "no" },
        { label: t("discord.removeFaction", { faction }), value: "yes", primary: true },
      ],
    );
    if (answer !== "yes") return;
    try {
      await changeFaction(store, server.claims.guildId, "remove", faction);
      toast(t("discord.factionRemoved", { faction, server: serverName(server) }));
    } catch (error) {
      toast(errorText(error));
    }
    refresh();
  }

  /** The admins' field to follow one more faction on a server. */
  function addFactionField(server: LinkedServer): HTMLElement {
    const input = h("input", { type: "text", placeholder: t("discord.addFactionPlaceholder") }) as HTMLInputElement;
    const add = async () => {
      const faction = input.value.trim();
      if (!faction) return;
      try {
        await changeFaction(store, server.claims.guildId, "add", faction);
        toast(t("discord.factionAdded", { faction, server: serverName(server) }));
        input.value = "";
      } catch (error) {
        toast(errorText(error));
      }
      refresh();
    };
    return h(
      "div.row.discord-add-faction",
      null,
      factionField(ctx, input, () => undefined),
      h("button.ghost", { onclick: () => void add() }, icon("plus"), " ", t("discord.addFaction")),
    );
  }

  function serverRow(server: LinkedServer, primary: boolean, several: boolean): HTMLElement {
    const { status } = server;
    const admin = status.rank === "admin";
    const state =
      status.state === "sending" || status.state === "waiting"
        ? h(
            "p.sub",
            null,
            h("span.spinner"),
            " ",
            status.state === "waiting" ? t("discord.waiting") : t("discord.sending"),
          )
        : status.state === "error" && status.error
          ? h("p.bad", null, icon("warn"), " ", t(`discordError.${status.error}`))
          : status.lastSent
            ? h("p.sub", null, t("discord.lastSent", { time: relTime(status.lastSent), count: status.lastCount ?? 0 }))
            : null;
    const factions = status.factions.length
      ? h(
          "div.discord-factions",
          null,
          h("span.sub", null, t("discord.factionsFollowed")),
          ...status.factions.map((faction) =>
            h(
              "span.chip",
              null,
              faction,
              admin
                ? h(
                    "button.icon-btn",
                    {
                      title: t("discord.removeFaction", { faction }),
                      onclick: () => void removeFaction(server, faction),
                    },
                    icon("close"),
                  )
                : null,
            ),
          ),
        )
      : h("p.sub", null, t("discord.noFactions"));
    return h(
      "div.discord-server",
      { class: primary ? "primary" : "" },
      h(
        "div.discord-server-head",
        null,
        h("strong", null, primary && several ? "★ " : "", serverName(server)),
        h(`span.badge.rank-${status.rank}`, null, RANK_LABELS()[status.rank]),
        primary && several ? h("span.badge", null, t("discord.primary")) : null,
      ),
      factions,
      admin ? addFactionField(server) : null,
      state,
      h(
        "div.row",
        null,
        status.bgsUrl
          ? h("button.ghost", { onclick: () => openUrl(status.bgsUrl!) }, icon("link"), " ", t("discord.openChannel"))
          : null,
        several && !primary
          ? h(
              "button.ghost",
              {
                onclick: () => {
                  set({ discordPrimary: server.claims.guildId });
                  refresh();
                },
              },
              t("discord.makePrimary"),
            )
          : null,
        h("button.ghost", { onclick: () => void unlink(server) }, t("discord.unlink")),
      ),
    );
  }

  /** What the list shows, to redraw it only when that changes (a field being typed in stays). */
  let shown = "";
  function refresh(force = true) {
    const servers = linkedServers(sync());
    const signature = JSON.stringify([
      sync().discord,
      sync().discordPrimary,
      botSync.state,
      servers.map((s) => [
        s.claims.guildId,
        s.status.state,
        s.status.serverName,
        s.status.rank,
        s.status.factions,
        s.status.error,
        s.status.lastSent,
      ]),
    ]);
    if (!force && signature === shown) return;
    shown = signature;
    const primary = primaryServer(sync());
    replace(
      list,
      servers.length
        ? servers.map((s) => serverRow(s, s.claims.guildId === primary, servers.length > 1))
        : h("p.sub", null, t("discord.noServers")),
      sync().discord || !servers.length ? null : h("p.sub", null, t("discord.off")),
      botSync.state === "error" && !servers.some((s) => s.status.error) && botSync.error
        ? h("p.bad", null, t(`discordError.${botSync.error}`))
        : null,
    );
  }

  const toggle = h(
    "label.switch",
    null,
    h("input", {
      type: "checkbox",
      checked: sync().discord,
      onchange: (e: Event) => {
        set({ discord: (e.target as HTMLInputElement).checked });
        refresh();
        void sendBgsNow(store);
      },
    }),
    h("span"),
  );

  const card = h(
    "section.card",
    { "data-tab": "discord" },
    h(
      "div.sync-head",
      null,
      h("div", null, h("h3", null, t("discord.serversTitle")), h("p.sub", null, t("discord.serversIntro"))),
      toggle,
    ),
    list,
    h(
      "label.field",
      null,
      h("span", null, t("discord.addKey")),
      h("div.row", null, keyInput, h("button.primary", { onclick: () => void addKey() }, t("discord.link"))),
      h("small", null, t("discord.addKeyHelp")),
    ),
    h(
      "label.field",
      null,
      h("span", null, t("discord.every")),
      h(
        "select",
        { onchange: (e: Event) => set({ discordEvery: (e.target as HTMLSelectElement).value as DiscordEvery }) },
        (
          [
            ["now", t("discord.everyNow")],
            ["5min", t("discord.every5")],
            ["15min", t("discord.every15")],
          ] as [DiscordEvery, string][]
        ).map(([value, label]) => h("option", { value, selected: discordEvery(sync().discordEvery) === value }, label)),
      ),
    ),
    h("div.row", null, h("button.ghost", { onclick: () => void sendBgsNow(store) }, t("discord.sendNow"))),
    // No bot on the squadron's server yet: the guide to host one's own.
    h("div.row", null, h("button.inline-link", { onclick: () => openUrl(BOT_SOURCE) }, t("discord.hostOwn"))),
    h("p.sub", null, t("discord.addBotHelp")),
  );
  refresh();
  return { card, refresh: () => refresh(false) };
}
