// Read-only conflict panel for the followed faction.

import { gameName, t } from "../../platform/i18n.js";
import { h } from "../../ui/dom.js";
import { relTime } from "../../ui/format.js";
import { conflictRows } from "../../features/bgs/conflicts.js";
import type { BgsSystemRow } from "../../features/bgs/analysis.js";
import { systemLink } from "../shared/links.js";

/** Display observed scores and stakes, keeping old observations visibly dated. */
export function conflictsCard(rows: BgsSystemRow[], faction: string, tick?: string): HTMLElement | null {
  const conflicts = conflictRows(rows, faction);
  if (!conflicts.length) return null;
  return h(
    "section.card",
    null,
    h("h3", null, t("bgs.conflictsTitle")),
    h("p.sub", null, t("bgs.conflictsHelp")),
    h(
      "div.bgs-table-wrap",
      null,
      h(
        "table.table",
        null,
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            [t("bgs.system"), t("bgs.alertConflict"), t("bgs.conflictScore"), t("bgs.conflictStake"), t("bgs.privateData")].map(
              (label) => h("th", null, label),
            ),
          ),
        ),
        h(
          "tbody",
          null,
          conflicts.map((conflict) =>
            h(
              "tr",
              null,
              h("td", null, systemLink(conflict.system)),
              h("td", null, gameName(conflict.type), " · ", gameName(conflict.status)),
              h(
                "td",
                null,
                h("div", null, conflict.faction, " · ", String(conflict.ownDays)),
                h("div", null, conflict.opponent, " · ", String(conflict.rivalDays)),
              ),
              h(
                "td",
                null,
                h("div", null, conflict.faction, " · ", conflict.ownStake || "—"),
                h("div", null, conflict.opponent, " · ", conflict.rivalStake || "—"),
              ),
              h(
                "td",
                null,
                conflict.observedAt ? relTime(conflict.observedAt) : "—",
                conflict.observedAt && tick && Date.parse(conflict.observedAt) < Date.parse(tick)
                  ? h("div.sub", null, t("bgs.beforeTick"))
                  : null,
              ),
            ),
          ),
        ),
      ),
    ),
  );
}
