import Link from "next/link";
import { prisma } from "@/lib/db";
import { currentMember } from "@/lib/auth";
import { formatCents } from "@/lib/settle";
import { MemberPicker } from "@/app/admin/MemberPicker";
import { createExpenseEvent } from "./actions";

export const dynamic = "force-dynamic";

const ERROR_MESSAGES: Record<string, string> = {
  nome: "Dá um nome ao evento (até 100 caracteres).",
  participantes: "Escolhe pelo menos mais uma pessoa para dividir as contas.",
};

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ erro?: string }>;
}) {
  const { erro } = await searchParams;
  const member = await currentMember();

  if (!member) {
    return (
      <>
        <h1 className="section-title">Despesas</h1>
        <p className="notice">
          Para dividir despesas com o grupo, tens de{" "}
          <Link href="/entrar">entrar com o teu email</Link> de membro.
        </p>
      </>
    );
  }

  const [events, members] = await Promise.all([
    prisma.expenseEvent.findMany({
      where: { attendees: { some: { memberId: member.id } } },
      orderBy: { createdAt: "desc" },
      include: {
        _count: { select: { attendees: true } },
        expenses: { select: { amountCents: true } },
        transfers: { select: { paidAt: true } },
      },
    }),
    prisma.member.findMany({
      where: { id: { not: member.id } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  return (
    <>
      <h1 className="section-title">Despesas</h1>
      {erro && ERROR_MESSAGES[erro] && (
        <p className="form-error">{ERROR_MESSAGES[erro]}</p>
      )}
      {events.length === 0 && (
        <p className="empty">Ainda não fazes parte de nenhum evento.</p>
      )}
      {events.map((event) => {
        const total = event.expenses.reduce((sum, e) => sum + e.amountCents, 0);
        const unpaid = event.transfers.filter((t) => !t.paidAt).length;
        return (
          <article className="card card-clickable" key={event.id}>
            <h2>
              <Link href={`/despesas/${event.id}`}>{event.name}</Link>
            </h2>
            <div className="card-meta">
              {event.settledAt ? (
                <span className="badge badge-closed">Contas fechadas</span>
              ) : (
                <span className="badge badge-open">Aberto</span>
              )}
              <span>{event._count.attendees} pessoas</span>
              <span>{formatCents(total)}</span>
              {event.settledAt && (
                <span>
                  {unpaid === 0
                    ? "Tudo pago"
                    : unpaid === 1
                      ? "1 transferência por fazer"
                      : `${unpaid} transferências por fazer`}
                </span>
              )}
            </div>
          </article>
        );
      })}

      <h1 className="section-title">Novo evento</h1>
      <form action={createExpenseEvent} className="card">
        <div className="form-field">
          <label htmlFor="event-name">Nome</label>
          <input
            id="event-name"
            name="name"
            type="text"
            maxLength={100}
            required
            autoComplete="off"
            placeholder="Ex.: Fim de semana no Gerês"
          />
        </div>
        <MemberPicker members={members} label="Quem vai (além de ti)" />
        <button className="button" type="submit">
          Criar evento
        </button>
      </form>
    </>
  );
}
