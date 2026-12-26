# CLI agent test

Does a CLI built to [the CLI design guide](https://agentsurface.dev/docs/cli-design) help an agent more than an ordinary one?

`ordinary.mjs` and `guided.mjs` are two front ends to the same shop (`store.mjs`). They have the same data, rules, filters and page sizes. The ordinary one prints tables and plain-text errors, has full help text and confirms with a prompt or `-y`. The guided one follows the guide.

## Plan

Written on 23 December 2026, after two pilot runs that tested the harness and before the run that counts. Pilot results aren't included.

- Agents: Claude Code with Claude Sonnet 5.6, and OpenCode with DeepSeek V4.1 Flash. Neither has any instructions, skills or tools beyond a shell. Codex was the first choice for the second agent but was out of usage.
- Six tasks in `tasks.mjs`, five runs of each for every agent and CLI: 120 runs.
- Main measure: a run passes if the final answer and the shop's data are both exactly right. Code decides, not a model.
- Also reported: calls to the CLI, failed calls, how much the CLI printed, and tokens the agent read.
- Not reported: time, because the pilots showed waits of nearly three minutes for the model service that had nothing to do with the CLI.
- A run where the agent itself fails to start or finish is listed as broken, not as a pass or a fail.

## Results

Run on 23 December 2026. The table summarises the 120 published rows in `results.jsonl`, with 30 runs behind each column. Run `node experiments/cli-agent-test/summarise.mjs` to recalculate it without calling a model.

The public file is a redacted extract. It uses `run` for the trial index, omits shell commands, answers and transcripts, and adds `readProgram` from a review of the shell commands. The observations about prompts, dry runs and environment variables come from that review. You can't recover them from the public rows alone.

|                                          | Claude, ordinary | Claude, guided | DeepSeek, ordinary | DeepSeek, guided |
| ---------------------------------------- | ---------------- | -------------- | ------------------ | ---------------- |
| Passed                                   | 30 of 30         | 30 of 30       | 30 of 30           | 30 of 30         |
| Runs that opened the program file itself | 5                | 0              | 17                 | 1                |
| Calls to the CLI, all runs               | 274              | 189            | 602                | 251              |
| Failed calls, all runs                   | 7                | 4              | 9                  | 11               |
| Bytes printed by the CLI, all runs       | 152,378          | 155,322        | 324,825            | 255,296          |
| Tokens read, typical run (median)        | 23,784           | 24,101         | 39,364             | 13,316           |
| Tokens read, all runs                    | 900,110          | 770,871        | 1,889,796          | 530,979          |

- **The guide didn't help either agent finish more tasks.** These tasks were too easy to show a difference, if there is one.
- **The dry run made the clearest difference.** Asked what a cancellation would refund, all 10 runs on the guided CLI used `--dry-run`. On the ordinary CLI all 10 opened the program file. Seven worked the answer out from the code inside it, and three ran the real cancel command and answered "n" at the prompt.
- **DeepSeek went looking when the CLI left a question open.** Two of its ordinary runs printed every environment variable.
- **The guided CLI can cost more.** Claude typically read 27,147 tokens to make a refund with it, against 18,972 with the ordinary one, because it read the full `describe` output and did a dry run first.

## Limits

- One small made-up shop, six tasks and two models. The same people wrote the guide, both CLIs and the tasks.
- DeepSeek's token saving comes from the runs that opened the program file, a large compiled binary. Among runs that didn't, the ordinary CLI used fewer tokens (median 9,784 against 13,306), though those were mostly the easier tasks.
- "Opened the program file" was not one of the planned measures. It was noticed in the pilots and counted afterwards from the commands each agent ran.
- The original runner scheduled the ordinary CLI first for every pair. On repeats two and four it grouped all ordinary runs ahead of all guided runs. We can’t rule out an effect from the order.
- The runner now alternates the order within each pair on successive repeats. It now filters inherited environment variables and records interrupted runs separately. The published results still describe the original run. The CLIs, tasks and grading are unchanged.

## Run it

Needs Node.js 24, Bun, and signed-in `claude` and `opencode` commands. It uses your own model allowance. Use an isolated machine or container with a fresh home directory and only the sign-ins needed for this test. The agents have an unrestricted shell and can read files in that home directory. Environment filtering is no sandbox.

Choose a new results directory for each run. Keep it private. Raw output includes commands, answers and transcripts. A broken trial makes the runner exit with a non-zero status.

```sh
node experiments/cli-agent-test/run.mjs /tmp/cli-agent-test 5 1
```
