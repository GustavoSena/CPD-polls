// Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  netBalances,
  parseCents,
  settle,
  splitCents,
} from "./settle.ts";

// Applies the transfers and checks everyone ends at exactly zero.
function assertSettles(net, transfers) {
  const left = new Map(net);
  for (const t of transfers) {
    assert.ok(t.cents > 0);
    left.set(t.fromId, left.get(t.fromId) + t.cents);
    left.set(t.toId, left.get(t.toId) - t.cents);
  }
  for (const [id, cents] of left) assert.equal(cents, 0, `${id} not settled`);
}

// Slow reference: fewest transfers = people - most zero-sum groups, found by
// trying every way of carving out a zero-sum group containing the first person.
function minTransfers(values) {
  const vals = values.filter((v) => v !== 0);
  const mostGroups = (rest) => {
    if (rest.length === 0) return 0;
    let most = 0;
    const [first, ...others] = rest;
    for (let pick = 0; pick < 1 << others.length; pick++) {
      let total = first;
      const remaining = [];
      others.forEach((v, i) => {
        if (pick & (1 << i)) total += v;
        else remaining.push(v);
      });
      if (total === 0) most = Math.max(most, 1 + mostGroups(remaining));
    }
    return most;
  };
  return vals.length - mostGroups(vals);
}

test("splitCents hands out leftover cents and adds up", () => {
  const parts = splitCents(1000, ["c", "a", "b"]);
  assert.deepEqual([...parts], [["a", 334], ["b", 333], ["c", 333]]);
});

test("netBalances: default split with everyone, and with someone excluded", () => {
  const net = netBalances([
    { payerId: "ana", amountCents: 9000, shareIds: ["ana", "rui", "eva"] },
    // Eva doesn't drink: the wine is split between Ana and Rui only.
    { payerId: "rui", amountCents: 2000, shareIds: ["ana", "rui"] },
  ]);
  assert.deepEqual(Object.fromEntries(net), { ana: 5000, rui: -2000, eva: -3000 });
});

test("settle: a chain of debts collapses into one transfer", () => {
  // A owes B 10, B owes C 10 → A just pays C.
  const net = new Map([["a", -1000], ["b", 0], ["c", 1000]]);
  assert.deepEqual(settle(net), [{ fromId: "a", toId: "c", cents: 1000 }]);
});

test("settle: finds independent sub-groups that greedy would miss", () => {
  // "Biggest debtor pays biggest creditor" needs 5 transfers here. The
  // optimum is 4: {a, e, f} and {b, c, d} each balance among themselves.
  const net = new Map([
    ["a", -800], ["b", -300], ["c", -300], ["d", 600], ["e", 400], ["f", 400],
  ]);
  const transfers = settle(net);
  assertSettles(net, transfers);
  assert.equal(transfers.length, 4);
});

test("settle: always optimal and correct on random groups", () => {
  let seed = 42;
  const rand = (n) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  for (let round = 0; round < 300; round++) {
    const n = 2 + rand(8);
    const values = Array.from({ length: n - 1 }, () => rand(21) - 10);
    values.push(0 - values.reduce((a, b) => a + b, 0));
    const net = new Map(values.map((v, i) => [`m${i}`, v]));
    const transfers = settle(net);
    assertSettles(net, transfers);
    assert.equal(transfers.length, minTransfers(values), `values: ${values}`);
  }
});

test("settle: nothing to do when everyone is even", () => {
  assert.deepEqual(settle(new Map([["a", 0], ["b", 0]])), []);
});

test("parseCents", () => {
  assert.equal(parseCents("12,50"), 1250);
  assert.equal(parseCents("12.5"), 1250);
  assert.equal(parseCents(" 7 "), 700);
  assert.equal(parseCents("0"), null);
  assert.equal(parseCents("-3"), null);
  assert.equal(parseCents("1,234"), null);
  assert.equal(parseCents("abc"), null);
});
