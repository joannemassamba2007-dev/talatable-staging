import React, { useMemo, useState } from 'react';
import {
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  Minus,
  Plus,
  RefreshCw,
  ShoppingBag,
  Users,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { formatXAF } from '../../shared/domain';
import type {
  AppNotification,
  CartItemInput,
  DiningZone,
  MenuItem,
  Order,
  OrderStatus,
  WaiterAssignment,
  WaiterRequest,
  WaiterRequestStatus,
} from '../../shared/types';
import type { EnrichedTable } from '../../utils/api';
import { OrderStatusLabel, RequestStatusLabel } from '../ui/Primitives';

interface WaiterConsoleProps {
  restaurantName: string;
  zones: DiningZone[];
  tables: EnrichedTable[];
  orders: Order[];
  requests: WaiterRequest[];
  menuItems?: MenuItem[];
  assignments?: WaiterAssignment[];
  notifications?: AppNotification[];
  currentStaffId?: string;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  onSubmitStaffOrder?: (tableId: string, items: CartItemInput[]) => Promise<void>;
  onMarkNotificationRead?: (nid: string) => Promise<void>;
  onMarkAllNotificationsRead?: () => Promise<void>;
  onValidateOrder: (orderId: string, status: OrderStatus, reason?: string) => Promise<void>;
  onTransitionRequest: (reqId: string, status: WaiterRequestStatus, note?: string) => Promise<void>;
  onOpenSession: (tableId: string) => Promise<void>;
  onUpdateTableStatus: (tableId: string, status: string) => Promise<void>;
  onRefresh: () => void;
}

const REQUEST_LABEL: Record<string, string> = {
  waiter: 'Appel serveur',
  water: 'Demande d’eau',
  cutlery: 'Couverts & serviettes',
  spice_sauce: 'Piment / Sauce',
  bill: 'Demande d’addition',
  help: 'Aide demandée',
};

const TABLE_STATUS_META: Record<string, { label: string; bg: string; text: string }> = {
  available: { label: 'Disponible', bg: 'bg-[#ECFDF5]', text: 'text-[#15803D]' },
  occupied: { label: 'Occupée', bg: 'bg-[#FFF1EB]', text: 'text-[#C2410C]' },
  to_clean: { label: 'À nettoyer', bg: 'bg-[#FFFBEB]', text: 'text-[#B45309]' },
  blocked: { label: 'Bloquée', bg: 'bg-[#FEF2F2]', text: 'text-[#B91C1C]' },
  disabled: { label: 'Désactivée', bg: 'bg-[#F4F4F5]', text: 'text-[#6B6B6B]' },
};

export function WaiterConsole({
  restaurantName,
  zones,
  tables,
  orders,
  requests,
  menuItems = [],
  assignments = [],
  notifications = [],
  currentStaffId,
  soundEnabled = true,
  onToggleSound,
  onSubmitStaffOrder,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onValidateOrder,
  onTransitionRequest,
  onOpenSession,
  onUpdateTableStatus,
  onRefresh,
}: WaiterConsoleProps) {
  const [selectedZone, setSelectedZone] = useState<string>('all');
  const [refusingOrder, setRefusingOrder] = useState<Order | null>(null);
  const [refusalReason, setRefusalReason] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);
  const [posOpen, setPosOpen] = useState(false);
  const [posTableId, setPosTableId] = useState<string>(tables[0]?.id ?? '');
  const [posSearch, setPosSearch] = useState('');
  const [posNote, setPosNote] = useState('');
  const [posQuantities, setPosQuantities] = useState<Record<string, number>>({});
  const [posSubmitting, setPosSubmitting] = useState(false);

  const isNotificationRead = (n: AppNotification) =>
    currentStaffId ? n.readBy.includes(currentStaffId) : n.readBy.length > 0;

  const unreadCount = useMemo(
    () => notifications.filter((n) => !isNotificationRead(n)).length,
    [notifications, currentStaffId]
  );

  const availablePosItems = useMemo(() => {
    const q = posSearch.trim().toLowerCase();
    return menuItems.filter(
      (m) =>
        m.availability === 'available' &&
        (!q || m.name.toLowerCase().includes(q) || m.description.toLowerCase().includes(q))
    );
  }, [menuItems, posSearch]);

  const posSelectedLines = useMemo(
    () =>
      Object.entries(posQuantities)
        .filter(([, qty]) => qty > 0)
        .map(([itemId, qty]) => {
          const item = menuItems.find((m) => m.id === itemId);
          return item ? { item, qty } : null;
        })
        .filter(Boolean) as { item: MenuItem; qty: number }[],
    [posQuantities, menuItems]
  );

  const posEstimatedTotal = useMemo(
    () => posSelectedLines.reduce((s, l) => s + l.item.priceXaf * l.qty, 0),
    [posSelectedLines]
  );

  const handleSubmitPos = async () => {
    if (!onSubmitStaffOrder || !posTableId || posSelectedLines.length === 0) return;
    setPosSubmitting(true);
    try {
      const payload: CartItemInput[] = posSelectedLines.map(({ item, qty }) => {
        // Auto-pick first available option for required groups so waiter can enter fast orders
        const requiredDefaults = item.optionGroups
          .filter((g) => g.required)
          .map((g) => {
            const firstOpt = g.options.find((o) => o.available);
            return firstOpt ? { groupId: g.id, optionId: firstOpt.id } : null;
          })
          .filter(Boolean) as { groupId: string; optionId: string }[];
        return {
          itemId: item.id,
          quantity: qty,
          selectedOptionIds: requiredDefaults,
          note: posNote.trim() || undefined,
        };
      });
      await onSubmitStaffOrder(posTableId, payload);
      setPosQuantities({});
      setPosNote('');
      setPosOpen(false);
    } finally {
      setPosSubmitting(false);
    }
  };

  const pendingOrders = useMemo(
    () => orders.filter((o) => o.status === 'pending_validation'),
    [orders]
  );

  const readyOrders = useMemo(
    () => orders.filter((o) => o.status === 'ready' || o.status === 'partially_ready'),
    [orders]
  );

  const activeRequests = useMemo(
    () => requests.filter((r) => r.status === 'new' || r.status === 'in_progress'),
    [requests]
  );

  const filteredTables = useMemo(
    () =>
      tables.filter((t) => selectedZone === 'all' || t.zoneId === selectedZone),
    [tables, selectedZone]
  );

  const handleConfirmRefusal = async () => {
    if (!refusingOrder || refusalReason.trim().length < 3) return;
    await onValidateOrder(refusingOrder.id, 'refused', refusalReason.trim());
    setRefusingOrder(null);
    setRefusalReason('');
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#111111]">
            Espace Serveur · {restaurantName}
          </h1>
          <p className="mt-1 text-sm text-[#6B6B6B]">
            {pendingOrders.length} à valider · {readyOrders.length} prêt{readyOrders.length > 1 ? 's' : ''} à servir ·{' '}
            {activeRequests.length} demande{activeRequests.length > 1 ? 's' : ''} ouverte{activeRequests.length > 1 ? 's' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onSubmitStaffOrder && menuItems.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setPosTableId(tables.find((t) => t.openSession)?.id ?? tables[0]?.id ?? '');
                setPosOpen(true);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-[#F25F18] px-4 text-xs font-semibold text-white shadow-sm hover:bg-[#DA500E] whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Nouvelle commande (Table)</span>
            </button>
          )}
          {onToggleSound && (
            <button
              type="button"
              onClick={onToggleSound}
              aria-label={soundEnabled ? 'Couper les alertes sonores' : 'Activer les alertes sonores'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#111111] shadow-sm hover:bg-[#FAFAFA]"
              title={soundEnabled ? 'Alertes sonores actives' : 'Alertes sonores coupées'}
            >
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4 text-[#8E8E93]" />}
            </button>
          )}
          <div className="relative">
            <button
              type="button"
              onClick={() => setNotifOpen((v) => !v)}
              aria-label={`Notifications (${unreadCount} non lues)`}
              className="relative inline-flex h-10 items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-semibold text-[#111111] shadow-sm hover:bg-[#FAFAFA]"
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
              {unreadCount > 0 && (
                <span className="font-mono rounded-full bg-[#F25F18] px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>
            {notifOpen && (
              <div className="absolute right-0 top-12 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-[#ECECEC] bg-white p-4 shadow-xl">
                <div className="flex items-center justify-between border-b border-[#F0F0F0] pb-2.5">
                  <h3 className="font-display text-sm font-bold text-[#111111]">
                    Notifications ({notifications.length})
                  </h3>
                  <div className="flex items-center gap-2">
                    {unreadCount > 0 && onMarkAllNotificationsRead && (
                      <button
                        type="button"
                        onClick={onMarkAllNotificationsRead}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#F25F18] hover:underline"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        <span>Tout lire</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      aria-label="Fermer les notifications"
                      className="rounded-full p-1 text-[#6B6B6B] hover:bg-[#F4F4F5]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="mt-2.5 max-h-72 space-y-2 overflow-y-auto">
                  {notifications.length === 0 ? (
                    <p className="py-6 text-center text-xs text-[#6B6B6B]">
                      Aucune notification enregistrée.
                    </p>
                  ) : (
                    notifications.slice(0, 20).map((n) => {
                      const read = isNotificationRead(n);
                      return (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => !read && onMarkNotificationRead?.(n.id)}
                          className={`w-full rounded-xl p-2.5 text-left text-xs transition ${
                            read
                              ? 'bg-[#FAFAFA] text-[#6B6B6B]'
                              : 'bg-[#FFF7F3] text-[#111111] hover:bg-[#FFEEE5]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold">{n.title}</span>
                            <span className="text-[10px] tabular-nums text-[#8E8E93]">
                              {new Date(n.createdAt).toLocaleTimeString('fr-FR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                          <p className="mt-0.5 leading-snug text-[#52525B]">{n.message}</p>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-white px-4 text-xs font-semibold text-[#111111] shadow-sm hover:bg-[#FAFAFA] whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Actualiser</span>
          </button>
        </div>
      </div>

      {/* Affectations du service (V2 §16) */}
      {assignments.length > 0 && (
        <section className="mt-4 rounded-2xl bg-white px-4 py-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#111111]">
              <Users className="h-3.5 w-3.5 text-[#F25F18]" aria-hidden="true" />
              <span>Affectations du service :</span>
            </span>
            {assignments.map((a) => {
              const isMine = currentStaffId && a.userId === currentStaffId;
              return (
                <span
                  key={a.id}
                  className={isMine ? 'font-bold text-[#111111]' : 'text-[#52525B]'}
                >
                  Table {a.tableLabel} → {a.waiterName} ({a.serviceLabel})
                </span>
              );
            })}
          </div>
        </section>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left 2 Columns: Queues + Floor Plan */}
        <div className="space-y-6 lg:col-span-2">
          {/* Manual Validation Queue (§18) */}
          <section className="rounded-[24px] bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-[#111111]">
                File de validation manuelle
              </h2>
              <span className="font-mono text-xs font-bold text-[#F25F18] tabular-nums">
                {pendingOrders.length} en attente
              </span>
            </div>

            {pendingOrders.length === 0 ? (
              <p className="mt-3 text-sm text-[#6B6B6B]">
                Toutes les commandes clients sont traitées.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {pendingOrders.map((order) => (
                  <div
                    key={order.id}
                    className="rounded-2xl border border-[#F3E2D4] bg-[#FFFAF6] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-sm font-bold text-[#111111]">
                          Table {order.tableLabel} · {order.orderNumber}
                        </span>
                        <p className="text-xs text-[#6B6B6B]">
                          {order.source === 'staff'
                            ? `Saisie serveur${order.createdByStaffName ? ` · ${order.createdByStaffName}` : ''}`
                            : order.source === 'shared'
                            ? 'Table Connect (partagé)'
                            : 'Client QR (individuel)'}
                        </p>
                      </div>
                      <span className="font-mono text-sm font-extrabold tabular-nums text-[#F25F18]">
                        {formatXAF(order.totalXaf)}
                      </span>
                    </div>

                    <ul className="mt-2.5 space-y-1 text-xs text-[#27272A]">
                      {order.items.map((l) => (
                        <li key={l.id}>
                          <span className="font-semibold">
                            {l.quantity}× {l.name}
                          </span>
                          {l.selectedOptions.length > 0 && (
                            <span className="text-[#6B6B6B]">
                              {' '}
                              ({l.selectedOptions.map((o) => o.optionLabel).join(', ')})
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>

                    <div className="mt-3.5 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onValidateOrder(order.id, 'accepted')}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-[#111111] px-4 text-xs font-semibold text-white hover:bg-[#27272A]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Accepter &amp; envoyer cuisine</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRefusingOrder(order)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-white px-4 text-xs font-semibold text-[#B91C1C] ring-1 ring-[#FECACA] hover:bg-[#FEF2F2]"
                      >
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Refuser (motif)</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Ready to Serve Strip */}
          {readyOrders.length > 0 && (
            <section className="rounded-[24px] bg-white p-5 shadow-sm">
              <h2 className="font-display text-base font-bold text-[#111111]">
                Plats prêts à servir
              </h2>
              <div className="mt-3 space-y-2.5">
                {readyOrders.map((order) => (
                  <div
                    key={order.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#ECFDF5]/60 px-4 py-3"
                  >
                    <div>
                      <p className="font-mono text-sm font-bold text-[#111111]">
                        Table {order.tableLabel} · {order.orderNumber}
                        <span className="ml-2 font-sans text-[11px] font-medium text-[#6B6B6B]">
                          ·{' '}
                          {order.source === 'staff'
                            ? 'Saisie serveur'
                            : order.source === 'shared'
                            ? 'Table Connect'
                            : 'Client QR'}
                        </span>
                      </p>
                      <p className="text-xs text-[#15803D]">
                        {order.items.map((i) => `${i.quantity}× ${i.name}`).join(' · ')}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <OrderStatusLabel status={order.status} />
                      <button
                        type="button"
                        onClick={() => onValidateOrder(order.id, 'served')}
                        className="min-h-[38px] rounded-full bg-[#15803D] px-4 text-xs font-semibold text-white hover:bg-[#166534]"
                      >
                        Marquer servi
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Floor Plan by Zone */}
          <section className="rounded-[24px] bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-base font-bold text-[#111111]">
                Plan des tables
              </h2>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedZone('all')}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                    selectedZone === 'all' ? 'bg-[#111111] text-white' : 'bg-[#F4F4F5] text-[#52525B]'
                  }`}
                >
                  Toutes
                </button>
                {zones.map((z) => (
                  <button
                    key={z.id}
                    type="button"
                    onClick={() => setSelectedZone(z.id)}
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                      selectedZone === z.id ? 'bg-[#111111] text-white' : 'bg-[#F4F4F5] text-[#52525B]'
                    }`}
                  >
                    {z.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
              {filteredTables.map((table) => {
                const meta = TABLE_STATUS_META[table.status] ?? TABLE_STATUS_META.available;
                return (
                  <div
                    key={table.id}
                    className="flex flex-col justify-between rounded-2xl border border-[#ECECEC] bg-[#FAFAFA] p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-lg font-extrabold text-[#111111]">
                          {table.label}
                        </p>
                        <p className="text-xs text-[#6B6B6B]">
                          {table.capacity} places
                        </p>
                      </div>
                      <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${meta.bg} ${meta.text}`}>
                        {meta.label}
                      </span>
                    </div>

                    {table.openSession ? (
                      <div className="mt-3 text-xs text-[#52525B]">
                        <p className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Session active</span>
                        </p>
                        {table.openBillBalanceXaf > 0 && (
                          <p className="font-mono mt-0.5 font-bold tabular-nums text-[#F25F18]">
                            Reste {formatXAF(table.openBillBalanceXaf)}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="mt-3 flex gap-2">
                        {table.status === 'to_clean' && (
                          <button
                            type="button"
                            onClick={() => onUpdateTableStatus(table.id, 'available')}
                            className="w-full rounded-full bg-[#15803D] py-2 text-xs font-semibold text-white"
                          >
                            Table nettoyée
                          </button>
                        )}
                        {table.status === 'available' && (
                          <button
                            type="button"
                            onClick={() => onOpenSession(table.id)}
                            className="inline-flex w-full items-center justify-center gap-1 rounded-full bg-[#111111] py-2 text-xs font-semibold text-white"
                          >
                            <UtensilsCrossed className="h-3.5 w-3.5" />
                            <span>Ouvrir session</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        {/* Right Column: Live Client Requests (§21) */}
        <aside className="space-y-4">
          <section className="rounded-[24px] bg-white p-5 shadow-sm">
            <div className="flex items-center gap-2">
              <Bell className="h-5 w-5 text-[#F25F18]" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-[#111111]">
                Demandes clients
              </h2>
            </div>

            {requests.length === 0 ? (
              <p className="mt-4 text-sm text-[#6B6B6B]">
                Aucune demande client pour le moment.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {requests.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-2xl border border-[#ECECEC] bg-[#FAFAFA] p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-sm font-bold text-[#111111]">
                          Table {r.tableLabel}
                        </p>
                        <p className="text-xs font-semibold text-[#F25F18]">
                          {REQUEST_LABEL[r.type] ?? r.type}
                        </p>
                      </div>
                      <RequestStatusLabel status={r.status} />
                    </div>
                    {r.note && (
                      <p className="mt-1.5 text-xs text-[#52525B]">« {r.note} »</p>
                    )}
                    <p className="mt-1 text-[11px] text-[#8E8E93]">
                      {new Date(r.createdAt).toLocaleTimeString('fr-FR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      {r.assignedToName ? ` · ${r.assignedToName}` : ''}
                    </p>
                    {(r.status === 'new' || r.status === 'in_progress') && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {r.status === 'new' && (
                          <button
                            type="button"
                            onClick={() => onTransitionRequest(r.id, 'in_progress')}
                            className="rounded-full bg-[#111111] px-3 py-1.5 text-xs font-semibold text-white"
                          >
                            Prendre en charge
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onTransitionRequest(r.id, 'completed')}
                          className="rounded-full bg-[#15803D] px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          Terminée
                        </button>
                        <button
                          type="button"
                          onClick={() => onTransitionRequest(r.id, 'impossible', 'Indisponible')}
                          className="rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-[#B91C1C] ring-1 ring-[#FECACA]"
                        >
                          Impossible
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* Mandatory Refusal Reason Modal */}
      {refusingOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <h3 className="font-display text-lg font-bold text-[#111111]">
              Refuser la commande {refusingOrder.orderNumber}
            </h3>
            <p className="mt-1 text-xs text-[#6B6B6B]">
              Le motif est obligatoire : il est affiché au client et libère les réservations de stock.
            </p>
            <textarea
              value={refusalReason}
              onChange={(e) => setRefusalReason(e.target.value)}
              rows={3}
              placeholder="Ex. ingrédient épuisé en cuisine ce midi…"
              className="mt-4 w-full rounded-2xl border border-[#E5E5E5] bg-[#FAFAFA] p-3 text-sm focus:border-[#111111] focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRefusingOrder(null);
                  setRefusalReason('');
                }}
                className="rounded-full bg-[#F4F4F5] px-4 py-2 text-xs font-semibold text-[#111111]"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={refusalReason.trim().length < 3}
                onClick={handleConfirmRefusal}
                className="rounded-full bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
              >
                Confirmer le refus
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Waiter Manual POS Order Entry Modal — feeds the SAME central table bill (V2 §12 & §16) */}
      {posOpen && onSubmitStaffOrder && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Nouvelle commande serveur"
          onClick={() => setPosOpen(false)}
        >
          <div
            className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#F0F0F0] pb-3.5">
              <div>
                <h3 className="font-display text-lg font-bold text-[#111111]">
                  Nouvelle commande (Saisie serveur)
                </h3>
                <p className="mt-0.5 text-xs text-[#6B6B6B]">
                  Rejoint la même addition centrale de la table sélectionnée et part directement en cuisine.
                </p>
              </div>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setPosOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F5F5F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="pos-table" className="block text-xs font-semibold text-[#52525B]">
                  Table concernée
                </label>
                <select
                  id="pos-table"
                  value={posTableId}
                  onChange={(e) => setPosTableId(e.target.value)}
                  className="mt-1 h-10 w-full rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] px-3 text-sm font-semibold focus:border-[#111111] focus:outline-none"
                >
                  {tables.map((t) => (
                    <option key={t.id} value={t.id}>
                      Table {t.label} {t.openSession ? '(session active)' : '(ouvrira une session)'}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="pos-search" className="block text-xs font-semibold text-[#52525B]">
                  Filtrer la carte
                </label>
                <input
                  id="pos-search"
                  type="search"
                  value={posSearch}
                  onChange={(e) => setPosSearch(e.target.value)}
                  placeholder="Ex. Ndolé, Poulet, Jus…"
                  className="mt-1 h-10 w-full rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] px-3 text-sm focus:border-[#111111] focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-4 flex-1 space-y-2 overflow-y-auto pr-1">
              {availablePosItems.map((item) => {
                const qty = posQuantities[item.id] ?? 0;
                return (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between gap-3 rounded-2xl border p-3 ${
                      qty > 0 ? 'border-[#F25F18]/40 bg-[#FFF7F3]' : 'border-[#ECECEC] bg-[#FAFAFA]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-[#111111]">{item.name}</p>
                      <p className="font-mono text-xs font-semibold text-[#F25F18] tabular-nums">
                        {formatXAF(item.priceXaf)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        aria-label={`Retirer ${item.name}`}
                        disabled={qty === 0}
                        onClick={() =>
                          setPosQuantities((prev) => ({
                            ...prev,
                            [item.id]: Math.max(0, (prev[item.id] ?? 0) - 1),
                          }))
                        }
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-[#111111] shadow-sm disabled:opacity-35"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="font-mono w-6 text-center text-sm font-bold tabular-nums">
                        {qty}
                      </span>
                      <button
                        type="button"
                        aria-label={`Ajouter ${item.name}`}
                        onClick={() =>
                          setPosQuantities((prev) => ({
                            ...prev,
                            [item.id]: (prev[item.id] ?? 0) + 1,
                          }))
                        }
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-[#111111] text-white"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-4 border-t border-[#F0F0F0] pt-3.5">
              <input
                type="text"
                value={posNote}
                onChange={(e) => setPosNote(e.target.value)}
                maxLength={140}
                placeholder="Instruction cuisine facultative (ex. sans piment, bien cuit)…"
                className="w-full rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] px-3 py-2 text-xs focus:border-[#111111] focus:outline-none"
              />
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs text-[#6B6B6B]">
                    {posSelectedLines.reduce((s, l) => s + l.qty, 0)} article(s) · Estimé serveur
                  </p>
                  <p className="font-mono text-lg font-extrabold tabular-nums text-[#111111]">
                    {formatXAF(posEstimatedTotal)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={posSubmitting || !posTableId || posSelectedLines.length === 0}
                  onClick={handleSubmitPos}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#111111] px-6 text-xs font-semibold text-white hover:bg-[#27272A] disabled:opacity-45"
                >
                  <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                  <span>{posSubmitting ? 'Envoi…' : 'Envoyer sur l’addition centrale'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
