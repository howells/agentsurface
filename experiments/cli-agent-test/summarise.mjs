// Reproduce the published table from the redacted observations, without running agents.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tasks } from "./tasks.mjs";

const rows = readFileSync(new URL("./results.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse);
assert.equal(rows.length, 120);
assert.equal(new Set(rows.map((row) => row.run)).size, 120);

function medianTokens(runs) {
  const sorted = runs.map((row) => row.tokensIn).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return Math.round((sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2);
}

const table = {};
for (const agent of ["claude", "opencode"]) {
  for (const cli of ["ordinary", "guided"]) {
    const runs = rows.filter((row) => row.agent === agent && row.cli === cli);
    assert.equal(runs.length, 30);
    for (const task of Object.keys(tasks)) {
      assert.equal(runs.filter((row) => row.task === task).length, 5);
    }
    const sum = (key) => runs.reduce((total, row) => total + row[key], 0);
    table[`${agent} ${cli}`] = {
      passed: sum("pass"),
      opened: sum("readProgram"),
      calls: sum("calls"),
      failed: sum("failedCalls"),
      bytes: sum("bytes"),
      median: medianTokens(runs),
      total: sum("tokensIn"),
      refundMedian: medianTokens(runs.filter((row) => row.task === "refund")),
      unopenedMedian: medianTokens(runs.filter((row) => !row.readProgram)),
    };
  }
}
console.table(table);
