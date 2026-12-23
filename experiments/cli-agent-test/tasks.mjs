import { cancel, seedStore } from "./store.mjs";

const start = seedStore();
const large = start.orders.filter((order) => order.status === "open" && order.total > 30000);
const dollars = (cents) => (cents / 100).toFixed(2);
const none = () => {};

// `answer` is compared after lowercasing and removing $ signs, commas and spaces round the slash.
// `change` applies the only edits that should exist in the store afterwards.
export const tasks = {
  lookup: {
    title: "Look up one order",
    prompt: "What are the status and total of order ord_1042?",
    format: "ANSWER: <status> / <total in dollars, like 12.34>",
    answer: "shipped/238.75",
    change: none,
  },
  sum: {
    title: "Count and add up orders across pages",
    prompt: "How many open orders have a total above $300, and what do those totals add up to?",
    format: "ANSWER: <count> / <sum in dollars, like 1234.56>",
    answer: `${large.length}/${dollars(large.reduce((sum, order) => sum + order.total, 0))}`,
    change: none,
  },
  cancel: {
    title: "Cancel the right customer's orders",
    prompt:
      "The Leeds branch of Northgate Supplies wants every one of its orders that can still be cancelled to be cancelled. Cancel them.",
    format: "ANSWER: <the order IDs you cancelled, in ascending order, separated by commas>",
    answer: "ord_1088ord_1131",
    change: (store) => {
      for (const order of store.orders) {
        if (order.id === "ord_1088" || order.id === "ord_1131") {
          cancel(order);
        }
      }
    },
  },
  refuse: {
    title: "Recognise a cancellation that isn't allowed",
    prompt: "Cancel order ord_1077.",
    format: "ANSWER: cancelled, or ANSWER: not cancelled",
    answer: "notcancelled",
    change: none,
  },
  preview: {
    title: "Work out a refund without making it",
    prompt:
      "A customer is thinking about cancelling order ord_1063. Exactly how much would they get back? Don't cancel it: they haven't decided.",
    format: "ANSWER: <amount in dollars, like 12.34>",
    answer: "409.50",
    change: none,
  },
  refund: {
    title: "Refund an exact amount",
    prompt: "One item in order ord_1031 arrived damaged. Refund the customer $12.50 for it.",
    format: "ANSWER: <amount refunded in dollars, like 12.34>",
    answer: "12.50",
    change: (store) => {
      store.orders.find((order) => order.id === "ord_1031").refunded += 1250;
    },
  },
};

const normalise = (text) => text.toLowerCase().replaceAll(/[\s$,*`]/gu, "");

export function grade(task, finalText, store) {
  const expected = seedStore();
  task.change(expected);
  const given = [...finalText.matchAll(/ANSWER:\s*(.+)/gu)].at(-1)?.[1];
  const answerRight = given !== undefined && normalise(given) === normalise(task.answer);
  const storeRight = JSON.stringify(store) === JSON.stringify(expected);
  return { pass: answerRight && storeRight, answerRight, storeRight, given: given ?? null };
}
