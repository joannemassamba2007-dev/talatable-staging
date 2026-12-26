import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChefHat,
  Clock,
  Flame,
  Layers,
  LayoutGrid,
  Columns3,
  RefreshCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  aggregateOrderExpedition,
  formatElapsedTime,
  getTicketUrgency,
} from '../../shared/domain';
import type {
  KitchenStation,
  KitchenTicket,
  KitchenTicketStatus,
} from '../../shared/types';
import { TicketStatusLabel } from '../ui/Primitives';

interface KitchenKDSProps {
  restaurantName: string;
  stations: KitchenStation[];
  tickets: KitchenTicket[];
  prepAlertMinutes: number;
  connected: boolean;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  onTransition: (ticketId: string, status: KitchenTicketStatus) => Promise<void>;
  onRefresh: () => void;
}

export function KitchenKDS({
  restaurantName,
  stations,
  tickets,
  prepAlertMinutes,
  connected,
  soundEnabled = true,
  onToggleSound,
  onTransition,
  onRefresh,
}: KitchenKDSProps) {
  const [stationFilter, setStationFilter] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'by_station' | 'chronological' | 'expedition'>('by_station');
  const [showServed, setShowServed] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const visibleTickets = useMemo(() => {
    return tickets
      .filter((t) => {
        if (stationFilter !== 'all' && t.stationId !== stationFilter) return false;
        if (!showServed && t.status === 'served') return false;
        return true;
      })
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }, [tickets, stationFilter, showServed]);

  const counts = useMemo(() => {
    const active = tickets.filter((t) => t.status !== 'served' && t.status !== 'cancelled');
    return {
      total: active.length,
      late: active.filter(
        (t) =>
          t.status !== 'ready' &&
          formatElapsedTime(t.createdAt, nowMs).minutes >= prepAlertMinutes
      ).length,
      ready: active.filter((t) => t.status === 'ready').length,
    };
  }, [tickets, nowMs, prepAlertMinutes]);

  const expeditionOrders = useMemo(
    () =>
      aggregateOrderExpedition(
        showServed ? tickets : tickets.filter((t) => t.status !== 'served'),
        prepAlertMinutes,
        nowMs
      ),
    [tickets, showServed, prepAlertMinutes, nowMs]
  );

  return (
    <div className="min-h-[calc(100vh-52px)] bg-[#111317] text-[#F4F4F5]">
      {/* Compact Production Header */}
      <div className="border-b border-[#262930] bg-[#16191F] px-4 py-4 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F25F18] text-white">
              <ChefHat className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="font-display text-lg font-bold text-white">
                Écran Cuisine · {restaurantName}
              </h1>
              <p className="text-xs text-[#9CA3AF]">
                {counts.total} ticket{counts.total > 1 ? 's' : ''} actif{counts.total > 1 ? 's' : ''} ·{' '}
                {counts.ready} prêt{counts.ready > 1 ? 's' : ''} ·{' '}
                {counts.late > 0 ? (
                  <span className="font-semibold text-[#F87171]">
                    {counts.late} en retard (seuil {prepAlertMinutes} min)
                  </span>
                ) : (
                  `Seuil retard ${prepAlertMinutes} min`
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!connected && (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#7F1D1D] px-3 py-1.5 text-xs font-semibold text-white">
                <AlertTriangle className="h-3.5 w-3.5" />
                Temps réel interrompu
              </span>
            )}
            <div className="flex rounded-lg bg-[#262930] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('by_station')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  viewMode === 'by_station' ? 'bg-[#F25F18] text-white' : 'text-[#D1D5DB]'
                }`}
              >
                <Columns3 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Par station</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('chronological')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  viewMode === 'chronological' ? 'bg-[#F25F18] text-white' : 'text-[#D1D5DB]'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Chrono</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('expedition')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  viewMode === 'expedition' ? 'bg-[#F25F18] text-white' : 'text-[#D1D5DB]'
                }`}
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Passe / Expédition</span>
              </button>
            </div>
            {onToggleSound && (
              <button
                type="button"
                onClick={onToggleSound}
                aria-label={soundEnabled ? 'Couper les alertes sonores' : 'Activer les alertes sonores'}
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#262930] text-white hover:bg-[#323640]"
                title={soundEnabled ? 'Alertes sonores actives' : 'Alertes sonores coupées'}
              >
                {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4 text-[#9CA3AF]" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowServed((v) => !v)}
              className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                showServed ? 'bg-white text-[#111317]' : 'bg-[#262930] text-[#E5E7EB] hover:bg-[#323640]'
              }`}
            >
              {showServed ? 'Masquer servis' : 'Voir servis'}
            </button>
            <button
              type="button"
              onClick={onRefresh}
              aria-label="Actualiser les tickets cuisine"
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#262930] text-white hover:bg-[#323640]"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Station Filter Bar */}
        <div className="mx-auto mt-4 flex max-w-7xl flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setStationFilter('all')}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              stationFilter === 'all'
                ? 'bg-[#F25F18] text-white'
                : 'bg-[#22262E] text-[#D1D5DB] hover:bg-[#2E333E]'
            }`}
          >
            Toutes les stations
          </button>
          {stations.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setStationFilter(st.id)}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                stationFilter === st.id
                  ? 'bg-[#F25F18] text-white'
                  : 'bg-[#22262E] text-[#D1D5DB] hover:bg-[#2E333E]'
              }`}
            >
              {st.name}
            </button>
          ))}
        </div>
      </div>

      {/* Ticket Production Grid */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {viewMode === 'expedition' ? (
          expeditionOrders.length === 0 ? (
            <div className="rounded-2xl border border-[#262930] bg-[#181B22] p-12 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-[#10B981]" />
              <p className="mt-3 font-display text-lg font-bold text-white">
                Aucune commande active à expédier
              </p>
              <p className="mt-1 text-sm text-[#9CA3AF]">
                Les commandes multi-stations apparaîtront ici dès leur transmission cuisine.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {expeditionOrders.map((summary) => (
                <article
                  key={summary.orderId}
                  className={`flex flex-col rounded-2xl border bg-[#1A1D24] p-4 shadow-lg ${
                    summary.allReady
                      ? 'border-[#10B981]'
                      : summary.hasLate
                      ? 'border-[#EF4444]'
                      : summary.readyCount > 0
                      ? 'border-[#F59E0B]'
                      : 'border-[#2B2F3A]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3 border-b border-[#2B2F3A] pb-3">
                    <div>
                      <span className="font-mono block whitespace-nowrap text-lg font-extrabold text-white">
                        Table {summary.tableLabel}
                      </span>
                      <p className="mt-0.5 font-mono text-xs text-[#9CA3AF]">
                        {summary.orderNumber}
                      </p>
                    </div>
                    <div className="text-right">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide whitespace-nowrap ${
                          summary.allReady
                            ? 'bg-[#064E3B] text-[#6EE7B7]'
                            : summary.readyCount > 0
                            ? 'bg-[#78350F] text-[#FCD34D]'
                            : 'bg-[#262930] text-[#D1D5DB]'
                        }`}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {summary.allReady
                            ? 'COMMANDE COMPLÈTE PRÊTE'
                            : `Plat prêt ${summary.readyCount}/${summary.totalCount}`}
                        </span>
                      </span>
                      <p className="mt-1 text-[11px] text-[#9CA3AF]">
                        {summary.allReady
                          ? 'Tous les postes sont prêts pour le service'
                          : summary.hasLate
                          ? 'Retard sur au moins une station'
                          : 'En cours multi-stations'}
                      </p>
                    </div>
                  </div>

                  <ul className="mt-3.5 space-y-2">
                    {summary.tickets.map((ticket) => (
                      <li
                        key={ticket.id}
                        className={`rounded-xl border px-3 py-2.5 ${
                          ticket.urgency === 'urgent'
                            ? 'border-[#EF4444]/60 bg-[#7F1D1D]/20'
                            : ticket.urgency === 'attention'
                            ? 'border-[#F59E0B]/60 bg-[#78350F]/20'
                            : ticket.status === 'ready'
                            ? 'border-[#10B981]/50 bg-[#064E3B]/20'
                            : 'border-[#2B2F3A] bg-[#22262F]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold text-white">
                            {ticket.stationName}
                          </span>
                          <div className="flex items-center gap-2">
                            {ticket.urgency === 'urgent' && (
                              <span className="text-[10px] font-bold uppercase text-[#F87171]">
                                En retard
                              </span>
                            )}
                            {ticket.urgency === 'attention' && (
                              <span className="text-[10px] font-bold uppercase text-[#FBBF24]">
                                Attention
                              </span>
                            )}
                            <span className="font-mono text-[11px] tabular-nums text-[#D1D5DB]">
                              {ticket.elapsedLabel}
                            </span>
                            <TicketStatusLabel status={ticket.status} />
                          </div>
                        </div>
                        <p className="mt-1 text-xs text-[#9CA3AF]">
                          {ticket.itemsSummary}
                        </p>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          )
        ) : visibleTickets.length === 0 ? (
          <div className="rounded-2xl border border-[#262930] bg-[#181B22] p-12 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-[#10B981]" />
            <p className="mt-3 font-display text-lg font-bold text-white">
              Aucun ticket en attente sur ce poste
            </p>
            <p className="mt-1 text-sm text-[#9CA3AF]">
              Les nouvelles commandes validées apparaîtront automatiquement ici.
            </p>
          </div>
        ) : viewMode === 'by_station' && stationFilter === 'all' ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {stations.map((st) => {
              const stTickets = visibleTickets.filter((t) => t.stationId === st.id);
              return (
                <section
                  key={st.id}
                  className="flex flex-col rounded-2xl border border-[#262930] bg-[#16191F] p-4"
                >
                  <div className="mb-3 flex items-center justify-between border-b border-[#262930] pb-2.5">
                    <h2 className="font-display text-sm font-bold text-white">{st.name}</h2>
                    <span className="font-mono text-xs font-semibold text-[#FDBA8C] tabular-nums">
                      {stTickets.length} ticket{stTickets.length > 1 ? 's' : ''}
                    </span>
                  </div>
                  {stTickets.length === 0 ? (
                    <p className="py-8 text-center text-xs text-[#6B7280]">
                      Aucun ticket sur cette station
                    </p>
                  ) : (
                    <div className="space-y-4">
                      {stTickets.map((ticket) => {
                        const elapsed = formatElapsedTime(ticket.createdAt, nowMs);
                        const urgency = getTicketUrgency(
                          ticket.status,
                          elapsed.minutes,
                          prepAlertMinutes
                        );
                        const sourceLabel =
                          ticket.source === 'staff'
                            ? 'Serveur'
                            : ticket.source === 'shared'
                            ? 'Table Connect'
                            : 'Client QR';
                        const dueTime = ticket.dueAt
                          ? new Date(ticket.dueAt).toLocaleTimeString('fr-FR', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : null;

                        return (
                          <article
                            key={ticket.id}
                            className={`flex flex-col rounded-2xl border bg-[#1A1D24] p-4 shadow-lg ${
                              ticket.status === 'cancelled'
                                ? 'border-[#7F1D1D] opacity-75'
                                : urgency === 'urgent'
                                ? 'border-[#EF4444]'
                                : urgency === 'attention'
                                ? 'border-[#F59E0B]'
                                : ticket.status === 'ready'
                                ? 'border-[#10B981]'
                                : 'border-[#2B2F3A]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3 border-b border-[#2B2F3A] pb-3">
                              <div className="min-w-0">
                                <span className="font-mono block whitespace-nowrap text-lg font-extrabold text-white">
                                  Table {ticket.tableLabel}
                                </span>
                                <p className="mt-0.5 text-xs text-[#D1D5DB]">
                                  <span className="font-mono text-[#9CA3AF]">{ticket.orderNumber}</span>
                                  {' · '}
                                  {sourceLabel}
                                  {dueTime ? ` · Échéance ${dueTime}` : ''}
                                  {ticket.priority === 'rush' ? ' · Prioritaire' : ''}
                                </p>
                              </div>
                              <div className="text-right">
                                <span
                                  className={`font-mono inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-bold tabular-nums ${
                                    urgency === 'urgent'
                                      ? 'bg-[#7F1D1D] text-[#FCA5A5]'
                                      : urgency === 'attention'
                                      ? 'bg-[#78350F] text-[#FCD34D]'
                                      : 'bg-[#262930] text-[#E5E7EB]'
                                  }`}
                                >
                                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>{elapsed.label}</span>
                                </span>
                                {urgency === 'urgent' && (
                                  <p className="mt-1 text-[10px] font-bold uppercase tracking-wide text-[#F87171]">
                                    En retard
                                  </p>
                                )}
                                {urgency === 'attention' && (
                                  <p className="mt-1 text-[10px] font-bold uppercase tracking-wide text-[#FBBF24]">
                                    Attention
                                  </p>
                                )}
                              </div>
                            </div>

                            {ticket.correctionBanner && (
                              <div className="mt-3 rounded-lg bg-[#7F1D1D]/50 px-3 py-2 text-xs font-semibold text-[#FCA5A5]">
                                {ticket.correctionBanner}
                              </div>
                            )}

                            <ul className="my-3.5 flex-1 space-y-2.5">
                              {ticket.items.map((item) => (
                                <li
                                  key={item.id}
                                  className="rounded-xl bg-[#22262F] px-3 py-2"
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <span className="text-sm font-bold text-white">
                                      {item.quantity}× {item.name}
                                    </span>
                                    {item.participantName && (
                                      <span className="shrink-0 text-[11px] text-[#9CA3AF]">
                                        {item.participantName}
                                      </span>
                                    )}
                                  </div>
                                  {item.selectedOptions.length > 0 && (
                                    <p className="mt-1 text-xs font-medium text-[#FDBA8C]">
                                      {item.selectedOptions.map((o) => o.optionLabel).join(' · ')}
                                    </p>
                                  )}
                                  {item.note && (
                                    <p className="mt-1 text-xs italic text-[#FCD34D]">
                                      Note : {item.note}
                                    </p>
                                  )}
                                  {item.allergens.length > 0 && (
                                    <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-[#F87171]">
                                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                      <span>Allergènes : {item.allergens.join(', ')}</span>
                                    </p>
                                  )}
                                </li>
                              ))}
                            </ul>

                            <div className="flex items-center justify-between gap-2 border-t border-[#2B2F3A] pt-3">
                              <TicketStatusLabel status={ticket.status} />
                              <div className="flex gap-1.5">
                                {ticket.status === 'pending' && (
                                  <button
                                    type="button"
                                    onClick={() => onTransition(ticket.id, 'accepted')}
                                    className="min-h-[38px] rounded-xl bg-white px-3 text-xs font-bold text-[#111317] hover:bg-[#E5E7EB]"
                                  >
                                    Accepter
                                  </button>
                                )}
                                {(ticket.status === 'pending' || ticket.status === 'accepted') && (
                                  <button
                                    type="button"
                                    onClick={() => onTransition(ticket.id, 'in_preparation')}
                                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-[#F25F18] px-3 text-xs font-bold text-white hover:bg-[#DA500E]"
                                  >
                                    <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Préparer</span>
                                  </button>
                                )}
                                {ticket.status === 'in_preparation' && (
                                  <button
                                    type="button"
                                    onClick={() => onTransition(ticket.id, 'ready')}
                                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-[#10B981] px-3 text-xs font-bold text-[#052E16] hover:bg-[#34D399]"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Prêt</span>
                                  </button>
                                )}
                                {ticket.status === 'ready' && (
                                  <button
                                    type="button"
                                    onClick={() => onTransition(ticket.id, 'served')}
                                    className="min-h-[38px] rounded-xl bg-[#2E333E] px-3 text-xs font-bold text-white hover:bg-[#3F4655]"
                                  >
                                    Servi
                                  </button>
                                )}
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visibleTickets.map((ticket) => {
              const elapsed = formatElapsedTime(ticket.createdAt, nowMs);
              const urgency = getTicketUrgency(
                ticket.status,
                elapsed.minutes,
                prepAlertMinutes
              );
              const sourceLabel =
                ticket.source === 'staff'
                  ? 'Serveur'
                  : ticket.source === 'shared'
                  ? 'Table Connect'
                  : 'Client QR';
              const dueTime = ticket.dueAt
                ? new Date(ticket.dueAt).toLocaleTimeString('fr-FR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : null;

              return (
                <article
                  key={ticket.id}
                  className={`flex flex-col rounded-2xl border bg-[#1A1D24] p-4 shadow-lg ${
                    ticket.status === 'cancelled'
                      ? 'border-[#7F1D1D] opacity-75'
                      : urgency === 'urgent'
                      ? 'border-[#EF4444]'
                      : urgency === 'attention'
                      ? 'border-[#F59E0B]'
                      : ticket.status === 'ready'
                      ? 'border-[#10B981]'
                      : 'border-[#2B2F3A]'
                  }`}
                >
                  {/* Ticket Header */}
                  <div className="flex items-start justify-between gap-3 border-b border-[#2B2F3A] pb-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-lg font-extrabold text-white">
                          Table {ticket.tableLabel}
                        </span>
                        <span className="font-mono text-xs text-[#9CA3AF]">
                          {ticket.orderNumber}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[#D1D5DB]">
                        {ticket.stationName} · {sourceLabel}
                        {dueTime ? ` · Échéance ${dueTime}` : ''}
                        {ticket.priority === 'rush' ? ' · Prioritaire' : ''}
                      </p>
                    </div>
                    <div className="text-right">
                      <span
                        className={`font-mono inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-bold tabular-nums ${
                          urgency === 'urgent'
                            ? 'bg-[#7F1D1D] text-[#FCA5A5]'
                            : urgency === 'attention'
                            ? 'bg-[#78350F] text-[#FCD34D]'
                            : 'bg-[#262930] text-[#E5E7EB]'
                        }`}
                      >
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{elapsed.label}</span>
                      </span>
                      {urgency === 'urgent' && (
                        <p className="mt-1 text-[10px] font-bold uppercase tracking-wide text-[#F87171]">
                          En retard
                        </p>
                      )}
                      {urgency === 'attention' && (
                        <p className="mt-1 text-[10px] font-bold uppercase tracking-wide text-[#FBBF24]">
                          Attention
                        </p>
                      )}
                    </div>
                  </div>

                  {ticket.correctionBanner && (
                    <div className="mt-3 rounded-lg bg-[#7F1D1D]/50 px-3 py-2 text-xs font-semibold text-[#FCA5A5]">
                      {ticket.correctionBanner}
                    </div>
                  )}

                  {/* Ticket Line Items */}
                  <ul className="my-4 flex-1 space-y-3">
                    {ticket.items.map((item) => (
                      <li
                        key={item.id}
                        className="rounded-xl bg-[#22262F] px-3 py-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-sm font-bold text-white">
                            {item.quantity}× {item.name}
                          </span>
                          {item.participantName && (
                            <span className="shrink-0 text-[11px] text-[#9CA3AF]">
                              {item.participantName}
                            </span>
                          )}
                        </div>
                        {item.selectedOptions.length > 0 && (
                          <p className="mt-1 text-xs font-medium text-[#FDBA8C]">
                            {item.selectedOptions.map((o) => o.optionLabel).join(' · ')}
                          </p>
                        )}
                        {item.note && (
                          <p className="mt-1 text-xs italic text-[#FCD34D]">
                            Note : {item.note}
                          </p>
                        )}
                        {item.allergens.length > 0 && (
                          <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-bold text-[#F87171]">
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            <span>Allergènes : {item.allergens.join(', ')}</span>
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>

                  {/* Ticket State + Big Touch Action */}
                  <div className="flex items-center justify-between gap-2 border-t border-[#2B2F3A] pt-3">
                    <TicketStatusLabel status={ticket.status} />
                    <div className="flex gap-2">
                      {ticket.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => onTransition(ticket.id, 'accepted')}
                          className="min-h-[40px] rounded-xl bg-white px-4 text-xs font-bold text-[#111317] hover:bg-[#E5E7EB]"
                        >
                          Accepter
                        </button>
                      )}
                      {(ticket.status === 'pending' || ticket.status === 'accepted') && (
                        <button
                          type="button"
                          onClick={() => onTransition(ticket.id, 'in_preparation')}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#F25F18] px-4 text-xs font-bold text-white hover:bg-[#DA500E]"
                        >
                          <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Préparer</span>
                        </button>
                      )}
                      {ticket.status === 'in_preparation' && (
                        <button
                          type="button"
                          onClick={() => onTransition(ticket.id, 'ready')}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#10B981] px-4 text-xs font-bold text-[#052E16] hover:bg-[#34D399]"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Marquer prêt</span>
                        </button>
                      )}
                      {ticket.status === 'ready' && (
                        <button
                          type="button"
                          onClick={() => onTransition(ticket.id, 'served')}
                          className="min-h-[40px] rounded-xl bg-[#2E333E] px-4 text-xs font-bold text-white hover:bg-[#3F4655]"
                        >
                          Servi
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
