import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { currentMember } from "@/lib/auth";
import { formatCents, netBalances } from "@/lib/settle";
import {
  addExpense,
  closeAccounts,
  removeExpense,
  reopenAccounts,
  setTransferPaid,
  updateExpense,
} from "../actions";

export const dynamic = "force-dynamic";

const ERROR_MESSAGES: Record<string, string> = {
  descricao: "Diz o que foi a despesa (até 200 caracteres).",
  valor: "Esse valor não parece válido. Escreve, por exemplo, 12,50.",
  divisao: "Escolhe pelo menos uma pessoa para dividir a despesa.",
  pago: "Já há transferências marcadas como pagas, por isso as contas não podem ser reabertas.",
};

export default async function ExpenseEventPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ erro?: string; editar?: string }>;
}) {
  const [{ id }, { erro, editar }] = await Promise.all([
    params,
    searchParams,
  ]);
  const member = await currentMember();
  if (!member) {
    return (
      <p className="notice">
        Para veres as despesas, tens de{" "}
        <Link href="/entrar">entrar com o teu email</Link> de membro.
      </p>
    );
  }

  // Only attendees can see an event.
  const event = await prisma.expenseEvent.findFirst({
    where: { id, attendees: { some: { memberId: member.id } } },
    include: {
      attendees: {
        include: { member: { select: { id: true, name: true } } },
        orderBy: { member: { name: "asc" } },
      },
      expenses: {
        include: { shares: { select: { memberId: true } } },
        orderBy: { createdAt: "asc" },
      },
      transfers: { orderBy: { amountCents: "desc" } },
    },
  });
  if (!event) notFound();

  const people = event.attendees.map((a) => a.member);
  const nameOf = (memberId: string) =>
    memberId === member.id
      ? "Tu"
      : (people.find((p) => p.id === memberId)?.name ?? "?");
  const total = event.expenses.reduce((sum, e) => sum + e.amountCents, 0);
  const net = netBalances(
    event.expenses.map((e) => ({
      payerId: e.payerId,
      amountCents: e.amountCents,
      shareIds: e.shares.map((s) => s.memberId),
    }))
  );
  const open = !event.settledAt;
  // The member's own expense being corrected, if any (?editar=<id>).
  const editing = open
    ? event.expenses.find((e) => e.id === editar && e.payerId === member.id)
    : undefined;
  const anyPaid = event.transfers.some((t) => t.paidAt);

  return (
    <>
      <Link href="/despesas" className="back-link">
        ← Despesas
      </Link>
      <h1 className="section-title">{event.name}</h1>
      {erro && ERROR_MESSAGES[erro] && (
        <p className="form-error">{ERROR_MESSAGES[erro]}</p>
      )}

      {!open && (
        <section className="card">
          <h2>Quem paga a quem</h2>
          {event.transfers.length === 0 ? (
            <p className="empty">Está tudo certo: ninguém deve nada.</p>
          ) : (
            <>
              <p className="form-hint">
                {event.transfers.length === 1
                  ? "Basta 1 transferência"
                  : `Bastam ${event.transfers.length} transferências`}{" "}
                para acertar tudo. Faz a tua (MB WAY, dinheiro…) e marca-a
                como paga.
              </p>
              <ul className="expense-list">
                {event.transfers.map((t) => {
                  const mine = t.fromId === member.id || t.toId === member.id;
                  return (
                    <li
                      key={t.id}
                      className={`expense-row${t.paidAt ? " transfer-paid" : ""}`}
                    >
                      <div className="expense-body">
                        <span className="expense-title">
                          {nameOf(t.fromId)} → {nameOf(t.toId)}
                        </span>
                        <span className="expense-meta">
                          {t.paidAt ? "✓ Pago" : "Por pagar"}
                        </span>
                      </div>
                      <span className="expense-amount">
                        {formatCents(t.amountCents)}
                      </span>
                      {mine && (
                        <form action={setTransferPaid}>
                          <input type="hidden" name="eventId" value={event.id} />
                          <input type="hidden" name="id" value={t.id} />
                          <input
                            type="hidden"
                            name="paid"
                            value={t.paidAt ? "0" : "1"}
                          />
                          <button
                            type="submit"
                            className={t.paidAt ? "option-remove" : "option-add"}
                          >
                            {t.paidAt ? "Desfazer" : "Marcar como pago"}
                          </button>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
      )}

      <section className="card">
        <h2>Despesas</h2>
        {event.expenses.length === 0 ? (
          <p className="empty">Ainda ninguém adicionou despesas.</p>
        ) : (
          <ul className="expense-list">
            {event.expenses.map((e) => (
              <li key={e.id} className="expense-row">
                <div className="expense-body">
                  <span className="expense-title">{e.description}</span>
                  <span className="expense-meta">
                    {e.payerId === member.id
                      ? "Pagaste tu"
                      : `Pagou ${nameOf(e.payerId)}`}
                    {" · "}
                    {e.shares.length === people.length
                      ? "dividido por todos"
                      : `dividido por ${people
                          .filter((p) =>
                            e.shares.some((s) => s.memberId === p.id)
                          )
                          .map((p) => p.name)
                          .join(", ")}`}
                  </span>
                </div>
                <span className="expense-amount">
                  {formatCents(e.amountCents)}
                </span>
                {open && e.payerId === member.id && (
                  <Link
                    href={`/despesas/${event.id}?editar=${e.id}#despesa-form`}
                    className="option-add"
                  >
                    Editar
                  </Link>
                )}
                {open && e.payerId === member.id && (
                  <form action={removeExpense}>
                    <input type="hidden" name="eventId" value={event.id} />
                    <input type="hidden" name="id" value={e.id} />
                    <button type="submit" className="option-remove">
                      Remover
                    </button>
                  </form>
                )}
              </li>
            ))}
            <li className="expense-row expense-total">
              <span className="expense-body">Total</span>
              <span className="expense-amount">{formatCents(total)}</span>
            </li>
          </ul>
        )}

        {open && (
          <form
            // Remounts when switching between adding and editing, so the
            // fields pick up the right starting values.
            key={editing?.id ?? "new"}
            id="despesa-form"
            action={editing ? updateExpense : addExpense}
            className="expense-form"
          >
            <input type="hidden" name="eventId" value={event.id} />
            {editing && <input type="hidden" name="id" value={editing.id} />}
            {editing && <h3>Editar despesa</h3>}
            <div className="form-field">
              <label htmlFor="expense-description">O que pagaste?</label>
              <input
                id="expense-description"
                name="description"
                type="text"
                maxLength={200}
                required
                autoComplete="off"
                placeholder="Ex.: Supermercado"
                defaultValue={editing?.description}
              />
            </div>
            <div className="form-field">
              <label htmlFor="expense-amount">Valor (€)</label>
              <input
                id="expense-amount"
                name="amount"
                type="text"
                inputMode="decimal"
                required
                autoComplete="off"
                placeholder="0,00"
                defaultValue={
                  editing &&
                  (editing.amountCents / 100).toFixed(2).replace(".", ",")
                }
              />
            </div>
            <fieldset className="form-field">
              <legend>Dividir por</legend>
              <p className="form-hint">
                Por omissão divide-se por todos. Tira o visto a quem não
                entra nesta despesa.
              </p>
              <div className="share-options">
                {people.map((p) => (
                  <label key={p.id} className="member-picker-option">
                    <input
                      type="checkbox"
                      name="shareId"
                      value={p.id}
                      defaultChecked={
                        !editing ||
                        editing.shares.some((s) => s.memberId === p.id)
                      }
                    />
                    {p.id === member.id ? `${p.name} (tu)` : p.name}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="expense-form-actions">
              <button className="button" type="submit">
                {editing ? "Guardar alterações" : "Adicionar despesa"}
              </button>
              {editing && (
                <Link href={`/despesas/${event.id}`} className="option-remove">
                  Cancelar
                </Link>
              )}
            </div>
          </form>
        )}
      </section>

      <section className="card">
        <h2>{open ? "Saldos até agora" : "Saldos"}</h2>
        <p className="form-hint">
          O que cada pessoa pagou a mais (+) ou a menos (−) do que a sua parte.
        </p>
        <ul className="expense-list">
          {people.map((p) => {
            const cents = net.get(p.id) ?? 0;
            return (
              <li key={p.id} className="expense-row">
                <span className="expense-body">
                  {p.id === member.id ? `${p.name} (tu)` : p.name}
                </span>
                <span
                  className={`expense-amount${
                    cents > 0 ? " balance-plus" : cents < 0 ? " balance-minus" : ""
                  }`}
                >
                  {cents > 0 ? "+" : ""}
                  {formatCents(cents)}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      {open ? (
        <form action={closeAccounts} className="card">
          <input type="hidden" name="eventId" value={event.id} />
          <h2>Fechar contas</h2>
          <p className="form-hint">
            Quando todos tiverem posto as suas despesas, fecha as contas para
            calcular quem paga a quem, com o mínimo de transferências
            {[...net.values()].filter((cents) => cents !== 0).length > 20 &&
              " (com mais de 20 pessoas com saldo por acertar, o resultado é aproximado)"}
            .
          </p>
          <button className="button" type="submit">
            Fechar contas
          </button>
        </form>
      ) : (
        !anyPaid && (
          <form action={reopenAccounts}>
            <input type="hidden" name="eventId" value={event.id} />
            <button className="button button-secondary" type="submit">
              Reabrir contas
            </button>
          </form>
        )
      )}
    </>
  );
}
