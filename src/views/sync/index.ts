// Sync page: sharing the journal with EDDN, EDSM and Inara (what is sent, keys, counters and the
// last exchanges), the Discord servers linked for BGS reports (managed in Settings → Discord), and
// what EDCN answered to the searches.

import { gameName, locale, t } from "../../platform/i18n.js";
import { openUrl } from "../../platform/bridge.js";
import { botLog, botSync, linkedServers, sendBgsNow } from "../../features/bgs/botSync.js";
import { openSettingsTab } from "../settings/index.js";
import { serverName } from "../shared/discordServer.js";
import { relTime } from "../../ui/format.js";
import { h, icon, replace } from "../../ui/dom.js";
import type { Ctx, View } from "../../state/context.js";
import type { SyncSettings } from "../../state/syncSettings.js";
import { shareModeSwitch } from "../shared/shareModeSwitch.js";
import { edcnLog } from "../../services/edcn.js";

/** EDMC-style connections: EDDN, EDSM, Inara. */
export class SyncView implements View {
  private root?: HTMLElement;
  private activity = h("div.sync-activity");
  private discordStatus = h("div.discord-status");
  constructor(private ctx: Ctx) {}

  mount(root: HTMLElement) {
    this.root = root;
    const s = this.ctx.store.state.settings.sync;
    const set = (patch: Partial<SyncSettings>) =>
      this.ctx.store.updateSettings({ sync: { ...this.ctx.store.state.settings.sync, ...patch } });
    const toggle = (checked: boolean, onChange: (v: boolean) => void) =>
      h(
        "label.switch",
        null,
        h("input", {
          type: "checkbox",
          checked,
          onchange: (e: Event) => onChange((e.target as HTMLInputElement).checked),
        }),
        h("span"),
      );
    const text = (label: string, value: string, onChange: (v: string) => void, secret = false, help?: string) =>
      h(
        "label.field",
        null,
        h("span", null, label),
        h("input", {
          type: secret ? "password" : "text",
          value,
          spellcheck: false,
          autocomplete: "off",
          onchange: (e: Event) => onChange((e.target as HTMLInputElement).value.trim()),
        }),
        help ? h("small", null, help) : null,
      );

    replace(
      root,
      h(
        "header.view-head",
        null,
        h("h1", null, t("sync.synchronisation")),
        h("p.sub", null, t("sync.whatEdmcDoesShareWhatSee")),
      ),
      h(
        "div.settings",
        null,
        h(
          "section.card",
          null,
          h(
            "div.sync-head",
            null,
            h("div", null, h("h3", null, t("shareMode.title")), h("p.sub", null, t("shareMode.intro"))),
            shareModeSwitch(this.ctx.store),
          ),
          h(
            "ul.share-mode-help",
            null,
            h("li", null, h("strong", null, t("shareMode.normal")), " — ", t("shareMode.normalHelp")),
            h("li", null, h("strong", null, t("shareMode.invisible")), " — ", t("shareMode.invisibleHelp")),
          ),
          h("p.sub", null, t("shareMode.othersStillShare")),
        ),
        h(
          "section.card",
          null,
          h(
            "div.sync-head",
            null,
            h(
              "div",
              null,
              h("h3", null, t("sync.eddnCommunityDataNetwork")),
              h("p.sub", null, t("sync.sendsMarketsOutfittingShipyardsSystemsScans")),
            ),
            toggle(s.eddn, (v) => set({ eddn: v })),
          ),
          h("p.sub", null, t("sync.noAccountNeededNothingPersonalSent")),
        ),
        h(
          "section.card",
          null,
          h(
            "div.sync-head",
            null,
            h(
              "div",
              null,
              h("h3", null, t("sync.edsmFlightLog")),
              h("p.sub", null, t("sync.sendsJournalEdsmTravelDiscoveriesInventory")),
            ),
            toggle(s.edsm, (v) => set({ edsm: v })),
          ),
          text(t("sync.cmdrNameEdsm"), s.edsmCommander, (v) => set({ edsmCommander: v })),
          text(t("sync.edsmApiKey"), s.edsmKey, (v) => set({ edsmKey: v }), true, t("sync.edsmProfileSettingsApiKey")),
          h(
            "button.inline-link",
            { onclick: () => openUrl("https://www.edsm.net/en/settings/api") },
            t("sync.openEdsmApiKeyPage"),
          ),
        ),
        h(
          "section.card",
          null,
          h(
            "div.sync-head",
            null,
            h(
              "div",
              null,
              h("h3", null, t("sync.inaraCommanderProfile")),
              h("p.sub", null, t("sync.updatesLocationShipMaterialsEngineersInara")),
            ),
            toggle(s.inara, (v) => set({ inara: v })),
          ),
          text(
            t("sync.personalInaraApiKey"),
            s.inaraKey,
            (v) => set({ inaraKey: v }),
            true,
            t("sync.inaraSettingsApiKeyInaraMay"),
          ),
          h(
            "button.inline-link",
            { onclick: () => openUrl("https://inara.cz/elite/settings-api/") },
            t("sync.openInaraApiKeyPage"),
          ),
        ),
        this.discordCard(),
        h("section.card", null, h("h3", null, t("common.activity")), this.activity),
      ),
    );
    this.update();
  }

  /** The Discord servers linked: a summary, and the way to Settings → Discord where they are managed. */
  private discordCard(): HTMLElement {
    return h(
      "section.card",
      null,
      h("h3", null, t("discord.title")),
      h("p.sub", null, t("discord.intro")),
      this.discordStatus,
      h(
        "div.row",
        null,
        h("button.ghost", { onclick: () => openSettingsTab(this.ctx.store, "discord") }, t("discord.manage")),
        h("button.ghost", { onclick: () => void sendBgsNow(this.ctx.store) }, t("discord.sendNow")),
      ),
    );
  }

  private showDiscordStatus() {
    const s = this.ctx.store.state.settings.sync;
    const servers = linkedServers(s);
    const lines: (Node | string | null)[] = [];
    if (!servers.length) lines.push(h("p.sub", null, t("discord.notLinked")));
    else {
      for (const server of servers)
        lines.push(
          h(
            "p.sub",
            null,
            server.status.state === "error" ? icon("warn") : null,
            server.status.state === "error" ? " " : "",
            t("discord.serverLine", {
              server: serverName(server),
              factions: server.status.factions.join(", ") || "—",
            }),
          ),
        );
      if (botSync.state === "sending") lines.push(h("p.sub", null, h("span.spinner"), " ", t("discord.sending")));
      else if (botSync.lastSent)
        lines.push(
          h("p.sub", null, t("discord.lastSent", { time: relTime(botSync.lastSent), count: botSync.lastCount ?? 0 })),
        );
      if (!s.discord) lines.push(h("p.sub", null, t("discord.off")));
    }
    replace(this.discordStatus, ...lines);
  }

  /** A commodity's name in the app's language, from the game's symbol ("tritium"). */
  private commodityName(symbol = ""): string {
    const known = this.ctx.game.data.commodities.find((c) => c.id.toLowerCase() === symbol.toLowerCase());
    return gameName(known?.name ?? symbol);
  }

  update() {
    if (!this.root) return;
    this.showDiscordStatus();
    const stats = this.ctx.sync?.stats;
    if (!stats) {
      replace(this.activity, h("p.sub", null, t("common.availableAppNotDemoMode")));
      return;
    }
    const counter = (name: string, sent: number, failed: number) =>
      h(
        "div.counter",
        null,
        h("strong", null, String(sent)),
        h("span", null, name),
        failed ? h("small.bad", null, t("sync.failed", { count: failed })) : null,
      );
    const service = (name: string) => counter(name, stats.sent[name] ?? 0, stats.failed[name] ?? 0);
    // The Discord bot's exchanges, in the same list (what was sent or received, never the key).
    const discordLines = botLog.entries.map((e) => ({
      at: e.at,
      ok: e.ok,
      service: "Discord",
      what: e.error
        ? t(`discordError.${e.error}`)
        : e.what === "report"
          ? t("discord.logReport", { count: e.count, systems: e.systems ?? 0 })
          : t("discord.logSystems", { count: e.count }),
      // The server it went to, when several are linked.
      detail: e.server as string | undefined,
    }));
    // EDCN's answers to searches (read only: what was received, or why not).
    const edcnLines = edcnLog.entries.map((e) => ({
      at: e.at,
      ok: e.ok,
      service: "EDCN",
      what: !e.ok
        ? t("sync.edcnNoAnswer", { reason: e.reason ?? "" })
        : e.what === "offers"
          ? t("sync.edcnOffers", { count: e.count, commodity: this.commodityName(e.commodity) })
          : t("sync.edcnSystems", { count: e.count }),
      detail: undefined as string | undefined,
    }));
    const lines = [...stats.log, ...discordLines, ...edcnLines].sort((a, b) => b.at - a.at).slice(0, 60);
    const discordOn = this.ctx.store.state.settings.sync.discord || botLog.entries.length > 0;
    replace(
      this.activity,
      h(
        "div.counters",
        null,
        // The two networks first (EDDN, shared with; EDCN, read from), then the services.
        service("EDDN"),
        counter("EDCN", edcnLog.answered, edcnLog.failed),
        service("EDSM"),
        service("Inara"),
        discordOn ? counter("Discord", botLog.sent, botLog.failed) : null,
      ),
      lines.length
        ? h(
            "ul.sync-log",
            null,
            lines.map((l) =>
              h(
                "li",
                { class: l.ok ? "ok" : "bad" },
                l.ok ? icon("check") : icon("warn"),
                h("span.when", null, new Date(l.at).toLocaleTimeString(locale())),
                h("strong", null, l.service),
                h("span", null, l.what),
                l.detail ? h("span.sub", null, l.detail) : null,
              ),
            ),
          )
        : h("p.sub", null, t("sync.nothingSentYetStartsNextGame")),
    );
  }
}
