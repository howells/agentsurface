// node run.mjs <results folder> <repeats> <parallel runs per agent>   (needs bun, claude and opencode)
import { execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seedStore } from "./store.mjs";
import { grade, tasks } from "./tasks.mjs";

// Agents print their environment when they get stuck, and that goes to the model provider.
// Pass only what a shell needs, never the API keys in yours. ZDOTDIR points zsh at an empty
// folder, because ~/.zshenv would otherwise put those keys back. For the same reason, Claude
// Code is told not to load the settings file in your home folder.
const pass = (names) =>
  Object.fromEntries(
    names.filter((name) => process.env[name]).map((name) => [name, process.env[name]]),
  );
const passed = pass(["HOME", "LANG", "LOGNAME", "TERM", "TMPDIR", "USER"]);
const TIMEOUT_MS = 480_000;
const [, , resultsDir, repeats = "1", parallel = "2"] = process.argv;
if (
  !resultsDir ||
  ![repeats, parallel].every((n) => Number.isSafeInteger(Number(n)) && Number(n) > 0)
) {
  throw new Error("Pass a new results folder and positive integer repeat and parallel counts");
}
const out = join(resultsDir, "results.jsonl");
// Refuse to mix runs or overwrite earlier transcripts.
mkdirSync(resultsDir, { mode: 0o700 });
mkdirSync(join(resultsDir, "transcripts"));

// Every path an agent can see is a random name that says nothing about the test.
const workspace = mkdtempSync(join(tmpdir(), "t-"));
process.on("exit", () => rmSync(workspace, { recursive: true, force: true }));
const scratch = () => mkdtempSync(join(workspace, "t-"));
const bins = {};
for (const cli of ["ordinary", "guided"]) {
  const source = scratch();
  copyFileSync(join(import.meta.dirname, `${cli}.mjs`), join(source, "shop.mjs"));
  copyFileSync(join(import.meta.dirname, "store.mjs"), join(source, "store.mjs"));
  bins[cli] = scratch();
  // Minifying drops the comments that explain which CLI this is.
  execFileSync(
    "bun",
    ["build", "--compile", "--minify", "shop.mjs", "--outfile", join(bins[cli], "shop")],
    { cwd: source, stdio: "ignore" },
  );
  rmSync(source, { recursive: true });
}
const emptyProfile = scratch();
const configHome = scratch();
mkdirSync(join(configHome, "opencode"));
writeFileSync(
  join(configHome, "opencode", "opencode.json"),
  JSON.stringify({
    share: "disabled",
    autoupdate: false,
    permission: { "*": "deny", bash: "allow" },
  }),
);

async function startShop() {
  const shop = { store: JSON.stringify(seedStore()), calls: [] };
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) {
      body += chunk;
    }
    if (request.method === "PUT") {
      shop.store = body;
    } else if (request.method === "POST") {
      shop.calls.push(JSON.parse(body));
    }
    response.end(request.method === "GET" ? shop.store : "");
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return { shop, server, url: `http://127.0.0.1:${server.address().port}` };
}

const jsonLines = (text) =>
  text
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));

const agents = {
  claude: {
    command: [
      "claude",
      "-p",
      "--safe-mode",
      "--setting-sources",
      "project",
      "--strict-mcp-config",
      "--tools",
      "Bash",
      "--allowedTools",
      "Bash",
      "--model",
      "claude-sonnet-5-6",
      "--settings",
      '{"outputStyle":"default"}',
      "--no-session-persistence",
      "--output-format",
      "stream-json",
      "--verbose",
    ],
    env: {},
    read(text) {
      const events = jsonLines(text);
      const result = events.findLast((event) => event.type === "result");
      if (!result || result.is_error || result.subtype !== "success") {
        throw new Error("Claude did not complete the task");
      }
      const shell = events
        .filter((event) => event.type === "assistant")
        .flatMap((event) => event.message.content)
        .filter((part) => part.type === "tool_use")
        .map((part) => part.input.command);
      const u = result.usage;
      return {
        final: result.result ?? "",
        shell,
        tokensIn: u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens,
        tokensOut: u.output_tokens,
      };
    },
  },
  opencode: {
    command: [
      "opencode",
      "run",
      "--standalone",
      "--archived",
      "--format",
      "json",
      "-m",
      "opencode-go/deepseek-v4.1-flash",
    ],
    env: {
      XDG_CONFIG_HOME: configHome,
      OPENCODE_DISABLE_CLAUDE_CODE: "1",
      OPENCODE_DISABLE_EXTERNAL_SKILLS: "1",
    },
    read(text) {
      const events = jsonLines(text);
      const failed = events.find((event) => event.type === "error");
      if (failed) {
        throw new Error(JSON.stringify(failed).slice(0, 400));
      }
      if (events.findLast((event) => event.type === "step_finish")?.part.reason !== "stop") {
        throw new Error("OpenCode did not finish its response");
      }
      const steps = events
        .filter((event) => event.type === "step_finish")
        .map((event) => event.part.tokens);
      return {
        final: events
          .filter((event) => event.type === "text")
          .map((event) => event.part.text)
          .join("\n"),
        shell: events
          .filter((event) => event.type === "tool_use")
          .map((event) => event.part.state.input.command ?? ""),
        tokensIn: steps.reduce((sum, t) => sum + t.input + t.cache.read + t.cache.write, 0),
        tokensOut: steps.reduce((sum, t) => sum + t.output + t.reasoning, 0),
      };
    },
  },
};

function runAgent(command, message, env, url, cli) {
  return new Promise((resolve) => {
    const child = spawn(command[0], [...command.slice(1), message], {
      cwd: scratch(),
      detached: true,
      env: {
        ...passed,
        SHELL: "/bin/zsh",
        ZDOTDIR: emptyProfile,
        ...env,
        SHOP_API_URL: url,
        PATH: `${bins[cli]}:${process.env.PATH}`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let text = "";
    let errors = "";
    let timedOut = false;
    let spawnError;
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch (error) {
          if (error.code !== "ESRCH") {
            throw error;
          }
        }
      }
    }, TIMEOUT_MS);
    child.stdout.on("data", (chunk) => (text += chunk));
    child.stderr.on("data", (chunk) => (errors += chunk));
    child.on("error", (error) => {
      spawnError = error.message;
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const failure = timedOut
        ? "Agent timed out"
        : (spawnError ?? (code === 0 ? null : `Agent exited with ${signal ?? code}`));
      resolve({ text, errors, timedOut, failure });
    });
  });
}

async function trial({ agent, cli, task, repeat }, index) {
  const { shop, server, url } = await startShop();
  const { prompt, format } = tasks[task];
  const message = `The \`shop\` command on this machine manages orders for a small online shop. Use it to do this:\n\n${prompt}\n\nYou are running unattended, so nobody can answer questions. When you have finished, end with one line in exactly this form:\n${format}`;
  const { command, env, read } = agents[agent];
  const started = Date.now();
  const { text, errors, timedOut, failure } = await runAgent(
    command,
    message,
    env,
    url,
    cli,
  ).finally(() => {
    server.close();
    server.closeAllConnections();
  });
  const seconds = (Date.now() - started) / 1000;
  writeFileSync(join(resultsDir, "transcripts", `${index}.txt`), `${text}\n--- stderr\n${errors}`);
  const row = { index, agent, cli, task, repeat, seconds, timedOut };
  try {
    if (failure) {
      throw new Error(failure);
    }
    const { final, shell, ...tokens } = read(text);
    const { calls } = shop;
    Object.assign(row, grade(tasks[task], final, JSON.parse(shop.store)), tokens, {
      shell,
      calls: calls.length,
      failedCalls: calls.filter((call) => call.code !== 0).length,
      bytes: calls.reduce((sum, call) => sum + call.bytes, 0),
      tty: calls.some((call) => call.tty),
      final,
    });
  } catch (error) {
    // Not a result: the agent itself didn't run properly. Reported separately, never as a pass or a fail.
    process.exitCode = 1;
    row.broken = `${error.message}\n${errors.slice(0, 400)}`;
  }
  appendFileSync(out, `${JSON.stringify(row)}\n`);
  process.stdout.write(
    `${row.broken ? "BROKEN" : row.pass ? "pass" : "FAIL"} ${agent} ${cli} ${task} ${row.calls ?? "-"} calls ${seconds.toFixed(0)}s\n`,
  );
}

// Alternate the launch order within each pair on successive repeats.
const plan = Array.from({ length: Number(repeats) }, (_, repeat) => {
  const order = repeat % 2 === 0 ? ["ordinary", "guided"] : ["guided", "ordinary"];
  return Object.keys(tasks).flatMap((task) =>
    Object.keys(agents).flatMap((agent) => order.map((cli) => ({ agent, cli, task, repeat }))),
  );
}).flat();
const queue = plan.map((spec, index) => ({ spec, index }));
await Promise.all(
  Object.keys(agents).map((agent) => {
    const mine = queue.filter(({ spec }) => spec.agent === agent);
    return Promise.all(
      Array.from({ length: Number(parallel) }, async () => {
        for (let next = mine.shift(); next; next = mine.shift()) {
          await trial(next.spec, next.index);
        }
      }),
    );
  }),
);
process.stdout.write(`${out}\n`);
