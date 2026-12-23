// The same shop, built to https://agentsurface.dev/docs/cli-design: JSON unless a person is
// watching, JSON errors with suggestions, documented exit codes, describe, --dry-run and --yes.
import { parseArgs } from "node:util";
import * as shop from "./store.mjs";

const ORDER_FIELDS = ["id", "status", "total", "customer", "created_at", "refunded", "note"];
const CUSTOMER_FIELDS = ["id", "name"];
const id = {
  name: "id",
  type: "string",
  required: true,
  description: "Order ID, such as ord_1001",
};
const confirmation = [
  { name: "dry-run", type: "boolean", description: "Show what would change and change nothing" },
  { name: "yes", type: "boolean", description: "Go ahead without confirmation" },
];
const listFlags = (fields, defaults) => [
  {
    name: "fields",
    type: "string",
    description: `Comma-separated, from ${fields.join(", ")} (default ${defaults.join(",")})`,
  },
  {
    name: "limit",
    type: "integer",
    default: 20,
    maximum: shop.MAX_PAGE,
    description: "Most items to return",
  },
  { name: "cursor", type: "string", description: "next_cursor from the previous page" },
];
const COMMANDS = {
  "order list": {
    description: "List orders, oldest first",
    flags: [
      {
        name: "status",
        type: "string",
        enum: shop.STATUSES,
        description: "Only orders with this status",
      },
      { name: "customer", type: "string", description: "Only orders for this customer ID" },
      ...listFlags(ORDER_FIELDS, ["id", "status", "total"]),
    ],
  },
  "order get": { description: "Show one order", args: [id] },
  "order cancel": {
    description:
      "Cancel an order and refund the customer. Only open and packed orders can be cancelled",
    args: [id],
    flags: confirmation,
  },
  "order refund": {
    description: "Refund part of an order",
    args: [id],
    flags: [
      {
        name: "amount",
        type: "integer",
        required: true,
        description: "Amount in cents, so 4200 is $42.00",
      },
      ...confirmation,
    ],
  },
  "order update": {
    description: "Set the note on an order",
    args: [id],
    flags: [
      { name: "note", type: "string", required: true, description: "Note text" },
      ...confirmation,
    ],
  },
  "customer list": {
    description: "List customers",
    flags: listFlags(CUSTOMER_FIELDS, CUSTOMER_FIELDS),
  },
  describe: { description: "List every command, flag and exit code as JSON" },
};
const EXIT_CODES = {
  0: "success",
  1: "failure",
  2: "incorrect use",
  3: "not found",
  5: "conflict",
};

const asJson = process.argv.includes("--json") || !process.stdout.isTTY;
function print(data) {
  if (asJson) {
    process.stdout.write(`${JSON.stringify(data)}\n`);
  } else if (Array.isArray(data.items)) {
    for (const item of data.items) {
      process.stdout.write(`${Object.values(item).join("\t")}\n`);
    }
  } else {
    for (const [key, value] of Object.entries(data)) {
      process.stdout.write(
        `${key}: ${typeof value === "object" ? JSON.stringify(value) : value}\n`,
      );
    }
  }
}
function fail(code, error, message, suggestions = []) {
  process.stderr.write(`${JSON.stringify({ error, message, suggestions })}\n`);
  process.exit(code);
}

let input;
try {
  input = parseArgs({
    allowPositionals: true,
    options: {
      amount: { type: "string" },
      cursor: { type: "string" },
      customer: { type: "string" },
      "dry-run": { type: "boolean" },
      fields: { type: "string" },
      help: { type: "boolean", short: "h" },
      json: { type: "boolean" },
      limit: { type: "string", default: "20" },
      note: { type: "string" },
      status: { type: "string" },
      yes: { type: "boolean" },
    },
  });
} catch (error) {
  fail(2, "invalid_flag", error.message.split(". ")[0], ["shop describe"]);
}
const { values, positionals } = input;
const name = positionals[0] === "describe" ? "describe" : positionals.slice(0, 2).join(" ");
const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;

function help() {
  if (command) {
    if (values.json) {
      return JSON.stringify({ command: name, ...command });
    }
    const args = (command.args ?? []).map((arg) => ` <${arg.name}>`).join("");
    const flags = (command.flags ?? []).map(
      (flag) =>
        `  --${flag.name}${flag.type === "boolean" ? "" : ` <${flag.enum?.join("|") ?? flag.type}>`}  ${flag.description}`,
    );
    return [`${command.description}.`, "", `Usage: shop ${name}${args} [flags]`, "", ...flags].join(
      "\n",
    );
  }
  if (values.json) {
    return JSON.stringify({ commands: COMMANDS, exit_codes: EXIT_CODES });
  }
  const lines = Object.entries(COMMANDS).map(
    ([key, value]) => `  ${key.padEnd(15)} ${value.description}`,
  );
  return [
    "Manage shop orders. Money is in whole cents.",
    "",
    "Usage: shop <command> [flags]",
    "",
    ...lines,
    "",
    "Add --help to any command for its flags.",
  ].join("\n");
}
if (values.help || positionals.length === 0) {
  process.stdout.write(`${help()}\n`);
  process.exit(0);
}
if (!command) {
  fail(2, "unknown_command", `Unknown command: ${positionals.join(" ")}`, ["shop describe"]);
}

function list(items, allowed, defaults) {
  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > shop.MAX_PAGE) {
    fail(2, "invalid_limit", `--limit must be a whole number from 1 to ${shop.MAX_PAGE}`, [
      `shop ${name} --limit 20`,
    ]);
  }
  const fields = values.fields?.split(",") ?? defaults;
  const unknown = fields.filter((field) => !allowed.includes(field));
  if (unknown.length > 0) {
    fail(2, "unknown_field", `No such field: ${unknown.join(", ")}`, [
      `shop ${name} --fields ${allowed.join(",")}`,
    ]);
  }
  const start = values.cursor ? items.findIndex((item) => item.id === values.cursor) + 1 : 0;
  if (values.cursor && start === 0) {
    fail(2, "invalid_cursor", "--cursor must be a next_cursor from this list", [`shop ${name}`]);
  }
  const shown = items.slice(start, start + limit);
  const more = start + limit < items.length;
  print({
    items: shown.map((item) => Object.fromEntries(fields.map((field) => [field, item[field]]))),
    total_count: items.length,
    has_more: more,
    next_cursor: more ? shown.at(-1).id : null,
  });
}

const store = shop.load();
const find = () => {
  const orderId = positionals[2];
  if (!orderId) {
    fail(2, "missing_argument", `${name} needs an order ID`, [
      "shop order list --fields id,status",
    ]);
  }
  return (
    store.orders.find((order) => order.id === orderId) ??
    fail(3, "order_not_found", `No order with ID ${orderId}`, [
      "shop order list --fields id,status",
    ])
  );
};
// Every change goes through here, so a dry run and a real run can't describe different things.
function change(order, message, preview, retry, apply) {
  if (values["dry-run"]) {
    print({ dry_run: true, ...preview });
  } else if (values.yes) {
    apply();
    shop.save(store);
    print({ id: order.id, status: order.status, refunded: order.refunded, note: order.note });
  } else {
    fail(2, "confirmation_required", message, [`${retry} --dry-run`, `${retry} --yes`]);
  }
}

if (name === "describe") {
  print({ commands: COMMANDS, exit_codes: EXIT_CODES, money: "whole cents, so 4200 is $42.00" });
} else if (name === "order list") {
  if (values.status && !shop.STATUSES.includes(values.status)) {
    fail(2, "invalid_status", `--status must be one of ${shop.STATUSES.join(", ")}`, [
      "shop order list --status open",
    ]);
  }
  list(shop.matching(store.orders, values), ORDER_FIELDS, ["id", "status", "total"]);
} else if (name === "customer list") {
  list(store.customers, CUSTOMER_FIELDS, CUSTOMER_FIELDS);
} else if (name === "order get") {
  print(find());
} else if (name === "order cancel") {
  const order = find();
  if (!shop.canCancel(order)) {
    fail(
      5,
      "order_not_cancellable",
      `${order.id} is ${order.status}. Only open and packed orders can be cancelled`,
    );
  }
  const refund = shop.cancellationRefund(order);
  const fee = order.status === "packed" ? shop.PACKING_FEE : 0;
  change(
    order,
    `Cancelling ${order.id} refunds ${refund} cents`,
    { would_cancel: [order.id], refund_total: refund, packing_fee: fee },
    `shop order cancel ${order.id}`,
    () => shop.cancel(order),
  );
} else if (name === "order refund") {
  const order = find();
  const amount = Number(values.amount);
  if (!Number.isInteger(amount) || amount < 1) {
    fail(2, "invalid_amount", "--amount must be a whole number of cents, so 4200 is $42.00", [
      `shop order refund ${order.id} --amount 4200 --dry-run`,
    ]);
  }
  if (amount > shop.refundable(order)) {
    fail(5, "amount_too_large", `${order.id} has ${shop.refundable(order)} cents left to refund`);
  }
  change(
    order,
    `This refunds ${amount} cents on ${order.id}`,
    { would_refund: amount, id: order.id },
    `shop order refund ${order.id} --amount ${amount}`,
    () => {
      order.refunded += amount;
    },
  );
} else {
  const order = find();
  const note =
    values.note ||
    fail(2, "missing_flag", "order update needs --note", [
      `shop order update ${order.id} --note "text" --yes`,
    ]);
  change(
    order,
    `This replaces the note on ${order.id}`,
    { would_update: order.id, note },
    `shop order update ${order.id} --note ${JSON.stringify(note)}`,
    () => {
      order.note = note;
    },
  );
}
