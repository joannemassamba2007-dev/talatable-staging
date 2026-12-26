import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  Printer,
  RotateCcw,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  computeParticipantBreakdown,
  formatXAF,
  getMobileMoneyStatusLabel,
} from '../../shared/domain';
import type {
  CashClosing,
  Invoice,
  MobileMoneyOperator,
  PaymentMethod,
} from '../../shared/types';
import { makeIdempotencyKey, type EnrichedBill } from '../../utils/api';

interface CashierConsoleProps {
  restaurantName: string;
  bills: EnrichedBill[];
  cashClosings: CashClosing[];
  onRecordPayment: (
    billId: string,
    payload: {
      amountXaf: number;
      method: PaymentMethod;
      operator?: MobileMoneyOperator;
      reference?: string;
      note?: string;
      idempotencyKey?: string;
    }
  ) => Promise<void>;
  onVerifyPayment: (paymentId: string, status: 'verified' | 'rejected') => Promise<void>;
  onRecordRefund: (
    billId: string,
    payload: { originalPaymentId: string; amountXaf: number; reason: string }
  ) => Promise<void>;
  onIssueInvoice: (billId: string) => Promise<Invoice | void>;
  onIssueCreditNote?: (billId: string, reason: string) => Promise<Invoice | void>;
  onCloseSession: (sessionId: string, reason: string, exceptional?: boolean) => Promise<void>;
  onCloseCashRegister: (countedCashXaf: number, note: string) => Promise<void>;
}

export function CashierConsole({
  restaurantName,
  bills,
  cashClosings,
  onRecordPayment,
  onVerifyPayment,
  onRecordRefund,
  onIssueInvoice,
  onIssueCreditNote,
  onCloseSession,
  onCloseCashRegister,
}: CashierConsoleProps) {
  const [billFilter, setBillFilter] = useState<'all' | 'open' | 'mm_pending' | 'paid'>('all');
  const [selectedBillId, setSelectedBillId] = useState<string | null>(
    bills.find((b) => b.balanceXaf > 0)?.id ?? bills[0]?.id ?? null
  );
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [momoOp, setMomoOp] = useState<MobileMoneyOperator>('MTN MoMo');
  const [momoRef, setMomoRef] = useState('');
  const [payNote, setPayNote] = useState('');

  const [refundTarget, setRefundTarget] = useState<{ paymentId: string; max: number } | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');

  const [creditNoteModal, setCreditNoteModal] = useState(false);
  const [creditNoteReason, setCreditNoteReason] = useState('');

  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [showClosingModal, setShowClosingModal] = useState(false);
  const [countedCash, setCountedCash] = useState('');
  const [closingNote, setClosingNote] = useState('');

  const filteredBills = useMemo(() => {
    return bills.filter((b) => {
      if (billFilter === 'open') return b.balanceXaf > 0;
      if (billFilter === 'paid') return b.balanceXaf === 0;
      if (billFilter === 'mm_pending') {
        return b.payments.some((p) => p.method === 'mobile_money' && p.verificationStatus === 'pending');
      }
      return true;
    });
  }, [bills, billFilter]);

  const selectedBill = useMemo(
    () =>
      filteredBills.find((b) => b.id === selectedBillId) ??
      bills.find((b) => b.id === selectedBillId) ??
      filteredBills.find((b) => b.balanceXaf > 0) ??
      filteredBills[0] ??
      bills[0] ??
      null,
    [bills, filteredBills, selectedBillId]
  );

  const registerStats = useMemo(() => {
    const allPayments = bills.flatMap((b) => b.payments).filter((p) => p.verificationStatus !== 'rejected');
    const allRefunds = bills.flatMap((b) => b.refunds);
    const cash = allPayments.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amountXaf, 0);
    const momo = allPayments.filter((p) => p.method === 'mobile_money').reduce((s, p) => s + p.amountXaf, 0);
    const refunds = allRefunds.reduce((s, r) => s + r.amountXaf, 0);
    const openBalance = bills.reduce((s, b) => s + b.balanceXaf, 0);
    const pendingMmCount = bills.reduce(
      (sum, b) => sum + b.payments.filter((p) => p.method === 'mobile_money' && p.verificationStatus === 'pending').length,
      0
    );
    return { cash, momo, refunds, openBalance, pendingMmCount };
  }, [bills]);

  const expectedCash = registerStats.cash - registerStats.refunds;
  const closingVariance = Math.round(Number(countedCash || 0)) - expectedCash;

  const participantBreakdown = useMemo(
    () => (selectedBill ? computeParticipantBreakdown(selectedBill.orders) : []),
    [selectedBill]
  );

  const selectedBillMethodTotals = useMemo(() => {
    if (!selectedBill) return { cash: 0, momo: 0 };
    const valid = selectedBill.payments.filter((p) => p.verificationStatus !== 'rejected');
    return {
      cash: valid.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amountXaf, 0),
      momo: valid.filter((p) => p.method === 'mobile_money').reduce((s, p) => s + p.amountXaf, 0),
    };
  }, [selectedBill]);

  const pendingPayRef = useRef<{ sig: string; key: string } | null>(null);

  const submitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBill) return;
    const amt = Math.round(Number(payAmount));
    const sig = `${selectedBill.id}|${amt}|${payMethod}|${payMethod === 'mobile_money' ? momoOp : ''}|${payMethod === 'mobile_money' ? momoRef.trim() : ''}`;
    if (!pendingPayRef.current || pendingPayRef.current.sig !== sig) {
      pendingPayRef.current = { sig, key: makeIdempotencyKey() };
    }
    const idempotencyKey = pendingPayRef.current.key;
    await onRecordPayment(selectedBill.id, {
      amountXaf: amt,
      method: payMethod,
      operator: payMethod === 'mobile_money' ? momoOp : undefined,
      reference: payMethod === 'mobile_money' ? momoRef : undefined,
      note: payNote.trim() || undefined,
      idempotencyKey,
    });
    pendingPayRef.current = null;
    setPayAmount('');
    setMomoRef('');
    setPayNote('');
  };

  const handleInvoiceClick = async () => {
    if (!selectedBill) return;
    if (selectedBill.invoice) {
      setPreviewInvoice(selectedBill.invoice);
      return;
    }
    const issued = await onIssueInvoice(selectedBill.id);
    if (issued) setPreviewInvoice(issued);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#111111]">
            Caisse &amp; Additions · {restaurantName}
          </h1>
          <p className="mt-1 text-sm text-[#6B6B6B]">
            Paiements multiples en XAF entiers, vérification manuelle Mobile Money et factures séquentielles immuables.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setCountedCash(String(registerStats.cash - registerStats.refunds));
            setShowClosingModal(true);
          }}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#111111] px-5 text-xs font-semibold text-white hover:bg-[#27272A]"
        >
          <Wallet className="h-4 w-4" aria-hidden="true" />
          <span>Clôturer la caisse</span>
        </button>
      </div>

      {/* Summary Metrics */}
      <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-xs text-[#6B6B6B]">Espèces encaissées</p>
          <p className="font-mono mt-1 text-xl font-extrabold tabular-nums text-[#111111]">
            {formatXAF(registerStats.cash)}
          </p>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-xs text-[#6B6B6B]">Mobile Money saisi</p>
          <p className="font-mono mt-1 text-xl font-extrabold tabular-nums text-[#111111]">
            {formatXAF(registerStats.momo)}
          </p>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-xs text-[#6B6B6B]">Remboursements</p>
          <p className="font-mono mt-1 text-xl font-extrabold tabular-nums text-[#B91C1C]">
            {formatXAF(registerStats.refunds)}
          </p>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-xs text-[#6B6B6B]">Soldes ouverts</p>
          <p className="font-mono mt-1 text-xl font-extrabold tabular-nums text-[#F25F18]">
            {formatXAF(registerStats.openBalance)}
          </p>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[340px_1fr]">
        {/* Bills List */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-[#111111]">
              Additions ({filteredBills.length}/{bills.length})
            </h2>
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-white p-1 shadow-sm sm:grid-cols-4 lg:grid-cols-2">
            {[
              { id: 'all' as const, label: 'Toutes' },
              { id: 'open' as const, label: 'À régler' },
              { id: 'mm_pending' as const, label: `MM à vérifier (${registerStats.pendingMmCount})` },
              { id: 'paid' as const, label: 'Soldées' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setBillFilter(f.id)}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition whitespace-nowrap ${
                  billFilter === f.id
                    ? 'bg-[#111111] text-white'
                    : 'text-[#52525B] hover:bg-[#F5F5F5]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          {filteredBills.length === 0 ? (
            <p className="rounded-2xl bg-white p-4 text-xs text-[#6B6B6B]">
              Aucune addition dans ce filtre.
            </p>
          ) : (
            filteredBills.map((bill) => {
              const active = selectedBill?.id === bill.id;
              const hasPendingMm = bill.payments.some(
                (p) => p.method === 'mobile_money' && p.verificationStatus === 'pending'
              );
              return (
                <button
                  key={bill.id}
                  type="button"
                  onClick={() => setSelectedBillId(bill.id)}
                  className={`w-full rounded-2xl p-4 text-left transition-all ${
                    active
                      ? 'bg-[#111111] text-white shadow-lg'
                      : 'bg-white text-[#111111] shadow-sm hover:bg-[#FAFAFA]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-base font-extrabold">
                      Table {bill.tableLabel}
                    </span>
                    <span
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                        bill.balanceXaf === 0
                          ? active
                            ? 'bg-[#15803D] text-white'
                            : 'bg-[#ECFDF5] text-[#15803D]'
                          : active
                          ? 'bg-[#F25F18] text-white'
                          : 'bg-[#FFF1EB] text-[#C2410C]'
                      }`}
                    >
                      {bill.balanceXaf === 0 ? 'Soldée' : 'En cours'}
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between text-xs">
                    <span className={active ? 'text-white/70' : 'text-[#6B6B6B]'}>
                      Total {formatXAF(bill.totalXaf)}
                    </span>
                    <span className={`font-mono font-bold tabular-nums ${active ? 'text-[#FDBA8C]' : 'text-[#F25F18]'}`}>
                      Reste {formatXAF(bill.balanceXaf)}
                    </span>
                  </div>
                  {hasPendingMm && (
                    <p className={`mt-1.5 text-[11px] font-semibold ${active ? 'text-[#FDE68A]' : 'text-[#B45309]'}`}>
                      Mobile Money déclaré (à vérifier)
                    </p>
                  )}
                </button>
              );
            })
          )}
        </section>

        {/* Active Bill Workspace */}
        {selectedBill && (
          <section className="space-y-6 rounded-[26px] bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#F0F0F0] pb-4">
              <div>
                <h2 className="font-display text-xl font-extrabold text-[#111111]">
                  Addition · Table {selectedBill.tableLabel}
                </h2>
                <p className="mt-0.5 text-xs text-[#6B6B6B]">
                  {selectedBill.orders.length} commande(s) liée(s) · Session{' '}
                  {selectedBill.sessionStatus === 'open'
                    ? 'ouverte'
                    : selectedBill.sessionStatus === 'settling'
                    ? 'en règlement'
                    : selectedBill.sessionStatus === 'closed'
                    ? 'clôturée'
                    : selectedBill.sessionStatus === 'cancelled'
                    ? 'annulée'
                    : selectedBill.sessionStatus}
                  {selectedBill.invoice ? ` · Facture ${selectedBill.invoice.invoiceNumber}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleInvoiceClick}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#F5F5F5] px-4 text-xs font-semibold text-[#111111] hover:bg-[#EBEBEB]"
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{selectedBill.invoice ? 'Voir la facture' : 'Émettre la facture'}</span>
                </button>
                {selectedBill.invoice && onIssueCreditNote && (
                  <button
                    type="button"
                    onClick={() => {
                      setCreditNoteReason('');
                      setCreditNoteModal(true);
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#B91C1C]/30 bg-white px-4 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Émettre un avoir</span>
                  </button>
                )}
                {selectedBill.sessionStatus === 'open' && selectedBill.balanceXaf === 0 && (
                  <button
                    type="button"
                    onClick={() => onCloseSession(selectedBill.tableSessionId, 'Addition soldée intégralement')}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#15803D] px-4 text-xs font-semibold text-white"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Clôturer la table</span>
                  </button>
                )}
              </div>
            </div>

            {/* Balance Breakdown */}
            <div className="rounded-2xl bg-[#FAFAFA] p-4">
              {selectedBill.taxXaf > 0 && (
                <div className="mb-3 flex flex-wrap gap-6 border-b border-[#EBEBEB] pb-2.5 text-xs text-[#52525B]">
                  <span>
                    Sous-total HT : <strong className="font-mono tabular-nums text-[#111111]">{formatXAF(selectedBill.subtotalXaf)}</strong>
                  </span>
                  <span>
                    Taxes : <strong className="font-mono tabular-nums text-[#111111]">{formatXAF(selectedBill.taxXaf)}</strong>
                  </span>
                </div>
              )}
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <p className="text-xs text-[#6B6B6B]">Total addition</p>
                  <p className="font-mono mt-1 text-lg font-extrabold tabular-nums">
                    {formatXAF(selectedBill.totalXaf)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#6B6B6B]">Net encaissé</p>
                  <p className="font-mono mt-1 text-lg font-extrabold tabular-nums text-[#15803D]">
                    {formatXAF(Math.max(0, selectedBill.paidXaf - selectedBill.refundedXaf))}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#6B6B6B]">Solde restant</p>
                  <p className="font-mono mt-1 text-lg font-extrabold tabular-nums text-[#F25F18]">
                    {formatXAF(selectedBill.balanceXaf)}
                  </p>
                </div>
              </div>
              {(selectedBillMethodTotals.cash > 0 || selectedBillMethodTotals.momo > 0) && (
                <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-[#EBEBEB] pt-2.5 text-xs text-[#52525B]">
                  <span className="font-semibold text-[#111111]">
                    Paiements mixtes :
                  </span>
                  <span>
                    Espèces{' '}
                    <strong className="font-mono tabular-nums text-[#111111]">
                      {formatXAF(selectedBillMethodTotals.cash)}
                    </strong>
                  </span>
                  <span>
                    Mobile Money{' '}
                    <strong className="font-mono tabular-nums text-[#111111]">
                      {formatXAF(selectedBillMethodTotals.momo)}
                    </strong>
                  </span>
                </div>
              )}
            </div>

            {/* Indicative Participant Breakdown (Table Connect — read-only, single central bill preserved) */}
            {participantBreakdown.length > 0 && (
              <div className="rounded-2xl border border-[#EBEBEB] bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-[#F25F18]" aria-hidden="true" />
                    <h3 className="text-xs font-bold text-[#111111]">
                      Répartition indicative par participant (Table Connect)
                    </h3>
                  </div>
                  <span className="text-[11px] font-medium text-[#6B6B6B]">
                    Indicatif uniquement — addition centrale unique de table
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {participantBreakdown.map((row) => (
                    <div
                      key={row.participantName}
                      className="flex items-center justify-between gap-2 rounded-xl bg-[#FAFAFA] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[#111111]">
                          {row.participantName}
                        </p>
                        <p className="text-[11px] text-[#6B6B6B]">
                          {row.itemsCount} article{row.itemsCount > 1 ? 's' : ''}
                        </p>
                      </div>
                      <span className="font-mono shrink-0 font-bold tabular-nums text-[#111111]">
                        {formatXAF(row.amountXaf)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Multi-Payment Entry Form */}
            {selectedBill.balanceXaf > 0 && (
              <form
                onSubmit={submitPayment}
                className="rounded-2xl border border-[#EBEBEB] p-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-[#111111]">
                    Enregistrer un paiement (partiel ou total)
                  </h3>
                  <button
                    type="button"
                    onClick={() => setPayAmount(String(selectedBill.balanceXaf))}
                    className="text-xs font-semibold text-[#F25F18] hover:underline"
                  >
                    Remplir le solde ({formatXAF(selectedBill.balanceXaf)})
                  </button>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="pay-amount" className="block text-xs font-medium text-[#6B6B6B]">
                      Montant (XAF entier)
                    </label>
                    <input
                      id="pay-amount"
                      type="number"
                      min={1}
                      max={selectedBill.balanceXaf}
                      step={1}
                      required
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      placeholder="Ex. 8000"
                      className="font-mono mt-1 w-full rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] px-3 py-2.5 text-sm focus:border-[#111111] focus:outline-none"
                    />
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-[#6B6B6B]">
                      Moyen de paiement
                    </span>
                    <div className="mt-1 flex gap-1.5 rounded-xl bg-[#F4F4F5] p-1">
                      <button
                        type="button"
                        onClick={() => setPayMethod('cash')}
                        className={`flex-1 rounded-lg py-2 text-xs font-semibold ${
                          payMethod === 'cash' ? 'bg-[#111111] text-white' : 'text-[#52525B]'
                        }`}
                      >
                        Espèces
                      </button>
                      <button
                        type="button"
                        onClick={() => setPayMethod('mobile_money')}
                        className={`flex-1 rounded-lg py-2 text-xs font-semibold ${
                          payMethod === 'mobile_money' ? 'bg-[#F25F18] text-white' : 'text-[#52525B]'
                        }`}
                      >
                        Mobile Money
                      </button>
                    </div>
                  </div>
                </div>

                {payMethod === 'mobile_money' && (
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="momo-op" className="block text-xs font-medium text-[#6B6B6B]">
                        Opérateur
                      </label>
                      <select
                        id="momo-op"
                        value={momoOp}
                        onChange={(e) => setMomoOp(e.target.value as MobileMoneyOperator)}
                        className="mt-1 w-full rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] px-3 py-2.5 text-sm focus:border-[#111111] focus:outline-none"
                      >
                        <option value="MTN MoMo">MTN MoMo</option>
                        <option value="Airtel Money">Airtel Money</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="momo-ref" className="block text-xs font-medium text-[#6B6B6B]">
                        Référence transaction unique
                      </label>
                      <input
                        id="momo-ref"
                        type="text"
                        required
                        value={momoRef}
                        onChange={(e) => setMomoRef(e.target.value)}
                        placeholder="Ex. MOMO-2026-4412"
                        className="font-mono mt-1 w-full rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] px-3 py-2.5 text-sm uppercase focus:border-[#111111] focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-end gap-3">
                  <div className="min-w-[200px] flex-1">
                    <label htmlFor="pay-note" className="block text-xs font-medium text-[#6B6B6B]">
                      Note (facultative)
                    </label>
                    <input
                      id="pay-note"
                      type="text"
                      value={payNote}
                      onChange={(e) => setPayNote(e.target.value)}
                      placeholder="Ex. 1er versement…"
                      className="mt-1 w-full rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] px-3 py-2.5 text-sm focus:border-[#111111] focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    className="min-h-[42px] rounded-full bg-[#F25F18] px-6 text-sm font-semibold text-white shadow-md shadow-[#F25F18]/20 hover:bg-[#DA500E]"
                  >
                    Valider le paiement
                  </button>
                </div>
                {payMethod === 'mobile_money' && (
                  <p className="mt-2 text-[11px] text-[#B45309]">
                    Saisie manuelle : une transaction Mobile Money reste « Déclaré (à vérifier) » tant qu’elle n’est pas confirmée auprès de l’opérateur.
                  </p>
                )}
              </form>
            )}

            {/* Payment Ledger + Refunds */}
            <div>
              <h3 className="text-sm font-bold text-[#111111]">
                Historique des paiements &amp; remboursements
              </h3>
              {selectedBill.payments.length === 0 ? (
                <p className="mt-2 text-xs text-[#6B6B6B]">Aucun paiement enregistré.</p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[540px] text-left text-xs">
                    <thead className="border-b border-[#EBEBEB] text-[#6B6B6B]">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Moyen / Référence</th>
                        <th className="py-2 pr-3 font-medium">Statut</th>
                        <th className="py-2 pr-3 font-medium text-right">Montant</th>
                        <th className="py-2 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F4F4F5]">
                      {selectedBill.payments.map((p) => {
                        const alreadyRef = selectedBill.refunds
                          .filter((r) => r.originalPaymentId === p.id)
                          .reduce((s, r) => s + r.amountXaf, 0);
                        const refundable = p.amountXaf - alreadyRef;
                        return (
                          <tr key={p.id}>
                            <td className="py-2.5 pr-3">
                              <p className="font-semibold text-[#111111]">
                                {p.method === 'cash' ? 'Espèces' : `${p.operator} · ${p.reference}`}
                              </p>
                              <p className="text-[11px] text-[#8E8E93]">
                                Par {p.recordedBy}
                              </p>
                            </td>
                            <td className="py-2.5 pr-3">
                              <span
                                className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                  p.verificationStatus === 'verified'
                                    ? 'bg-[#ECFDF5] text-[#15803D]'
                                    : p.verificationStatus === 'rejected'
                                    ? 'bg-[#FEF2F2] text-[#B91C1C]'
                                    : 'bg-[#FFFBEB] text-[#B45309]'
                                }`}
                              >
                                {p.method === 'mobile_money'
                                  ? getMobileMoneyStatusLabel(p.verificationStatus)
                                  : p.verificationStatus === 'verified'
                                  ? 'Reçu'
                                  : p.verificationStatus === 'rejected'
                                  ? 'Rejeté'
                                  : 'À vérifier'}
                              </span>
                            </td>
                            <td className="font-mono py-2.5 pr-3 text-right font-bold tabular-nums">
                              {formatXAF(p.amountXaf)}
                            </td>
                            <td className="py-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                {p.method === 'mobile_money' && p.verificationStatus === 'pending' && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => onVerifyPayment(p.id, 'verified')}
                                      className="inline-flex items-center gap-1 rounded-md bg-[#ECFDF5] px-2 py-1 text-[11px] font-semibold text-[#15803D]"
                                    >
                                      <ShieldCheck className="h-3 w-3" />
                                      Vérifier
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onVerifyPayment(p.id, 'rejected')}
                                      className="inline-flex items-center gap-1 rounded-md bg-[#FEF2F2] px-2 py-1 text-[11px] font-semibold text-[#B91C1C]"
                                    >
                                      <X className="h-3 w-3" />
                                      Rejeter
                                    </button>
                                  </>
                                )}
                                {p.verificationStatus !== 'rejected' && refundable > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRefundTarget({ paymentId: p.id, max: refundable });
                                      setRefundAmount(String(refundable));
                                    }}
                                    className="inline-flex items-center gap-1 rounded-md bg-[#FEF2F2] px-2 py-1 text-[11px] font-semibold text-[#B91C1C]"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                    Rembourser
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {selectedBill.refunds.length > 0 && (
                <div className="mt-3 space-y-1.5 rounded-xl bg-[#FEF2F2]/60 p-3 text-xs text-[#B91C1C]">
                  {selectedBill.refunds.map((r) => (
                    <p key={r.id} className="flex justify-between gap-2">
                      <span>Remboursement ({r.reason}) — {r.actor}</span>
                      <span className="font-mono font-bold tabular-nums">-{formatXAF(r.amountXaf)}</span>
                    </p>
                  ))}
                </div>
              )}

              {selectedBill.creditNotes && selectedBill.creditNotes.length > 0 && (
                <div className="mt-3 space-y-2 rounded-xl border border-[#B91C1C]/20 bg-[#FEF2F2]/40 p-3">
                  <p className="text-xs font-bold text-[#991B1B]">
                    Avoirs émis ({selectedBill.creditNotes.length})
                  </p>
                  {selectedBill.creditNotes.map((cn) => (
                    <div key={cn.id} className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#7F1D1D]">
                      <span>
                        <strong className="font-mono">{cn.invoiceNumber}</strong> — {cn.reason ?? 'Correction'} · Par {cn.issuedBy}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold tabular-nums">{formatXAF(cn.totalXaf)}</span>
                        <button
                          type="button"
                          onClick={() => setPreviewInvoice(cn)}
                          className="rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-[#991B1B] shadow-sm hover:bg-[#FEE2E2]"
                        >
                          Voir
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Cash Closings History */}
            {cashClosings.length > 0 && (
              <div className="border-t border-[#F0F0F0] pt-4">
                <h3 className="text-sm font-bold text-[#111111]">
                  Clôtures de caisse récentes
                </h3>
                <div className="mt-2 space-y-2">
                  {cashClosings.slice(0, 3).map((c) => (
                    <div
                      key={c.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FAFAFA] px-3.5 py-2.5 text-xs"
                    >
                      <span>
                        {c.periodDate} · Par {c.closedBy}
                      </span>
                      <span className="font-mono tabular-nums">
                        Attendu {formatXAF(c.expectedCashXaf)} · Compté {formatXAF(c.countedCashXaf)} · Écart{' '}
                        <strong className={c.varianceXaf === 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'}>
                          {formatXAF(c.varianceXaf)}
                        </strong>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </div>

      {/* Refund Modal */}
      {refundTarget && selectedBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <h3 className="font-display text-lg font-bold text-[#111111]">
              Remboursement audité
            </h3>
            <p className="mt-1 text-xs text-[#6B6B6B]">
              Le paiement d’origine n’est jamais effacé : une écriture de remboursement liée est créée.
            </p>
            <div className="mt-4 space-y-3">
              <input
                type="number"
                min={1}
                max={refundTarget.max}
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
                className="font-mono w-full rounded-xl border border-[#E5E5E5] px-3 py-2.5 text-sm"
              />
              <textarea
                rows={2}
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="Motif obligatoire du remboursement…"
                className="w-full rounded-xl border border-[#E5E5E5] p-3 text-sm"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="rounded-full bg-[#F4F4F5] px-4 py-2 text-xs font-semibold"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={refundReason.trim().length < 4}
                onClick={async () => {
                  await onRecordRefund(selectedBill.id, {
                    originalPaymentId: refundTarget.paymentId,
                    amountXaf: Math.round(Number(refundAmount)),
                    reason: refundReason.trim(),
                  });
                  setRefundTarget(null);
                  setRefundReason('');
                }}
                className="rounded-full bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
              >
                Valider le remboursement
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Immutable Printable Invoice Modal (§23) */}
      {previewInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between print-hide">
              <span className="text-xs font-semibold text-[#15803D]">
                Document immuable · Séquence serveur
              </span>
              <button
                type="button"
                aria-label="Fermer la facture"
                onClick={() => setPreviewInvoice(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F5F5F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 border-b border-dashed border-[#D4D4D8] pb-4 text-center">
              <h3 className="font-display text-xl font-extrabold text-[#111111]">
                {previewInvoice.restaurantSnapshot.name}
              </h3>
              <p className="text-xs text-[#6B6B6B]">
                {previewInvoice.restaurantSnapshot.address}, {previewInvoice.restaurantSnapshot.city}
              </p>
              <p className="text-xs text-[#6B6B6B]">{previewInvoice.restaurantSnapshot.phone}</p>
              <p className="font-mono mt-2 text-sm font-bold text-[#111111]">
                {previewInvoice.status === 'credit_note' ? 'AVOIR' : 'FACTURE'} {previewInvoice.invoiceNumber}
              </p>
              {previewInvoice.reason && (
                <p className="mt-1 text-xs font-medium text-[#B91C1C]">
                  Motif : {previewInvoice.reason}
                </p>
              )}
              <p className="text-[11px] text-[#8E8E93]">
                Table {previewInvoice.tableLabel} · {new Date(previewInvoice.issuedAt).toLocaleString('fr-FR')}
              </p>
            </div>
            <ul className="my-4 space-y-2 text-xs">
              {previewInvoice.lines.map((l) => (
                <li key={l.id} className="flex justify-between gap-2">
                  <span>
                    {l.quantity}× {l.name}
                  </span>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatXAF(l.lineTotalXaf)}
                  </span>
                </li>
              ))}
            </ul>
            <div className="space-y-1 border-t border-dashed border-[#D4D4D8] pt-3 text-sm">
              {(previewInvoice.taxXaf ?? 0) > 0 && (
                <>
                  <div className="flex justify-between text-xs text-[#52525B]">
                    <span>Sous-total HT</span>
                    <span className="font-mono tabular-nums">{formatXAF(previewInvoice.subtotalXaf)}</span>
                  </div>
                  <div className="flex justify-between text-xs text-[#52525B]">
                    <span>
                      Taxes{previewInvoice.taxRateBps ? ` (${(previewInvoice.taxRateBps / 100).toFixed(1).replace(/\.0$/, '')} %)` : ''}
                    </span>
                    <span className="font-mono tabular-nums">{formatXAF(previewInvoice.taxXaf)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between font-bold">
                <span>Total</span>
                <span className="font-mono tabular-nums">{formatXAF(previewInvoice.totalXaf)}</span>
              </div>
              <div className="flex justify-between text-xs text-[#15803D]">
                <span>Payé</span>
                <span className="font-mono tabular-nums">{formatXAF(previewInvoice.paidXaf)}</span>
              </div>
              <div className="flex justify-between text-xs font-semibold text-[#F25F18]">
                <span>Solde</span>
                <span className="font-mono tabular-nums">{formatXAF(previewInvoice.balanceXaf)}</span>
              </div>
            </div>
            <div className="mt-5 flex gap-2 print-hide">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-[#111111] py-3 text-xs font-semibold text-white"
              >
                <Printer className="h-4 w-4" />
                <span>Imprimer / PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Credit Note Modal */}
      {creditNoteModal && selectedBill?.invoice && onIssueCreditNote && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <h3 className="font-display text-lg font-bold text-[#111111]">
              Émettre un avoir (note de crédit)
            </h3>
            <p className="mt-1 text-xs text-[#6B6B6B]">
              La facture <strong className="font-mono">{selectedBill.invoice.invoiceNumber}</strong> reste immuable. Un avoir numéroté sera lié et journalisé.
            </p>
            <textarea
              rows={3}
              value={creditNoteReason}
              onChange={(e) => setCreditNoteReason(e.target.value)}
              placeholder="Motif obligatoire (min. 4 caractères)…"
              className="mt-4 w-full rounded-xl border border-[#E5E5E5] p-3 text-sm"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreditNoteModal(false)}
                className="rounded-full bg-[#F4F4F5] px-4 py-2 text-xs font-semibold"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={creditNoteReason.trim().length < 4}
                onClick={async () => {
                  const cn = await onIssueCreditNote(selectedBill.id, creditNoteReason.trim());
                  setCreditNoteModal(false);
                  setCreditNoteReason('');
                  if (cn) setPreviewInvoice(cn);
                }}
                className="rounded-full bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
              >
                Créer l’avoir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cash Closing Modal */}
      {showClosingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <h3 className="font-display text-lg font-bold text-[#111111]">
              Clôture de caisse
            </h3>
            <p className="mt-1 text-xs text-[#6B6B6B]">
              Compare les espèces attendues ({formatXAF(expectedCash)}) aux espèces réellement comptées.
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#6B6B6B]">
                  Espèces comptées (XAF)
                </label>
                <input
                  type="number"
                  min={0}
                  value={countedCash}
                  onChange={(e) => setCountedCash(e.target.value)}
                  className="font-mono mt-1 w-full rounded-xl border border-[#E5E5E5] px-3 py-2.5 text-sm"
                />
              </div>
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold ${
                  closingVariance === 0
                    ? 'bg-[#ECFDF5] text-[#15803D]'
                    : 'bg-[#FEF2F2] text-[#B91C1C]'
                }`}
              >
                Écart constaté :{' '}
                <span className="font-mono tabular-nums">
                  {closingVariance > 0 ? '+' : ''}
                  {formatXAF(closingVariance)}
                </span>
                {closingVariance !== 0 && ' — justification obligatoire'}
              </div>
              <div>
                <label className="block text-xs font-medium text-[#6B6B6B]">
                  Observation / explication d’écart {closingVariance !== 0 ? '(obligatoire)' : ''}
                </label>
                <textarea
                  rows={2}
                  value={closingNote}
                  onChange={(e) => setClosingNote(e.target.value)}
                  placeholder={closingVariance !== 0 ? 'Expliquer l’écart constaté (min. 4 caractères)…' : 'Facultatif si écart nul'}
                  className="mt-1 w-full rounded-xl border border-[#E5E5E5] p-3 text-sm"
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowClosingModal(false)}
                className="rounded-full bg-[#F4F4F5] px-4 py-2 text-xs font-semibold"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={closingVariance !== 0 && closingNote.trim().length < 4}
                onClick={async () => {
                  await onCloseCashRegister(Math.round(Number(countedCash || 0)), closingNote.trim());
                  setShowClosingModal(false);
                  setClosingNote('');
                }}
                className="rounded-full bg-[#111111] px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
              >
                Enregistrer la clôture
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
