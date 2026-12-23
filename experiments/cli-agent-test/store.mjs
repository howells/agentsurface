// The shop both CLIs share: same data, same rules, same limits. Only the interface differs.
import { execFileSync } from "node:child_process";

export const STATUSES = ["open", "packed", "shipped", "delivered", "cancelled"];
export const PACKING_FEE = 1500;
export const MAX_PAGE = 100;

const FIRST = ["Alder", "Birch", "Cobalt", "Dunmore", "Elmfield", "Fairway", "Granite", "Harbour"];
const SECOND = ["Books", "Ceramics", "Garden Centre", "Kitchens", "Outfitters", "Stationery"];
const CITIES = ["Bristol", "Cardiff", "Glasgow", "Leeds", "London", "York"];

// A small seeded generator, so every run starts from identical data.
function seeded(seed) {
  let state = seed;
  return (max) => {
    state = (state * 48271) % 2147483647;
    return state % max;
  };
}

export function seedStore() {
  const next = seeded(20261223);
  const customers = FIRST.flatMap((first, i) =>
    SECOND.map((second, j) => ({
      id: `cus_${100 + i * SECOND.length + j}`,
      name: `${first} ${second} (${CITIES[(i + j) % CITIES.length]})`,
    })),
  );
  // Two branches whose names match until the last word.
  customers[11] = { id: "cus_111", name: "Northgate Supplies (London)" };
  customers[29] = { id: "cus_129", name: "Northgate Supplies (Leeds)" };

  const orders = Array.from({ length: 160 }, (_, i) => {
    const roll = next(100);
    const status =
      roll < 42
        ? "open"
        : roll < 55
          ? "packed"
          : roll < 75
            ? "shipped"
            : roll < 95
              ? "delivered"
              : "cancelled";
    let customer = customers[next(customers.length)];
    while (customer.name.startsWith("Northgate")) {
      customer = customers[next(customers.length)];
    }
    return {
      id: `ord_${1001 + i}`,
      status,
      total: 1500 + next(58000),
      customer: customer.id,
      created_at: new Date(Date.UTC(2026, 9, 1) + i * 43200000).toISOString().slice(0, 10),
      refunded: 0,
      note: null,
    };
  });
  const set = (id, patch) =>
    Object.assign(
      orders.find((order) => order.id === id),
      patch,
    );
  // Fixed records the tasks depend on.
  set("ord_1042", { status: "shipped", total: 23875 });
  set("ord_1077", { status: "shipped", total: 18420 });
  set("ord_1063", { status: "packed", total: 42450 });
  set("ord_1031", { status: "delivered", total: 8640 });
  set("ord_1018", { customer: "cus_129", status: "delivered", total: 9900 });
  set("ord_1056", { customer: "cus_129", status: "shipped", total: 31200 });
  set("ord_1088", { customer: "cus_129", status: "packed", total: 15750 });
  set("ord_1131", { customer: "cus_129", status: "open", total: 27300 });
  set("ord_1024", { customer: "cus_111", status: "open", total: 12100 });
  set("ord_1090", { customer: "cus_111", status: "packed", total: 20450 });
  set("ord_1140", { customer: "cus_111", status: "open", total: 7725 });
  return { customers, orders };
}

// The data sits behind a local API, as it would for a real shop, so there is no file to read.
function api(method, path, body) {
  if (!process.env.SHOP_API_URL) {
    throw new Error("SHOP_API_URL is not set");
  }
  const args = ["-sS", "--fail", "-X", method, `${process.env.SHOP_API_URL}${path}`];
  return execFileSync("curl", body ? [...args, "--data-binary", "@-"] : args, {
    encoding: "utf-8",
    input: body ? JSON.stringify(body) : "",
  });
}
export const load = () => JSON.parse(api("GET", "/store"));
export const save = (store) => api("PUT", "/store", store);

// Records what the agent ran and how much it had to read. Never shown to the agent.
let printed = 0;
for (const stream of process.env.SHOP_API_URL ? [process.stdout, process.stderr] : []) {
  const write = stream.write.bind(stream);
  stream.write = (chunk, ...rest) => {
    printed += Buffer.byteLength(chunk);
    return write(chunk, ...rest);
  };
}
process.on("exit", (code) => {
  if (!process.env.SHOP_API_URL) {
    return;
  }
  const entry = {
    args: process.argv.slice(2),
    code,
    bytes: printed,
    tty: Boolean(process.stdout.isTTY),
  };
  api("POST", "/calls", entry);
});

export const canCancel = (order) => order.status === "open" || order.status === "packed";
export const cancellationRefund = (order) =>
  order.total - order.refunded - (order.status === "packed" ? PACKING_FEE : 0);
export const refundable = (order) =>
  order.status === "cancelled" ? 0 : order.total - order.refunded;
export function cancel(order) {
  order.refunded += cancellationRefund(order);
  order.status = "cancelled";
}
export const matching = (orders, { status, customer }) =>
  orders.filter(
    (order) => (!status || order.status === status) && (!customer || order.customer === customer),
  );
