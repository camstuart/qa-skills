import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const MAX_NUDGES = 2;

export default function qaGate(pi: ExtensionAPI) {
  let nudges = 0;
  let lastFingerprint: string | null = null;
  let lastStatus: number | null = null;

  pi.on("agent_settled", async (_event, ctx) => {
    const gate = join(ctx.cwd, "qa", "gate.sh");
    if (!existsSync(gate)) return;

    // Change-aware skip: unchanged fingerprint since the last gate run means
    // nothing to re-review. A failed fingerprint fails open into the gate.
    const probe = spawnSync("bash", [gate, "fingerprint", "."], {
      cwd: ctx.cwd,
      encoding: "utf8",
    });
    const fingerprint = probe.status === 0 ? probe.stdout.trim() : null;
    if (fingerprint !== null && fingerprint === lastFingerprint && lastStatus === 0) return;

    const result = spawnSync("bash", [gate, "code"], {
      cwd: ctx.cwd,
      encoding: "utf8",
    });
    lastFingerprint = fingerprint;
    lastStatus = result.status;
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
        `The QA gate is actionable; do not finish yet.\n\n${detail}\n\nUse /qa-review-code to complete the code gate items.`,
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
