"use client";

import { useState } from "react";
import { stageChanges } from "@ui-sdk/react/history";
import { getPatternAgent } from "./pattern-agent";
import type { StagingSuggestion } from "./pattern-agent";

type Staged = Awaited<ReturnType<typeof stageChanges>>;
interface ActiveStage {
  suggestion: StagingSuggestion;
  applied: (Staged["applied"][number] & { label: string })[];
  skipped: number;
  revert: Staged["revert"];
}

export function usePatternStage(notify: (message: string) => void) {
  const [activeStage, setActiveStage] = useState<ActiveStage | null>(null);
  const [stagingBusy, setStagingBusy] = useState(false);
  const clearStage = () => {
    setActiveStage(null);
  };

  // Replacing a preview must first restore the previous one. The SDK's
  // revert handle is single-use, even if some controls cannot be restored.
  const changeStage = async (suggestion?: StagingSuggestion) => {
    const agent = getPatternAgent();
    if (!agent || stagingBusy) {
      return;
    }
    setStagingBusy(true);
    try {
      if (activeStage) {
        clearStage();
        const failed = await activeStage.revert();
        if (failed.length > 0) {
          notify(
            `Couldn't restore ${failed.length} of ${activeStage.applied.length} staged changes`,
          );
          return;
        }
        if (!suggestion) {
          notify("Reverted staged changes");
        }
      }
      if (!suggestion) {
        return;
      }
      const labels = new Map(agent.snapshot().map(({ ref, label }) => [ref, label ?? ref]));
      const staged = await stageChanges(agent, suggestion.changes);
      const skipped = suggestion.changes.length - staged.applied.length;
      if (!staged.applied.length) {
        notify("The bridge couldn't apply any of the proposed changes");
        return;
      }
      setActiveStage({
        suggestion,
        applied: staged.applied.map((entry) => ({
          ...entry,
          label: labels.get(entry.ref) ?? entry.ref,
        })),
        skipped,
        revert: async () => staged.revert(),
      });
      notify(
        skipped
          ? `Skipped ${skipped} of ${suggestion.changes.length} steps`
          : `Staged ${suggestion.label}`,
      );
    } catch (error) {
      console.error("Pattern preview failed", error);
      notify("Preview interrupted. Check the controls before continuing.");
    } finally {
      setStagingBusy(false);
    }
  };
  return {
    activeStage,
    stagingBusy,
    stage: changeStage,
    revert: async () => changeStage(),
    clearStage,
  };
}
