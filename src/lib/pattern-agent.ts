"use client";

import { createAgent } from "@ui-sdk/react/agent";
import type { StagedChange } from "@ui-sdk/react/history";

export type PatternAgent = ReturnType<typeof createAgent>;

export const allowPatternAction = (step: { confirm?: string }) => !step.confirm;

let cachedAgent: PatternAgent | null = null;

/**
 * Returns the browser-only ui-sdk agent bridge for the Pattern Studio.
 * Lazily created once on the client so SSR never touches DOM globals and
 * every mounted control registers into one shared bridge.
 */
export function getPatternAgent(): PatternAgent | null {
  if (typeof window === "undefined") {
    return null;
  }
  cachedAgent ??= createAgent({
    allow: allowPatternAction,
  });
  return cachedAgent;
}

export interface StagingSuggestion {
  id: string;
  label: string;
  summary: string;
  changes: readonly StagedChange[];
}

/**
 * Curated multi-parameter proposals applied through `stageChanges(agent, changes)`
 * against the real mounted controls. Every numeric value matches RILEY_RANGES bounds and step.
 */
export const STAGING_SUGGESTIONS: readonly StagingSuggestion[] = [
  {
    id: "cataract-ribbon",
    label: "Cataract ribbon",
    summary: "Drifting wave with wide crest ribbons",
    changes: [
      { ref: "Kind", value: "wave" },
      { ref: "Direction", value: "across" },
      { ref: "Lines", value: 36 },
      { ref: "Height", value: 42 },
      { ref: "Length", value: 260 },
      { ref: "Drift per line", value: 0.03 },
      { ref: "Swell on each crest", value: 0.72 },
      { ref: "How far up the lines fray", value: 0 },
    ],
  },
  {
    id: "movement-in-squares",
    label: "Movement in squares",
    summary: "Compressed vertical fold across 52 bars",
    changes: [
      { ref: "Kind", value: "bars" },
      { ref: "Direction", value: "across" },
      { ref: "Lines", value: 52 },
      { ref: "Height", value: 0 },
      { ref: "Spacing across the field", value: 0.85 },
      { ref: "Swell on each crest", value: 0 },
      { ref: "Across", value: 0.68 },
      { ref: "How far up the lines fray", value: 0 },
    ],
  },
  {
    id: "frayed-ripple",
    label: "Frayed ripple",
    summary: "Concentric rings loosening along the lower edge",
    changes: [
      { ref: "Kind", value: "ripple" },
      { ref: "Direction", value: "across" },
      { ref: "Lines", value: 46 },
      { ref: "Height", value: 28 },
      { ref: "Spacing across the field", value: -0.35 },
      { ref: "Swell on each crest", value: 0 },
      { ref: "How far up the lines fray", value: 0.45 },
    ],
  },
];
