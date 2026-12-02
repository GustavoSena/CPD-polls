"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { currentMember } from "@/lib/auth";
import { netBalances, parseCents, settle } from "@/lib/settle";

const LIST = "/despesas";
const MAX_NAME_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 200;

function eventPath(id: string, erro?: string): string {
  return `${LIST}/${id}${erro ? `?erro=${erro}` : ""}`;
}

// The signed-in member and the event from the form, when the member is one
// of its attendees. Anything else is sent back to the list.
async function attendeeContext(formData: FormData) {
  const member = await currentMember();
  if (!member) redirect(LIST);
  const eventId = String(formData.get("eventId") ?? "");
  const event = await prisma.expenseEvent.findFirst({
    where: { id: eventId, attendees: { some: { memberId: member.id } } },
    include: { attendees: { select: { memberId: true } } },
  });
  if (!event) redirect(LIST);
  return { member, event };
}

function done(eventId: string): never {
  revalidatePath(eventPath(eventId));
  redirect(eventPath(eventId));
}

// Any member can start an event. Whoever creates it always takes part.
export async function createExpenseEvent(formData: FormData): Promise<void> {
  const member = await currentMember();
  if (!member) redirect(LIST);

  const name = String(formData.get("name") ?? "").trim();
  if (!name || name.length > MAX_NAME_LENGTH) redirect(`${LIST}?erro=nome`);

  const requested = [...new Set(formData.getAll("memberId").map(String))];
  const others = await prisma.member.findMany({
    where: { id: { in: requested, not: member.id } },
    select: { id: true },
  });
  if (others.length === 0) redirect(`${LIST}?erro=participantes`);

  const event = await prisma.expenseEvent.create({
    data: {
      name,
      attendees: {
        create: [member.id, ...others.map((m) => m.id)].map((memberId) => ({
          memberId,
        })),
      },
    },
  });
  revalidatePath(LIST);
  redirect(eventPath(event.id));
}

// Adds something the current member paid for, divided among the ticked
// attendees (everyone, unless some were left out).
export async function addExpense(formData: FormData): Promise<void> {
  const { member, event } = await attendeeContext(formData);
  if (event.settledAt) redirect(eventPath(event.id));

  const description = String(formData.get("description") ?? "").trim();
  if (!description || description.length > MAX_DESCRIPTION_LENGTH) {
    redirect(eventPath(event.id, "descricao"));
  }
  const amountCents = parseCents(String(formData.get("amount") ?? ""));
  if (!amountCents) redirect(eventPath(event.id, "valor"));

  const attendeeIds = new Set(event.attendees.map((a) => a.memberId));
  const shareIds = [...new Set(formData.getAll("shareId").map(String))].filter(
    (id) => attendeeIds.has(id)
  );
  if (shareIds.length === 0) redirect(eventPath(event.id, "divisao"));

  await prisma.expense.create({
    data: {
      description,
      amountCents,
      eventId: event.id,
      payerId: member.id,
      shares: { create: shareIds.map((memberId) => ({ memberId })) },
    },
  });
  done(event.id);
}

// Members can only remove expenses they added, while the accounts are open.
export async function removeExpense(formData: FormData): Promise<void> {
  const { member, event } = await attendeeContext(formData);
  if (!event.settledAt) {
    await prisma.expense.deleteMany({
      where: {
        id: String(formData.get("id") ?? ""),
        eventId: event.id,
        payerId: member.id,
      },
    });
  }
  done(event.id);
}

// Closes the accounts: no more expenses, and the transfers that settle
// everything are worked out and stored so they can be ticked off.
export async function closeAccounts(formData: FormData): Promise<void> {
  const { event } = await attendeeContext(formData);

  await prisma.$transaction(async (tx) => {
    // Only one of two simultaneous clicks gets to create the transfers.
    const closed = await tx.expenseEvent.updateMany({
      where: { id: event.id, settledAt: null },
      data: { settledAt: new Date() },
    });
    if (closed.count === 0) return;

    const expenses = await tx.expense.findMany({
      where: { eventId: event.id },
      include: { shares: { select: { memberId: true } } },
    });
    const transfers = settle(
      netBalances(
        expenses.map((e) => ({
          payerId: e.payerId,
          amountCents: e.amountCents,
          shareIds: e.shares.map((s) => s.memberId),
        }))
      )
    );
    await tx.expenseTransfer.createMany({
      data: transfers.map((t) => ({
        eventId: event.id,
        fromId: t.fromId,
        toId: t.toId,
        amountCents: t.cents,
      })),
    });
  });
  done(event.id);
}

// Reopens the accounts to fix or add expenses. Not possible once someone
// has paid, because the transfers would be recalculated from scratch.
export async function reopenAccounts(formData: FormData): Promise<void> {
  const { event } = await attendeeContext(formData);

  const paid = await prisma.expenseTransfer.count({
    where: { eventId: event.id, paidAt: { not: null } },
  });
  if (paid > 0) redirect(eventPath(event.id, "pago"));

  await prisma.$transaction([
    prisma.expenseTransfer.deleteMany({ where: { eventId: event.id } }),
    prisma.expenseEvent.update({
      where: { id: event.id },
      data: { settledAt: null },
    }),
  ]);
  done(event.id);
}

// Ticks a transfer as paid (or undoes it). Only the two people involved can.
export async function setTransferPaid(formData: FormData): Promise<void> {
  const { member, event } = await attendeeContext(formData);
  await prisma.expenseTransfer.updateMany({
    where: {
      id: String(formData.get("id") ?? ""),
      eventId: event.id,
      OR: [{ fromId: member.id }, { toId: member.id }],
    },
    data: { paidAt: formData.get("paid") === "1" ? new Date() : null },
  });
  done(event.id);
}
