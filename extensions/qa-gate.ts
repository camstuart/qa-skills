import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const MAX_NUDGES = 2;

export default function qaGate(pi: ExtensionAPI) {
  let nudges = 0;

  pi.on("agent_settled", async (_event, ctx) => {
    const gate = join(ctx.cwd, "qa", "gate.sh");
    if (!existsSync(gate)) return;

    // Hooks enforce only the code phase; plan gating is manual/CI (see README).
    const result = spawnSync("bash", [gate, "code"], {
      cwd: ctx.cwd,
      encoding: "utf8",
    });
    const detail =
      result.stderr.trim() ||
      result.stdout.trim() ||
      result.error?.message ||
      "The QA gate failed without diagnostic output.";

    if (result.status === 0) {
      nudges = 0;
      return;
    }

    if (result.status === 2) {
      if (nudges >= MAX_NUDGES) return;
      nudges += 1;
      pi.sendUserMessage(
        `The QA gate is actionable; do not finish yet.\n\n${detail}\n\nUse /qa-report to complete the code gate items.`,
        { deliverAs: "followUp" },
      );
      return;
    }

    ctx.ui.notify(
      `QA gate configuration error (exit ${result.status ?? "unknown"}): ${detail}`,
      "error",
    );
  });
}
