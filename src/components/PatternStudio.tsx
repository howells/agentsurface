"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  Link2,
  RotateCcw,
  Shuffle,
  Sparkles,
  Undo2,
} from "lucide-react";
import { registerTools } from "@ui-sdk/react/agent";
import type { AgentComponent, ObservedChange } from "@ui-sdk/react/agent";
import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { stageChanges } from "@ui-sdk/react/history";
import type { StagedChange } from "@ui-sdk/react/history";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from "@ui-sdk/react/slider";
import { GLOSSARY_PATTERNS } from "@/data/glossary-patterns";
import { STAGING_SUGGESTIONS, getPatternAgent } from "@/lib/pattern-agent";
import type { PatternAgent, StagingSuggestion } from "@/lib/pattern-agent";
import {
  KIND_LABELS,
  RILEY_DEFAULTS,
  RILEY_KINDS,
  RILEY_RANGES,
  encodeRiley,
  randomRiley,
  rileyPaths,
  rileySvg,
} from "@/lib/riley";
import type { RileyKind, RileyParams } from "@/lib/riley";
import { cn } from "@/lib/utils";

declare global {
  interface Window {
    agent?: PatternAgent;
  }
}

type NumericKey = keyof typeof RILEY_RANGES;

const PRESETS = [
  { category: "Hatch", params: RILEY_DEFAULTS, slug: "hatch" },
  ...GLOSSARY_PATTERNS,
];

const GROUPS: { title: string; controls: { key: NumericKey; label: string; unit?: string }[] }[] = [
  {
    title: "Field",
    controls: [
      { key: "lines", label: "Lines" },
      { key: "weight", label: "Weight", unit: "px" },
    ],
  },
  {
    title: "Wave",
    controls: [
      { key: "amplitude", label: "Height", unit: "px" },
      { key: "wavelength", label: "Length", unit: "px" },
      { key: "drift", label: "Drift per line" },
    ],
  },
  {
    title: "Progression",
    controls: [
      { key: "ampGrow", label: "Height across the field" },
      { key: "spacingGrow", label: "Spacing across the field" },
      { key: "extent", label: "How far down the field reaches" },
      { key: "compress", label: "Length along the line" },
    ],
  },
  {
    title: "Ribbon",
    controls: [{ key: "ribbon", label: "Swell on each crest" }],
  },
  {
    title: "Position",
    controls: [
      { key: "focusX", label: "Across" },
      { key: "focusY", label: "Down" },
    ],
  },
  {
    title: "Loose bottom",
    controls: [
      { key: "loose", label: "How far up the lines fray" },
      { key: "seed", label: "Which lines drop out" },
    ],
  },
];

const SIZE = 1024;

function formatValue(key: NumericKey, value: number) {
  const { step } = RILEY_RANGES[key];
  return step >= 1 ? String(Math.round(value)) : value.toFixed(step < 0.01 ? 3 : 2);
}

function formatBridgeValue(value: unknown): string {
  if (typeof value === "number") {
    return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)));
  }
  if (value === null || value === undefined) {
    return "none";
  }
  return String(value);
}

function samePreset(a: RileyParams, b: RileyParams) {
  return encodeRiley(a) === encodeRiley(b);
}

const buttonStyle =
  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-fd-border px-2.5 type-small text-fd-foreground transition-colors hover:bg-fd-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring disabled:cursor-default disabled:opacity-50";

const roundPillStyle =
  "h-8 cursor-pointer rounded-full border border-fd-border px-3 type-small text-fd-muted-foreground transition-colors hover:border-fd-ring hover:text-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring data-checked:border-fd-foreground data-checked:bg-fd-foreground data-checked:text-fd-background";

const squarePillStyle =
  "h-7 cursor-pointer rounded-md border border-fd-border px-2.5 type-small text-fd-muted-foreground transition-colors hover:border-fd-ring hover:text-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring data-checked:border-fd-foreground data-checked:bg-fd-foreground data-checked:text-fd-background";

interface ActiveStage {
  suggestion: StagingSuggestion;
  applied: readonly {
    ref: string;
    label: string;
    key: string;
    before: unknown;
    value: unknown;
  }[];
  revert: () => Promise<StagedChange[]>;
}

interface LastChangeSummary {
  label: string;
  previous: unknown;
  value: unknown;
  source: string;
}

export function PatternStudio({ initial }: { initial: RileyParams }) {
  const [params, setParams] = useState<RileyParams>(initial);
  const [notice, setNotice] = useState<string | null>(null);
  const [webMcpActive, setWebMcpActive] = useState(false);
  const [snapshot, setSnapshot] = useState<AgentComponent[]>([]);
  const [snapshotOpen, setSnapshotOpen] = useState(false);
  const [stagingBusy, setStagingBusy] = useState(false);
  const [activeStage, setActiveStage] = useState<ActiveStage | null>(null);
  const [lastChange, setLastChange] = useState<LastChangeSummary | null>(null);

  const paths = useMemo(() => rileyPaths(params, SIZE), [params]);
  const query = encodeRiley(params);

  const activePresetSlug = useMemo(
    () => PRESETS.find((preset) => samePreset(preset.params, params))?.slug ?? null,
    [params],
  );

  const stagedLabels = useMemo(
    () =>
      new Set(
        activeStage?.applied
          .filter((entry) => entry.before !== entry.value)
          .map((entry) => entry.label),
      ),
    [activeStage],
  );

  // Keep the URL in step so a link reproduces the pattern.
  useEffect(() => {
    const url = query ? `?${query}` : location.pathname;
    history.replaceState(null, "", url);
  }, [query]);

  // Register the ui-sdk Runtime UI Agent Bridge on WebMCP alongside DocumentationTools.
  useEffect(() => {
    const agent = getPatternAgent();
    if (!agent) {
      return;
    }

    const modelContext = (
      document as Document & { modelContext?: { registerTool?: (...args: unknown[]) => unknown } }
    ).modelContext;
    setWebMcpActive(typeof modelContext?.registerTool === "function");

    const unregister = registerTools(agent, {
      allow: (step) => !step.confirm,
    });
    window.agent = agent;

    const refreshSnapshot = () => {
      setSnapshot(agent.snapshot());
    };
    refreshSnapshot();

    const unsubscribe = agent.subscribe((change: ObservedChange) => {
      setLastChange({
        label: change.label ?? change.ref,
        previous: change.previous,
        value: change.value,
        source: change.source,
      });
      queueMicrotask(refreshSnapshot);
    });

    return () => {
      unsubscribe();
      unregister();
      if (window.agent === agent) {
        delete window.agent;
      }
    };
  }, []);

  // Refresh the snapshot preview when params change through React state.
  useEffect(() => {
    const agent = getPatternAgent();
    if (!agent) {
      return;
    }
    const id = requestAnimationFrame(() => {
      setSnapshot(agent.snapshot());
    });
    return () => {
      cancelAnimationFrame(id);
    };
  }, [params]);

  useEffect(() => {
    if (!notice) {
      return;
    }
    const id = setTimeout(() => {
      setNotice(null);
    }, 1800);
    return () => {
      clearTimeout(id);
    };
  }, [notice]);

  const update = (key: NumericKey, value: number) => {
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const copy = async (text: string, label: string) => {
    await navigator.clipboard.writeText(text);
    setNotice(label);
  };

  const download = () => {
    const blob = new Blob([rileySvg(params, SIZE)], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "line-field.svg";
    a.click();
    URL.revokeObjectURL(url);
    setNotice("Downloaded");
  };

  const handleStageSuggestion = async (suggestion: StagingSuggestion) => {
    const agent = getPatternAgent();
    if (!agent || stagingBusy) {
      return;
    }
    setStagingBusy(true);
    try {
      if (activeStage) {
        await activeStage.revert();
        setActiveStage(null);
      }
      const beforeSnapshot = agent.snapshot();
      const labelsByRef = new Map(
        beforeSnapshot.map((component) => [component.ref, component.label ?? component.ref]),
      );
      const staged = await stageChanges(agent, suggestion.changes);
      setActiveStage({
        suggestion,
        applied: staged.applied.map((entry) => ({
          ...entry,
          label: labelsByRef.get(entry.ref) ?? entry.ref,
        })),
        revert: async () => staged.revert(),
      });
      setSnapshot(agent.snapshot());
      setNotice(`Staged ${suggestion.label}`);
    } finally {
      setStagingBusy(false);
    }
  };

  const handleRevertStage = async () => {
    if (!activeStage || stagingBusy) {
      return;
    }
    setStagingBusy(true);
    try {
      const notRestored = await activeStage.revert();
      setActiveStage(null);
      const agent = getPatternAgent();
      if (agent) {
        setSnapshot(agent.snapshot());
      }
      setNotice(
        notRestored.length === 0
          ? "Reverted staged changes"
          : `Couldn't restore ${notRestored.length} of ${activeStage.applied.length} staged changes`,
      );
    } finally {
      setStagingBusy(false);
    }
  };

  const handleKeepStage = () => {
    if (!activeStage) {
      return;
    }
    setActiveStage(null);
    setNotice("Kept staged changes");
  };

  const changedEntries = activeStage?.applied.filter((entry) => entry.before !== entry.value) ?? [];

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_19rem] lg:gap-12">
      <div className="min-w-0">
        <RadioGroup
          aria-label="Preset"
          value={activePresetSlug}
          onValueChange={(slug) => {
            const preset = PRESETS.find((candidate) => candidate.slug === slug);
            if (preset) {
              setActiveStage(null);
              setParams(preset.params);
            }
          }}
          className="flex flex-wrap items-center gap-2"
        >
          {PRESETS.map((preset) => (
            <Radio key={preset.slug} value={preset.slug} className={roundPillStyle}>
              {preset.category}
            </Radio>
          ))}
        </RadioGroup>

        <div className="mt-5 overflow-hidden rounded-2xl border border-fd-border bg-fd-card text-fd-foreground shadow-sm">
          <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="block aspect-square w-full">
            <title>Preview of the line field</title>
            {paths.map(({ d, fill }, i) =>
              fill ? (
                <path key={i} d={d} fill="currentColor" />
              ) : (
                <path
                  key={i}
                  d={d}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={params.weight}
                  strokeLinecap="round"
                />
              ),
            )}
          </svg>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            onClick={() => {
              setActiveStage(null);
              setParams((prev) => randomRiley(Date.now() % 1e9, { loose: prev.loose }));
            }}
            className={buttonStyle}
          >
            <Shuffle aria-hidden="true" className="size-3.5" />
            <span>Shuffle</span>
          </Button>
          <Button
            data-agent-confirm="Download the current line field as line-field.svg"
            onClick={download}
            className={buttonStyle}
          >
            <Download aria-hidden="true" className="size-3.5" />
            <span>Download SVG</span>
          </Button>
          <Button
            onClick={async () => copy(rileySvg(params, SIZE), "SVG copied")}
            className={buttonStyle}
          >
            <Copy aria-hidden="true" className="size-3.5" />
            <span>Copy SVG</span>
          </Button>
          <Button onClick={async () => copy(location.href, "Link copied")} className={buttonStyle}>
            <Link2 aria-hidden="true" className="size-3.5" />
            <span>Copy link</span>
          </Button>
          <Button
            data-agent-confirm="Reset all pattern parameters to Hatch defaults"
            onClick={() => {
              setActiveStage(null);
              setParams(RILEY_DEFAULTS);
            }}
            disabled={samePreset(params, RILEY_DEFAULTS)}
            className={buttonStyle}
          >
            <RotateCcw aria-hidden="true" className="size-3.5" />
            <span>Reset</span>
          </Button>
          <output
            className={cn(
              "ml-1 inline-flex items-center gap-1 type-small text-fd-muted-foreground transition-opacity",
              notice ? "opacity-100" : "opacity-0",
            )}
          >
            <Check aria-hidden="true" className="size-3.5" /> {notice}
          </output>
        </div>

        {/* Marked data-agent-hidden so the bridge demo chrome stays out of agent.snapshot(). */}
        <section
          data-agent-hidden
          aria-label="Runtime UI Agent Bridge demo"
          className="mt-6 rounded-xl border border-fd-border bg-fd-card p-5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="type-small text-fd-accent-foreground">Runtime UI Agent Bridge</p>
              <p className="mt-1 type-body text-fd-muted-foreground">
                Every studio control registers in a live{" "}
                <code className="font-mono type-small text-fd-foreground">ui-sdk</code> bridge.
                Stage a multi-parameter suggestion onto the real controls below, inspect the diff,
                then keep or revert it.
              </p>
            </div>
            <Link
              href="/docs/agentic-ui/runtime-ui-bridge"
              className="shrink-0 type-small text-fd-foreground underline underline-offset-4 focus-ring"
            >
              Read the guide
            </Link>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 type-small text-fd-muted-foreground">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-fd-border bg-fd-background px-2.5 py-0.5 tabular-nums text-fd-foreground">
              {snapshot.length} mounted controls
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-fd-border bg-fd-background px-2.5 py-0.5">
              {webMcpActive
                ? "WebMCP active: snapshot, query, act + search_docs, get_page"
                : "WebMCP inactive in this browser — local bridge & window.agent active"}
            </span>
            {lastChange ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-fd-border bg-fd-background px-2.5 py-0.5 font-mono tabular-nums">
                {lastChange.label}: {formatBridgeValue(lastChange.previous)} →{" "}
                {formatBridgeValue(lastChange.value)} ({lastChange.source})
              </span>
            ) : null}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {STAGING_SUGGESTIONS.map((suggestion) => {
              const isStaged = activeStage?.suggestion.id === suggestion.id;
              return (
                <button
                  key={suggestion.id}
                  type="button"
                  disabled={stagingBusy}
                  onClick={() => {
                    void handleStageSuggestion(suggestion);
                  }}
                  aria-pressed={isStaged}
                  className={cn(
                    buttonStyle,
                    isStaged &&
                      "border-fd-foreground bg-fd-foreground text-fd-background hover:bg-fd-foreground/90",
                  )}
                >
                  <Sparkles aria-hidden="true" className="size-3.5" />
                  Stage “{suggestion.label}”
                </button>
              );
            })}
          </div>

          {activeStage ? (
            <div className="mt-4 rounded-lg border border-fd-ring/40 bg-fd-accent/40 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="type-small text-fd-foreground">
                    Staged via <code className="font-mono">stageChanges()</code>:{" "}
                    {activeStage.suggestion.label}
                  </p>
                  <p className="type-small text-fd-muted-foreground">
                    {activeStage.suggestion.summary}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={stagingBusy}
                    onClick={() => {
                      void handleRevertStage();
                    }}
                    className={buttonStyle}
                  >
                    <Undo2 aria-hidden="true" className="size-3.5" /> Revert
                  </button>
                  <button
                    type="button"
                    disabled={stagingBusy}
                    onClick={handleKeepStage}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-fd-foreground bg-fd-foreground px-2.5 type-small text-fd-background transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring disabled:opacity-50"
                  >
                    <Check aria-hidden="true" className="size-3.5" /> Keep
                  </button>
                </div>
              </div>

              {changedEntries.length > 0 ? (
                <ul className="mt-3 flex flex-wrap gap-1.5">
                  {changedEntries.map((entry) => (
                    <li
                      key={`${entry.ref}-${entry.key}`}
                      className="rounded border border-fd-border bg-fd-background px-2 py-0.5 font-mono type-small tabular-nums text-fd-foreground"
                    >
                      {entry.label}: {formatBridgeValue(entry.before)} →{" "}
                      {formatBridgeValue(entry.value)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 type-small text-fd-muted-foreground">
                  All targeted controls already matched this suggestion.
                </p>
              )}
            </div>
          ) : null}

          <div className="mt-4 border-t border-fd-border pt-3">
            <button
              type="button"
              onClick={() => {
                setSnapshotOpen((prev) => !prev);
              }}
              aria-expanded={snapshotOpen}
              className="inline-flex cursor-pointer items-center gap-1.5 type-small text-fd-muted-foreground transition-colors hover:text-fd-foreground focus-ring"
            >
              <ChevronDown
                aria-hidden="true"
                className={cn("size-3.5 transition-transform", snapshotOpen && "rotate-180")}
              />
              {snapshotOpen ? "Hide live agent.snapshot()" : "Inspect live agent.snapshot()"}
            </button>
            {snapshotOpen ? (
              <pre className="mt-3 max-h-72 overflow-auto rounded-lg border border-fd-border bg-fd-background p-3 font-mono type-small text-fd-foreground">
                {JSON.stringify(snapshot, null, 2)}
              </pre>
            ) : null}
          </div>
        </section>
      </div>

      <form
        className="space-y-7"
        onSubmit={(event) => {
          event.preventDefault();
        }}
        aria-label="Pattern settings"
      >
        <fieldset>
          <legend className="flex w-full items-baseline justify-between gap-2 type-small text-fd-accent-foreground">
            <span>Kind</span>
            {stagedLabels.has("Kind") ? (
              <span data-agent-hidden aria-hidden="true" className="text-fd-foreground">
                staged
              </span>
            ) : null}
          </legend>
          <RadioGroup
            aria-label="Kind"
            value={params.kind}
            onValueChange={(next) => {
              if (next) {
                setParams((prev) => ({ ...prev, kind: next as RileyKind }));
              }
            }}
            className="mt-2.5 flex flex-wrap gap-1.5"
          >
            {RILEY_KINDS.map((kind) => (
              <Radio key={kind} value={kind} className={squarePillStyle}>
                {KIND_LABELS[kind]}
              </Radio>
            ))}
          </RadioGroup>
        </fieldset>

        <fieldset>
          <legend className="flex w-full items-baseline justify-between gap-2 type-small text-fd-accent-foreground">
            <span>Direction</span>
            {stagedLabels.has("Direction") ? (
              <span data-agent-hidden aria-hidden="true" className="text-fd-foreground">
                staged
              </span>
            ) : null}
          </legend>
          <SegmentedControl
            aria-label="Direction"
            value={params.vertical ? "down" : "across"}
            onValueChange={(next) => {
              if (next) {
                setParams((prev) => ({ ...prev, vertical: next === "down" }));
              }
            }}
            className="relative isolate mt-2.5 grid grid-cols-2 gap-1 rounded-md border border-fd-border p-1 type-small"
          >
            <SegmentedControlIndicator className="pointer-events-none absolute -z-10 top-(--segmented-control-indicator-top) left-(--segmented-control-indicator-left) h-(--segmented-control-indicator-height) w-(--segmented-control-indicator-width) rounded bg-fd-foreground transition-[top,left,width,height] duration-150 data-[activation-direction=none]:transition-none not-data-visible:hidden" />
            {[
              { label: "Across", value: "across" },
              { label: "Down", value: "down" },
            ].map((option) => (
              <SegmentedControlItem
                key={option.value}
                value={option.value}
                className="h-7 cursor-pointer rounded text-fd-muted-foreground transition-colors hover:text-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring data-checked:text-fd-background"
              >
                {option.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </fieldset>

        {GROUPS.map((group) => (
          <fieldset key={group.title}>
            <legend className="type-small text-fd-accent-foreground">{group.title}</legend>
            <div className="mt-2.5 space-y-3.5">
              {group.controls.map(({ key, label, unit }) => {
                const range = RILEY_RANGES[key];
                const isStaged = stagedLabels.has(label);
                return (
                  <Field key={key}>
                    <Slider
                      value={params[key]}
                      min={range.min}
                      max={range.max}
                      step={range.step}
                      onValueChange={(next) => {
                        if (typeof next === "number") {
                          update(key, next);
                        }
                      }}
                    >
                      <div className="flex items-baseline justify-between gap-2 type-small">
                        <FieldLabel className="text-fd-foreground">{label}</FieldLabel>
                        <span className="inline-flex items-baseline gap-1.5 tabular-nums text-fd-muted-foreground">
                          {isStaged ? (
                            <span className="text-fd-accent-foreground">staged</span>
                          ) : null}
                          <span>
                            {formatValue(key, params[key])}
                            {unit ? ` ${unit}` : ""}
                          </span>
                        </span>
                      </div>
                      <SliderControl
                        onDoubleClick={() => {
                          update(key, RILEY_DEFAULTS[key]);
                        }}
                        className="mt-1 flex h-5 w-full cursor-pointer items-center touch-none select-none"
                      >
                        <SliderTrack className="h-1 w-full rounded-full bg-fd-border">
                          <SliderIndicator
                            className={cn(
                              "rounded-full transition-colors",
                              isStaged ? "bg-fd-ring" : "bg-fd-foreground",
                            )}
                          />
                          <SliderThumb
                            className={cn(
                              "size-3.5 rounded-full border bg-fd-background shadow-xs transition-transform hover:scale-110 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-fd-ring",
                              isStaged ? "border-fd-ring" : "border-fd-foreground",
                            )}
                          />
                        </SliderTrack>
                      </SliderControl>
                    </Slider>
                  </Field>
                );
              })}
            </div>
          </fieldset>
        ))}
      </form>
    </div>
  );
}
