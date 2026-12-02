// Pure money maths for shared expenses ("Despesas"). All amounts are whole
// cents, so nothing is ever lost to rounding.

export type ExpenseInput = {
  payerId: string;
  amountCents: number;
  // Who the expense is divided among (may or may not include the payer).
  shareIds: string[];
};

export type Transfer = { fromId: string; toId: string; cents: number };

// Divides an amount equally. Leftover cents go one each to the first people
// in id order, so the parts always add up to the amount.
export function splitCents(
  amountCents: number,
  ids: string[]
): Map<string, number> {
  const sorted = [...ids].sort();
  const base = Math.floor(amountCents / sorted.length);
  const extra = amountCents - base * sorted.length;
  return new Map(sorted.map((id, i) => [id, base + (i < extra ? 1 : 0)]));
}

// Net position of each person: positive means they are owed money, negative
// means they owe. The values always add up to zero.
export function netBalances(expenses: ExpenseInput[]): Map<string, number> {
  const net = new Map<string, number>();
  const add = (id: string, cents: number) =>
    net.set(id, (net.get(id) ?? 0) + cents);
  for (const e of expenses) {
    add(e.payerId, e.amountCents);
    for (const [id, part] of splitCents(e.amountCents, e.shareIds)) {
      add(id, -part);
    }
  }
  return net;
}

// Above this many people with a non-zero balance, the exact search (2^n
// states) gets too slow and we settle for the greedy answer.
const MAX_EXACT = 20;

// Settles a group whose balances add up to zero by repeatedly having the
// biggest debtor pay the biggest creditor. Each transfer clears at least one
// person, so a group of k people needs at most k-1 transfers.
function settleGroup(people: [string, number][]): Transfer[] {
  const left = people.map(([id, cents]) => ({ id, cents }));
  const transfers: Transfer[] = [];
  for (;;) {
    const debtor = left.reduce((a, b) => (b.cents < a.cents ? b : a));
    const creditor = left.reduce((a, b) => (b.cents > a.cents ? b : a));
    if (debtor.cents === 0) return transfers;
    const cents = Math.min(-debtor.cents, creditor.cents);
    transfers.push({ fromId: debtor.id, toId: creditor.id, cents });
    debtor.cents += cents;
    creditor.cents -= cents;
  }
}

// Who pays whom so that everyone ends at zero, in the fewest transfers
// possible. The minimum is (people) - (number of independent sub-groups that
// balance to zero among themselves), so we look for the split into the most
// such sub-groups, trying every subset.
export function settle(net: Map<string, number>): Transfer[] {
  const people = [...net].filter(([, cents]) => cents !== 0).sort();
  const n = people.length;
  if (n === 0) return [];
  if (n > MAX_EXACT) return settleGroup(people);

  const size = 1 << n;
  const sum = new Float64Array(size);
  // best[mask]: the most zero-sum groups the people in `mask` can form.
  const best = new Int8Array(size);
  for (let mask = 1; mask < size; mask++) {
    const low = 31 - Math.clz32(mask & -mask);
    sum[mask] = sum[mask & (mask - 1)] + people[low][1];
    let most = 0;
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) most = Math.max(most, best[mask ^ (1 << i)]);
    }
    best[mask] = most + (sum[mask] === 0 ? 1 : 0);
  }

  // Walk back through the search, peeling people off one at a time; every
  // time what remains balances to zero, the people just removed are a group.
  const transfers: Transfer[] = [];
  let group: [string, number][] = [];
  let mask = size - 1;
  while (mask) {
    if (sum[mask] === 0 && group.length > 0) {
      transfers.push(...settleGroup(group));
      group = [];
    }
    const want = best[mask] - (sum[mask] === 0 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i) && best[mask ^ (1 << i)] === want) {
        group.push(people[i]);
        mask ^= 1 << i;
        break;
      }
    }
  }
  transfers.push(...settleGroup(group));
  return transfers;
}

// "12,50", "12.5" or "12" → cents. Null when it isn't a positive amount.
export function parseCents(raw: string): number | null {
  const match = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(raw.trim());
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return cents > 0 ? cents : null;
}

export function formatCents(cents: number): string {
  return new Intl.NumberFormat("pt-PT", {
    style: "currency",
    currency: "EUR",
  }).format(cents / 100);
}
