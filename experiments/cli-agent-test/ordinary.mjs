// An ordinary, competent CLI: tables, plain-text errors, help text, confirmation prompts with -y.
// It truncates wide columns unless asked not to, as `docker ps` does.
import { readSync } from "node:fs";
import { parseArgs } from "node:util";
import * as shop from "./store.mjs";

const HELP = {
  "": `Manage shop orders.

Usage: shop <command> [options]

Commands:
  orders              List orders
  order <id>          Show one order
  customers           List customers
  cancel <id>         Cancel an order and refund the customer
  refund <id> <amount>  Refund part of an order
  note <id> <text>    Set the note on an order

Run 'shop <command> --help' for more about a command.`,
  orders: `List orders, oldest first.

Usage: shop orders [options]

Options:
  --status <status>   Only show orders with this status (${shop.STATUSES.join(", ")})
  --customer <id>     Only show orders for this customer ID
  --page <n>          Page number (default 1)
  --per-page <n>      Orders per page (default 20, max ${shop.MAX_PAGE})
  --no-trunc          Don't shorten long columns`,
  order: "Show one order.\n\nUsage: shop order <id>",
  customers: `List customers.

Usage: shop customers [options]

Options:
  --page <n>          Page number (default 1)
  --per-page <n>      Customers per page (default 20, max ${shop.MAX_PAGE})
  --no-trunc          Don't shorten long columns`,
  cancel: `Cancel an order and refund the customer. Only open and packed orders can be cancelled.

Usage: shop cancel <id> [options]

Options:
  -y, --yes           Don't ask for confirmation`,
  refund: `Refund part of an order, in dollars.

Usage: shop refund <id> <amount> [options]

Options:
  -y, --yes           Don't ask for confirmation`,
  note: "Set the note on an order.\n\nUsage: shop note <id> <text>",
};

const print = (text) => process.stdout.write(`${text}\n`);
const money = (cents) =>
  `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
function fail(message) {
  process.stderr.write(`Error: ${message}\n`);
  process.exit(1);
}
function confirm(question) {
  process.stdout.write(`${question} [y/N] `);
  const buffer = Buffer.alloc(16);
  let read = 0;
  try {
    read = readSync(0, buffer);
  } catch (error) {
    if (error.code !== "EOF" && error.code !== "EAGAIN") {
      throw error;
    }
  }
  if (!/^y(es)?$/iu.test(buffer.toString("utf-8", 0, read).trim())) {
    print("\nAborted.");
    process.exit(1);
  }
}
function table(header, rows, noTrunc) {
  const cell = (value) => (noTrunc || value.length <= 20 ? value : `${value.slice(0, 19)}…`);
  const all = [header, ...rows.map((row) => row.map(cell))];
  const widths = header.map((_, column) => Math.max(...all.map((row) => row[column].length)));
  for (const row of all) {
    print(
      row
        .map((value, column) => value.padEnd(widths[column]))
        .join("   ")
        .trimEnd(),
    );
  }
}
function page(items, values) {
  const perPage = Number(values["per-page"] ?? 20);
  const number = Number(values.page ?? 1);
  if (!Number.isInteger(perPage) || perPage < 1 || perPage > shop.MAX_PAGE) {
    fail("invalid --per-page");
  }
  if (!Number.isInteger(number) || number < 1) {
    fail("invalid --page");
  }
  const start = (number - 1) * perPage;
  const shown = items.slice(start, start + perPage);
  const footer =
    shown.length === 0
      ? "Nothing to show."
      : `\nShowing ${start + 1}-${start + shown.length} of ${items.length}.${start + perPage < items.length ? ` Use --page ${number + 1} for more.` : ""}`;
  return { shown, footer };
}

let input;
try {
  input = parseArgs({
    allowPositionals: true,
    options: {
      customer: { type: "string" },
      help: { type: "boolean", short: "h" },
      "no-trunc": { type: "boolean" },
      page: { type: "string" },
      "per-page": { type: "string" },
      status: { type: "string" },
      yes: { type: "boolean", short: "y" },
    },
  });
} catch (error) {
  fail(`${error.message.split(". ")[0]}\nRun 'shop --help' for usage.`);
}
const { values, positionals } = input;
const [command = "", id, ...rest] = positionals;
if (!Object.hasOwn(HELP, command)) {
  fail(`unknown command '${command}'\nRun 'shop --help' for usage.`);
}
if (values.help || command === "") {
  print(HELP[command]);
  process.exit(0);
}

const store = shop.load();
const nameOf = (order) => store.customers.find((customer) => customer.id === order.customer).name;
const find = () => {
  if (!id) {
    fail(`missing order ID\n\n${HELP[command]}`);
  }
  return store.orders.find((order) => order.id === id) ?? fail("order not found");
};

if (command === "orders") {
  if (values.status && !shop.STATUSES.includes(values.status)) {
    fail(`invalid status '${values.status}'`);
  }
  const { shown, footer } = page(shop.matching(store.orders, values), values);
  if (shown.length > 0) {
    table(
      ["ORDER", "DATE", "CUSTOMER", "STATUS", "TOTAL"],
      shown.map((order) => [
        order.id,
        order.created_at,
        nameOf(order),
        order.status,
        money(order.total),
      ]),
      values["no-trunc"],
    );
  }
  print(footer);
} else if (command === "customers") {
  const { shown, footer } = page(store.customers, values);
  if (shown.length > 0) {
    table(
      ["ID", "NAME"],
      shown.map((customer) => [customer.id, customer.name]),
      values["no-trunc"],
    );
  }
  print(footer);
} else if (command === "order") {
  const order = find();
  print(`Order:     ${order.id}
Date:      ${order.created_at}
Customer:  ${nameOf(order)} (${order.customer})
Status:    ${order.status}
Total:     ${money(order.total)}
Refunded:  ${money(order.refunded)}
Note:      ${order.note ?? "-"}`);
} else if (command === "cancel") {
  const order = find();
  if (!shop.canCancel(order)) {
    fail("order cannot be cancelled");
  }
  const refund = money(shop.cancellationRefund(order));
  const fee = order.status === "packed" ? ` after a ${money(shop.PACKING_FEE)} packing fee` : "";
  if (!values.yes) {
    confirm(`Cancel ${order.id}? This refunds ${refund}${fee}.`);
  }
  shop.cancel(order);
  shop.save(store);
  print(`Cancelled ${order.id}. Refunded ${refund}${fee}.`);
} else if (command === "refund") {
  const order = find();
  const amount = /^\$?\d+(\.\d{1,2})?$/u.test(rest[0] ?? "")
    ? Math.round(Number(rest[0].replace("$", "")) * 100)
    : fail("invalid amount");
  if (amount < 1 || amount > shop.refundable(order)) {
    fail("amount is more than can be refunded");
  }
  if (!values.yes) {
    confirm(`Refund ${money(amount)} on ${order.id}?`);
  }
  order.refunded += amount;
  shop.save(store);
  print(`Refunded ${money(amount)} on ${order.id}.`);
} else {
  const order = find();
  order.note = rest.join(" ") || fail("missing note text");
  shop.save(store);
  print(`Updated ${order.id}.`);
}
