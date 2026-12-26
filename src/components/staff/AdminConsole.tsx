import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Bell,
  CheckCheck,
  CheckCircle2,
  Circle,
  Copy,
  Download,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { formatXAF } from '../../shared/domain';
import type {
  AppNotification,
  AuditLog,
  DiningZone,
  Ingredient,
  InventoryMovement,
  KitchenStation,
  MenuCategory,
  MenuItem,
  PublicStaffMember,
  QRCodeRecord,
  Restaurant,
  WaiterAssignment,
} from '../../shared/types';
import type { DashboardPayload, EnrichedTable } from '../../utils/api';
import { QRCodeDisplay } from '../ui/Primitives';

type AdminTab =
  | 'overview'
  | 'menu'
  | 'tables'
  | 'stock'
  | 'team'
  | 'settings'
  | 'audit';

interface AdminConsoleProps {
  restaurantId: string;
  staffToken: string;
  dashboard: DashboardPayload | null;
  categories: MenuCategory[];
  menuItems: MenuItem[];
  stations: KitchenStation[];
  zones: DiningZone[];
  tables: EnrichedTable[];
  qrHistory: QRCodeRecord[];
  ingredients: Ingredient[];
  finishedStock: {
    id: string;
    name: string;
    availability: string;
    trackFinishedStock: boolean;
    finishedStockPhysical: number;
    finishedStockReserved: number;
    available: number;
    lowStockThreshold: number;
  }[];
  movements: InventoryMovement[];
  staffList: PublicStaffMember[];
  auditLogs: AuditLog[];
  assignments?: WaiterAssignment[];
  notifications?: AppNotification[];
  onAssignWaiter?: (body: {
    userId: string;
    tableId: string;
    serviceDate: string;
    serviceLabel: string;
  }) => Promise<void>;
  onMarkNotificationRead?: (nid: string) => Promise<void>;
  onMarkAllNotificationsRead?: () => Promise<void>;
  onCreateMenuItem: (body: Record<string, unknown>) => Promise<void>;
  onUpdateMenuItem: (itemId: string, body: Record<string, unknown>) => Promise<void>;
  onCreateTable: (body: { label: string; capacity: number; zoneId: string }) => Promise<void>;
  onRotateQr: (tableId: string, reason: string) => Promise<void>;
  onRevokeQr: (tableId: string, reason: string) => Promise<void>;
  onAdjustStock: (body: {
    targetType: 'ingredient' | 'menu_item';
    targetId: string;
    deltaQty: number;
    type: string;
    reason: string;
  }) => Promise<void>;
  onUpdateStaff: (staffId: string, body: Record<string, unknown>) => Promise<void>;
  onUpdateSettings: (body: Record<string, unknown>) => Promise<void>;
  onRefresh: () => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

const ROLE_LABEL: Record<string, string> = {
  super_admin: 'Super Admin',
  owner: 'Propriétaire',
  restaurant_admin: 'Admin restaurant',
  manager: 'Gestionnaire',
  waiter: 'Serveur',
  kitchen: 'Cuisine',
  cashier: 'Caissier',
};

const MOVEMENT_LABEL: Record<string, string> = {
  purchase: 'Achat',
  entry: 'Entrée',
  consumption: 'Consommation',
  loss: 'Perte',
  breakage: 'Casse',
  correction: 'Correction',
  inventory: 'Inventaire',
  reservation: 'Réservation',
  release: 'Libération',
};

export function AdminConsole({
  restaurantId,
  staffToken,
  dashboard,
  categories,
  menuItems,
  stations,
  zones,
  tables,
  qrHistory,
  ingredients,
  finishedStock,
  movements,
  staffList,
  auditLogs,
  assignments = [],
  notifications = [],
  onAssignWaiter,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onCreateMenuItem,
  onUpdateMenuItem,
  onCreateTable,
  onRotateQr,
  onRevokeQr,
  onAdjustStock,
  onUpdateStaff,
  onUpdateSettings,
  onRefresh,
  onNotify,
}: AdminConsoleProps) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [editingPriceVal, setEditingPriceVal] = useState('');
  const [showAddDish, setShowAddDish] = useState(false);
  const [newDish, setNewDish] = useState({
    name: '',
    description: '',
    priceXaf: '',
    categoryId: categories[0]?.id ?? '',
    stationId: stations[0]?.id ?? '',
    prepTimeMin: '15',
    prepTimeMax: '20',
  });

  const [showAddTable, setShowAddTable] = useState(false);
  const [newTable, setNewTable] = useState({
    label: '',
    capacity: '4',
    zoneId: zones[0]?.id ?? '',
  });
  const [qrReasonModal, setQrReasonModal] = useState<{
    mode: 'rotate' | 'revoke';
    tableId: string;
    tableLabel: string;
  } | null>(null);
  const [qrReason, setQrReason] = useState('');

  const [stockForm, setStockForm] = useState({
    targetType: 'ingredient' as 'ingredient' | 'menu_item',
    targetId: '',
    deltaQty: '',
    type: 'entry',
    reason: '',
  });

  const waiterStaff = useMemo(
    () => staffList.filter((s) => s.active && (s.role === 'waiter' || s.role === 'manager' || s.role === 'restaurant_admin')),
    [staffList]
  );

  const [assignForm, setAssignForm] = useState({
    userId: '',
    tableId: '',
    serviceDate: new Date().toISOString().slice(0, 10),
    serviceLabel: 'Déjeuner',
  });

  const restaurant: Restaurant | undefined = dashboard?.restaurant;
  const [settingsForm, setSettingsForm] = useState({
    validationMode: restaurant?.settings.validationMode ?? 'auto',
    sessionOpenMode: restaurant?.settings.sessionOpenMode ?? 'auto_on_order',
    allowSharedCart: restaurant?.settings.allowSharedCart ?? true,
    taxRatePercent: String(((restaurant?.settings.taxRateBps ?? 0) / 100)),
    soundAlertsEnabled: restaurant?.settings.soundAlertsEnabled ?? true,
    prepAlertMinutes: String(restaurant?.settings.prepAlertMinutes ?? 15),
    consumeStockOn: restaurant?.settings.consumeStockOn ?? 'in_preparation',
  });

  React.useEffect(() => {
    if (restaurant) {
      setSettingsForm({
        validationMode: restaurant.settings.validationMode,
        sessionOpenMode: restaurant.settings.sessionOpenMode,
        allowSharedCart: restaurant.settings.allowSharedCart,
        taxRatePercent: String((restaurant.settings.taxRateBps ?? 0) / 100),
        soundAlertsEnabled: restaurant.settings.soundAlertsEnabled,
        prepAlertMinutes: String(restaurant.settings.prepAlertMinutes),
        consumeStockOn: restaurant.settings.consumeStockOn,
      });
    }
  }, [restaurant]);

  const effectiveTargetId = useMemo(() => {
    if (stockForm.targetId) return stockForm.targetId;
    if (stockForm.targetType === 'ingredient') return ingredients[0]?.id ?? '';
    return finishedStock[0]?.id ?? '';
  }, [stockForm.targetId, stockForm.targetType, ingredients, finishedStock]);

  const handleExportCsv = async () => {
    try {
      const res = await fetch(`/api/restaurants/${restaurantId}/export/sales.csv`, {
        headers: { Authorization: `Bearer ${staffToken}` },
      });
      if (!res.ok) throw new Error('Export CSV refusé.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ventes-${restaurantId}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify('success', 'Export CSV des ventes téléchargé.');
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erreur export CSV');
    }
  };

  const handleCreateDishSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const price = Number(newDish.priceXaf);
    if (!newDish.name.trim() || !Number.isInteger(price) || price <= 0) {
      onNotify('error', 'Veuillez saisir un nom et un prix entier XAF valide.');
      return;
    }
    await onCreateMenuItem({
      name: newDish.name.trim(),
      description: newDish.description.trim(),
      priceXaf: price,
      categoryId: newDish.categoryId || categories[0]?.id,
      stationId: newDish.stationId || stations[0]?.id,
      prepTimeMin: Number(newDish.prepTimeMin) || 15,
      prepTimeMax: Number(newDish.prepTimeMax) || 20,
    });
    setNewDish({
      name: '',
      description: '',
      priceXaf: '',
      categoryId: categories[0]?.id ?? '',
      stationId: stations[0]?.id ?? '',
      prepTimeMin: '15',
      prepTimeMax: '20',
    });
    setShowAddDish(false);
  };

  const handleCreateTableSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTable.label.trim()) return;
    await onCreateTable({
      label: newTable.label.trim(),
      capacity: Math.max(1, Number(newTable.capacity) || 4),
      zoneId: newTable.zoneId || zones[0]?.id,
    });
    setNewTable({ label: '', capacity: '4', zoneId: zones[0]?.id ?? '' });
    setShowAddTable(false);
  };

  const handleConfirmQrAction = async () => {
    if (!qrReasonModal) return;
    if (!qrReason.trim()) {
      onNotify('error', 'Le motif est obligatoire.');
      return;
    }
    if (qrReasonModal.mode === 'rotate') {
      await onRotateQr(qrReasonModal.tableId, qrReason.trim());
    } else {
      await onRevokeQr(qrReasonModal.tableId, qrReason.trim());
    }
    setQrReasonModal(null);
    setQrReason('');
  };

  const handleStockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const delta = Number(stockForm.deltaQty);
    if (!effectiveTargetId || !Number.isFinite(delta) || delta === 0 || !stockForm.reason.trim()) {
      onNotify('error', 'Cible, quantité non nulle et motif requis.');
      return;
    }
    await onAdjustStock({
      targetType: stockForm.targetType,
      targetId: effectiveTargetId,
      deltaQty: delta,
      type: stockForm.type,
      reason: stockForm.reason.trim(),
    });
    setStockForm((prev) => ({ ...prev, deltaQty: '', reason: '' }));
  };

  const tabs: { id: AdminTab; label: string }[] = [
    { id: 'overview', label: 'Vue d’ensemble' },
    { id: 'menu', label: 'Menu & Prix' },
    { id: 'tables', label: 'Tables & QR' },
    { id: 'stock', label: 'Stocks' },
    { id: 'team', label: 'Équipe & Droits' },
    { id: 'settings', label: 'Paramètres' },
    { id: 'audit', label: 'Audit' },
  ];

  const kpis = dashboard?.kpis;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="min-h-[calc(100vh-44px)] bg-[#F6F6F6] text-[#111111]">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-black/8 pb-4">
          <div>
            <p className="text-xs font-medium text-[#6B6B6B]">Console administrateur · Devise XAF</p>
            <h1 className="mt-1 font-display text-2xl font-extrabold tracking-tight text-[#111111]">
              {restaurant?.name ?? 'Administration restaurant'}
            </h1>
          </div>
          <div className="flex items-center gap-2 print-hide">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-black/10 bg-white px-3.5 text-sm font-semibold text-[#111111] transition hover:bg-black/[0.03] whitespace-nowrap"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#111111] px-3.5 text-sm font-semibold text-white transition hover:bg-black/85 whitespace-nowrap"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Actualiser</span>
            </button>
          </div>
        </div>

        <nav className="no-scrollbar mt-4 flex gap-1.5 overflow-x-auto pb-1 print-hide" aria-label="Sections administration">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`h-10 shrink-0 rounded-xl px-4 text-sm font-semibold transition whitespace-nowrap ${
                tab === t.id
                  ? 'bg-[#111111] text-white'
                  : 'bg-white text-[#52525B] hover:bg-black/[0.04] hover:text-[#111111]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        {/* OVERVIEW */}
        {tab === 'overview' && kpis && (
          <div className="mt-6 space-y-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-2xl bg-white p-5 shadow-[0_2px_10px_rgba(17,17,17,0.03)]">
                <p className="text-xs font-medium text-[#6B6B6B]">CA Commandé</p>
                <p className="mt-2 font-display text-2xl font-extrabold tabular-nums text-[#111111]">
                  {formatXAF(kpis.orderedXaf)}
                </p>
                <p className="mt-1 text-xs text-[#6B6B6B]">{kpis.totalOrders} commandes validées ou en cours</p>
              </div>
              <div className="rounded-2xl bg-white p-5 shadow-[0_2px_10px_rgba(17,17,17,0.03)]">
                <p className="text-xs font-medium text-[#6B6B6B]">CA Facturé</p>
                <p className="mt-2 font-display text-2xl font-extrabold tabular-nums text-[#111111]">
                  {formatXAF(kpis.invoicedXaf)}
                </p>
                <p className="mt-1 text-xs text-[#6B6B6B]">Factures immuables émises</p>
              </div>
              <div className="rounded-2xl bg-white p-5 shadow-[0_2px_10px_rgba(17,17,17,0.03)]">
                <p className="text-xs font-medium text-[#15803D]">CA Encaissé (net)</p>
                <p className="mt-2 font-display text-2xl font-extrabold tabular-nums text-[#15803D]">
                  {formatXAF(kpis.collectedXaf)}
                </p>
                <p className="mt-1 text-xs text-[#6B6B6B]">Hors remboursements ({formatXAF(kpis.refundsXaf)})</p>
              </div>
              <div className="rounded-2xl bg-white p-5 shadow-[0_2px_10px_rgba(17,17,17,0.03)]">
                <p className="text-xs font-medium text-[#C2410C]">Soldes ouverts</p>
                <p className="mt-2 font-display text-2xl font-extrabold tabular-nums text-[#C2410C]">
                  {formatXAF(kpis.openBalanceXaf)}
                </p>
                <p className="mt-1 text-xs text-[#6B6B6B]">{kpis.activeTablesCount} tables actives</p>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="flex items-center justify-between rounded-xl bg-white px-4 py-3 text-sm">
                <span className="text-[#6B6B6B]">En attente validation</span>
                <span className="font-bold tabular-nums text-[#B45309]">{kpis.pendingValidationCount}</span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-white px-4 py-3 text-sm">
                <span className="text-[#6B6B6B]">Demandes clients ouvertes</span>
                <span className="font-bold tabular-nums text-[#111111]">{kpis.openRequestsCount}</span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-white px-4 py-3 text-sm">
                <span className="text-[#6B6B6B]">Alertes stock bas</span>
                <span className="font-bold tabular-nums text-[#B91C1C]">{kpis.lowStockCount}</span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-white px-4 py-3 text-sm">
                <span className="text-[#6B6B6B]">Commandes annulées</span>
                <span className="font-bold tabular-nums text-[#52525B]">{kpis.cancelledCount}</span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-white px-4 py-3 text-sm">
                <span className="text-[#6B6B6B]">Durée moy. session</span>
                <span className="font-bold tabular-nums text-[#111111]">{kpis.avgSessionDurationMin ?? 0} min</span>
              </div>
            </div>

            <div className="grid gap-5 lg:grid-cols-3">
              <div className="rounded-2xl bg-white p-5 lg:col-span-2">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h2 className="font-display text-base font-bold">Ventes par catégorie</h2>
                    <p className="text-xs text-[#6B6B6B]">Montants commandés en XAF</p>
                  </div>
                </div>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={dashboard.salesByCategory} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E5E5E5" vertical={false} />
                      <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#52525B' }} axisLine={false} tickLine={false} />
                      <YAxis
                        tick={{ fontSize: 11, fill: '#6B6B6B' }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v) => `${Math.round(v / 1000)}k`}
                      />
                      <Tooltip
                        formatter={(value) => [formatXAF(Number(value ?? 0)), 'Chiffre d’affaires']}
                        contentStyle={{
                          borderRadius: '12px',
                          border: '1px solid #EAEAEA',
                          fontSize: '12px',
                        }}
                      />
                      <Bar dataKey="revenueXaf" fill="#F25F18" radius={[8, 8, 0, 0]} maxBarSize={48} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="space-y-5">
                <div className="rounded-2xl bg-white p-5">
                  <h2 className="font-display text-base font-bold">Encaissements par moyen</h2>
                  <div className="mt-4 space-y-3">
                    {dashboard.paymentBreakdown.length === 0 ? (
                      <p className="text-sm text-[#6B6B6B]">Aucun paiement enregistré.</p>
                    ) : (
                      dashboard.paymentBreakdown.map((p) => (
                        <div key={p.method} className="flex items-center justify-between text-sm">
                          <span className="text-[#52525B]">{p.method}</span>
                          <span className="font-bold tabular-nums">{formatXAF(p.amountXaf)}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-2xl bg-white p-5">
                  <h2 className="font-display text-base font-bold">Plats les plus commandés</h2>
                  <div className="mt-3 divide-y divide-black/5">
                    {dashboard.topItems.slice(0, 5).map((item) => (
                      <div key={item.name} className="flex items-center justify-between py-2.5 text-sm">
                        <div className="min-w-0 pr-2">
                          <p className="truncate font-medium text-[#111111]">{item.name}</p>
                          <p className="text-xs text-[#6B6B6B]">{item.qty} portion{item.qty > 1 ? 's' : ''}</p>
                        </div>
                        <span className="shrink-0 font-semibold tabular-nums">{formatXAF(item.revenueXaf)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* V2: Setup Readiness Wizard (8 checks) + Peak Hours + Notifications */}
            <div className="grid gap-5 lg:grid-cols-2">
              {dashboard.readiness && (
                <div className="rounded-2xl bg-white p-5 shadow-[0_2px_10px_rgba(17,17,17,0.03)]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-base font-bold">Configuration guidée</h2>
                      <p className="text-xs text-[#6B6B6B]">
                        Prérequis avant ouverture opérationnelle
                      </p>
                    </div>
                    <span
                      className={`rounded-md px-2.5 py-1 font-mono text-xs font-bold tabular-nums ${
                        dashboard.readiness.ready
                          ? 'bg-[#ECFDF5] text-[#15803D]'
                          : 'bg-[#FFFBEB] text-[#B45309]'
                      }`}
                    >
                      {dashboard.readiness.score}/{dashboard.readiness.total} · {dashboard.readiness.ready ? 'Prêt' : 'À compléter'}
                    </span>
                  </div>
                  <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#F4F4F5]">
                    <div
                      className={`h-full rounded-full transition-all ${
                        dashboard.readiness.ready ? 'bg-[#15803D]' : 'bg-[#F25F18]'
                      }`}
                      style={{
                        width: `${Math.round(
                          (dashboard.readiness.score / Math.max(1, dashboard.readiness.total)) * 100
                        )}%`,
                      }}
                    />
                  </div>
                  <ul className="mt-4 divide-y divide-black/5">
                    {dashboard.readiness.checks.map((chk) => {
                      const targetTab: AdminTab =
                        chk.key === 'identity' || chk.key === 'hours'
                          ? 'settings'
                          : chk.key === 'tables' || chk.key === 'qr'
                          ? 'tables'
                          : chk.key === 'staff'
                          ? 'team'
                          : 'menu';
                      return (
                        <li key={chk.key} className="flex items-center justify-between gap-3 py-2.5">
                          <div className="flex min-w-0 items-start gap-2.5">
                            {chk.done ? (
                              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />
                            ) : (
                              <Circle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" aria-hidden="true" />
                            )}
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-[#111111]">
                                {chk.label}
                                {typeof chk.count === 'number' ? ` (${chk.count})` : ''}
                              </p>
                              <p className="text-xs text-[#6B6B6B]">{chk.description}</p>
                            </div>
                          </div>
                          {!chk.done && (
                            <button
                              type="button"
                              onClick={() => setTab(targetTab)}
                              className="shrink-0 rounded-lg border border-black/10 px-2.5 py-1 text-xs font-semibold text-[#111111] hover:bg-black/[0.04] whitespace-nowrap"
                            >
                              Configurer
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <div className="space-y-5">
                {dashboard.peakHours && (
                  <div className="rounded-2xl bg-white p-5 shadow-[0_2px_10px_rgba(17,17,17,0.03)]">
                    <h2 className="font-display text-base font-bold">Heures de pointe</h2>
                    <p className="text-xs text-[#6B6B6B]">Volume de commandes par tranche horaire</p>
                    <div className="mt-4 h-52 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={dashboard.peakHours} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E5E5E5" vertical={false} />
                          <XAxis dataKey="hour" tick={{ fontSize: 11, fill: '#52525B' }} axisLine={false} tickLine={false} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#6B6B6B' }} axisLine={false} tickLine={false} />
                          <Tooltip
                            formatter={(value, name) =>
                              name === 'ordersCount'
                                ? [String(value ?? 0), 'Commandes']
                                : [formatXAF(Number(value ?? 0)), 'CA']
                            }
                            contentStyle={{ borderRadius: '12px', border: '1px solid #EAEAEA', fontSize: '12px' }}
                          />
                          <Bar dataKey="ordersCount" fill="#111111" radius={[6, 6, 0, 0]} maxBarSize={36} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}

                {notifications.length > 0 && (
                  <div className="rounded-2xl bg-white p-5 shadow-[0_2px_10px_rgba(17,17,17,0.03)]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Bell className="h-4 w-4 text-[#F25F18]" aria-hidden="true" />
                        <h2 className="font-display text-base font-bold">Notifications récentes</h2>
                      </div>
                      {onMarkAllNotificationsRead && (
                        <button
                          type="button"
                          onClick={onMarkAllNotificationsRead}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#52525B] hover:text-[#111111]"
                        >
                          <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Tout lire</span>
                        </button>
                      )}
                    </div>
                    <div className="mt-3 max-h-56 divide-y divide-black/5 overflow-y-auto">
                      {notifications.slice(0, 8).map((n) => (
                        <div key={n.id} className="flex items-start justify-between gap-2 py-2.5 text-xs">
                          <div className="min-w-0">
                            <p className="font-semibold text-[#111111]">{n.title}</p>
                            <p className="mt-0.5 text-[#6B6B6B]">{n.message}</p>
                          </div>
                          {onMarkNotificationRead && (
                            <button
                              type="button"
                              onClick={() => onMarkNotificationRead(n.id)}
                              className="shrink-0 rounded-md border border-black/10 px-2 py-1 text-[11px] font-medium text-[#52525B] hover:bg-black/[0.03]"
                            >
                              Lu
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* MENU */}
        {tab === 'menu' && (
          <div className="mt-6 space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm text-[#6B6B6B]">{menuItems.length} articles dans la carte</p>
              <button
                type="button"
                onClick={() => setShowAddDish(true)}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#F25F18] px-4 text-sm font-semibold text-white transition hover:bg-[#DC4F0F]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Ajouter un plat</span>
              </button>
            </div>

            <div className="overflow-x-auto rounded-2xl bg-white shadow-[0_2px_10px_rgba(17,17,17,0.03)]">
              <table className="w-full min-w-[680px] text-left text-sm">
                <thead className="border-b border-black/6 text-xs font-semibold text-[#6B6B6B]">
                  <tr>
                    <th className="px-5 py-3.5">Plat</th>
                    <th className="px-4 py-3.5">Catégorie</th>
                    <th className="px-4 py-3.5">Station</th>
                    <th className="px-4 py-3.5 text-right">Prix (XAF)</th>
                    <th className="px-4 py-3.5">Disponibilité</th>
                    <th className="px-5 py-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5">
                  {menuItems.map((item) => {
                    const cat = categories.find((c) => c.id === item.categoryId);
                    const st = stations.find((s) => s.id === item.stationId);
                    const isEditing = editingPriceId === item.id;
                    return (
                      <tr key={item.id} className="hover:bg-black/[0.015]">
                        <td className="px-5 py-3.5">
                          <p className="font-semibold text-[#111111]">{item.name}</p>
                          <p className="line-clamp-1 text-xs text-[#6B6B6B]">{item.description}</p>
                        </td>
                        <td className="px-4 py-3.5 text-[#52525B]">{cat?.name ?? '—'}</td>
                        <td className="px-4 py-3.5 text-[#52525B]">{st?.name ?? '—'}</td>
                        <td className="px-4 py-3.5 text-right tabular-nums">
                          {isEditing ? (
                            <div className="inline-flex items-center gap-1">
                              <input
                                type="number"
                                min={100}
                                step={100}
                                value={editingPriceVal}
                                onChange={(e) => setEditingPriceVal(e.target.value)}
                                className="h-8 w-24 rounded-lg border border-black/15 px-2 text-right text-sm font-semibold tabular-nums"
                              />
                              <button
                                type="button"
                                onClick={async () => {
                                  const nextPrice = Number(editingPriceVal);
                                  if (!Number.isInteger(nextPrice) || nextPrice <= 0) {
                                    onNotify('error', 'Prix entier XAF requis.');
                                    return;
                                  }
                                  await onUpdateMenuItem(item.id, { priceXaf: nextPrice });
                                  setEditingPriceId(null);
                                }}
                                className="h-8 rounded-lg bg-[#111111] px-2.5 text-xs font-semibold text-white"
                              >
                                OK
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingPriceId(item.id);
                                setEditingPriceVal(String(item.priceXaf));
                              }}
                              className="font-bold text-[#111111] underline-offset-4 hover:underline"
                              title="Cliquer pour modifier le prix"
                            >
                              {formatXAF(item.priceXaf)}
                            </button>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`text-xs font-semibold ${
                              item.availability === 'available'
                                ? 'text-[#15803D]'
                                : 'text-[#B91C1C]'
                            }`}
                          >
                            {item.availability === 'available' ? 'Disponible' : 'Épuisé'}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateMenuItem(item.id, {
                                availability: item.availability === 'available' ? 'out_of_stock' : 'available',
                              })
                            }
                            className="h-8 rounded-lg border border-black/10 px-3 text-xs font-semibold text-[#111111] transition hover:bg-black/[0.04]"
                          >
                            {item.availability === 'available' ? 'Marquer épuisé' : 'Remettre en carte'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TABLES & QR */}
        {tab === 'tables' && (
          <div className="mt-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-[#6B6B6B]">
                Jetons aléatoires révocables · Aucune donnée privée exposée par le QR code
              </p>
              <div className="flex items-center gap-2 print-hide">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-black/10 bg-white px-3.5 text-sm font-semibold text-[#111111]"
                >
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  <span>Imprimer les QR</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddTable(true)}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#111111] px-4 text-sm font-semibold text-white"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Nouvelle table</span>
                </button>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {tables.map((t) => {
                const zone = zones.find((z) => z.id === t.zoneId);
                const qrUrl = t.activeQrToken ? `${origin}/?qr=${t.activeQrToken}` : '';
                return (
                  <div key={t.id} className="flex flex-col rounded-2xl bg-white p-5 shadow-[0_2px_10px_rgba(17,17,17,0.03)]">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="font-display text-lg font-extrabold text-[#111111]">
                          Table {t.label}
                        </p>
                        <p className="text-xs text-[#6B6B6B]">
                          {zone?.name ?? 'Salle'} · {t.capacity} places
                        </p>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          t.activeQrToken ? 'text-[#15803D]' : 'text-[#B91C1C]'
                        }`}
                      >
                        {t.activeQrToken ? 'QR actif' : 'QR révoqué'}
                      </span>
                    </div>

                    <div className="my-4 flex flex-col items-center justify-center rounded-xl bg-[#F8F8F7] py-4">
                      {t.activeQrToken ? (
                        <>
                          <QRCodeDisplay value={qrUrl} size={136} label={`QR Table ${t.label}`} />
                          <p className="mt-2 font-mono text-[11px] text-[#6B6B6B]">
                            {t.activeQrToken.slice(0, 14)}…
                          </p>
                        </>
                      ) : (
                        <div className="flex h-[156px] flex-col items-center justify-center text-xs text-[#6B6B6B]">
                          <QrCode className="mb-2 h-8 w-8 opacity-40" aria-hidden="true" />
                          <span>Aucun QR actif</span>
                        </div>
                      )}
                    </div>

                    <div className="mt-auto flex flex-wrap gap-2 print-hide">
                      {t.activeQrToken && (
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard?.writeText(qrUrl).catch(() => {});
                            onNotify('info', `Lien QR de la table ${t.label} copié.`);
                          }}
                          className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-black/10 px-2.5 text-xs font-semibold hover:bg-black/[0.03]"
                        >
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Copier lien</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setQrReasonModal({ mode: 'rotate', tableId: t.id, tableLabel: t.label });
                          setQrReason('');
                        }}
                        className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#111111] px-2.5 text-xs font-semibold text-white hover:bg-black/85"
                      >
                        <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Remplacer</span>
                      </button>
                      {t.activeQrToken && (
                        <button
                          type="button"
                          onClick={() => {
                            setQrReasonModal({ mode: 'revoke', tableId: t.id, tableLabel: t.label });
                            setQrReason('');
                          }}
                          className="inline-flex h-9 items-center justify-center rounded-lg border border-[#B91C1C]/30 px-2.5 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2]"
                          title="Révoquer le QR"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="rounded-2xl bg-white p-5 print-hide">
              <h2 className="font-display text-base font-bold">Historique des remplacements QR</h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[540px] text-left text-xs">
                  <thead className="border-b border-black/6 text-[#6B6B6B]">
                    <tr>
                      <th className="py-2 pr-3">Jeton</th>
                      <th className="py-2 pr-3">Table</th>
                      <th className="py-2 pr-3">Statut</th>
                      <th className="py-2 pr-3">Motif</th>
                      <th className="py-2">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/5">
                    {qrHistory.slice(0, 12).map((q) => {
                      const tbl = tables.find((t) => t.id === q.tableId);
                      return (
                        <tr key={q.id}>
                          <td className="py-2 pr-3 font-mono text-[#52525B]">{q.token.slice(0, 16)}…</td>
                          <td className="py-2 pr-3 font-medium">Table {tbl?.label ?? q.tableId}</td>
                          <td className="py-2 pr-3">
                            <span className={q.active ? 'font-semibold text-[#15803D]' : 'text-[#B91C1C]'}>
                              {q.active ? 'Actif' : 'Révoqué'}
                            </span>
                          </td>
                          <td className="py-2 pr-3 text-[#6B6B6B]">{q.revokeReason ?? 'Émission initiale'}</td>
                          <td className="py-2 text-[#6B6B6B] tabular-nums">
                            {new Date(q.createdAt).toLocaleString('fr-FR', {
                              day: '2-digit',
                              month: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* STOCK */}
        {tab === 'stock' && (
          <div className="mt-6 grid gap-6 lg:grid-cols-3">
            <div className="space-y-6 lg:col-span-2">
              <div className="rounded-2xl bg-white p-5">
                <h2 className="font-display text-base font-bold">Stock ingrédients (niveau 2)</h2>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[520px] text-left text-sm">
                    <thead className="border-b border-black/6 text-xs text-[#6B6B6B]">
                      <tr>
                        <th className="py-2.5 pr-3">Ingrédient</th>
                        <th className="py-2.5 pr-3 text-right">Physique</th>
                        <th className="py-2.5 pr-3 text-right">Réservé</th>
                        <th className="py-2.5 pr-3 text-right">Disponible</th>
                        <th className="py-2.5 text-right">Seuil bas</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/5 tabular-nums">
                      {ingredients.map((ing) => {
                        const avail = Number((ing.physicalQty - ing.reservedQty).toFixed(2));
                        const low = avail <= ing.lowStockThreshold;
                        return (
                          <tr key={ing.id}>
                            <td className="py-2.5 pr-3 font-medium text-[#111111]">{ing.name}</td>
                            <td className="py-2.5 pr-3 text-right">{ing.physicalQty} {ing.unit}</td>
                            <td className="py-2.5 pr-3 text-right text-[#6B6B6B]">{ing.reservedQty} {ing.unit}</td>
                            <td className={`py-2.5 pr-3 text-right font-bold ${low ? 'text-[#B91C1C]' : 'text-[#15803D]'}`}>
                              {avail} {ing.unit} {low ? '· Bas' : ''}
                            </td>
                            <td className="py-2.5 text-right text-[#6B6B6B]">{ing.lowStockThreshold} {ing.unit}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-2xl bg-white p-5">
                <h2 className="font-display text-base font-bold">Stock portions finies (niveau 1)</h2>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[480px] text-left text-sm">
                    <thead className="border-b border-black/6 text-xs text-[#6B6B6B]">
                      <tr>
                        <th className="py-2.5 pr-3">Plat suivi</th>
                        <th className="py-2.5 pr-3 text-right">Physique</th>
                        <th className="py-2.5 pr-3 text-right">Réservé</th>
                        <th className="py-2.5 text-right">Disponible</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/5 tabular-nums">
                      {finishedStock.filter((f) => f.trackFinishedStock).map((f) => (
                        <tr key={f.id}>
                          <td className="py-2.5 pr-3 font-medium text-[#111111]">{f.name}</td>
                          <td className="py-2.5 pr-3 text-right">{f.finishedStockPhysical}</td>
                          <td className="py-2.5 pr-3 text-right text-[#6B6B6B]">{f.finishedStockReserved}</td>
                          <td className={`py-2.5 text-right font-bold ${f.available <= f.lowStockThreshold ? 'text-[#B91C1C]' : 'text-[#15803D]'}`}>
                            {f.available} {f.available <= f.lowStockThreshold ? '· Alerte' : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="space-y-5">
              <form onSubmit={handleStockSubmit} className="rounded-2xl bg-white p-5">
                <h2 className="font-display text-base font-bold">Mouvement de stock</h2>
                <p className="mt-1 text-xs text-[#6B6B6B]">Chaque correction est horodatée et justifiée.</p>
                <div className="mt-4 space-y-3">
                  <div>
                    <label className="text-xs font-semibold text-[#52525B]">Niveau</label>
                    <select
                      value={stockForm.targetType}
                      onChange={(e) =>
                        setStockForm({
                          ...stockForm,
                          targetType: e.target.value as 'ingredient' | 'menu_item',
                          targetId: '',
                        })
                      }
                      className="mt-1 h-10 w-full rounded-xl border border-black/10 bg-white px-3 text-sm"
                    >
                      <option value="ingredient">Ingrédient</option>
                      <option value="menu_item">Produit fini (portions)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#52525B]">Article</label>
                    <select
                      value={effectiveTargetId}
                      onChange={(e) => setStockForm({ ...stockForm, targetId: e.target.value })}
                      className="mt-1 h-10 w-full rounded-xl border border-black/10 bg-white px-3 text-sm"
                    >
                      {stockForm.targetType === 'ingredient'
                        ? ingredients.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name} ({i.unit})
                            </option>
                          ))
                        : finishedStock.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-xs font-semibold text-[#52525B]">Type</label>
                      <select
                        value={stockForm.type}
                        onChange={(e) => setStockForm({ ...stockForm, type: e.target.value })}
                        className="mt-1 h-10 w-full rounded-xl border border-black/10 bg-white px-2.5 text-sm"
                      >
                        <option value="entry">Entrée</option>
                        <option value="purchase">Achat</option>
                        <option value="loss">Perte</option>
                        <option value="breakage">Casse</option>
                        <option value="correction">Correction</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-[#52525B]">Quantité (+/-)</label>
                      <input
                        type="number"
                        step="0.5"
                        placeholder="+10 ou -2"
                        value={stockForm.deltaQty}
                        onChange={(e) => setStockForm({ ...stockForm, deltaQty: e.target.value })}
                        className="mt-1 h-10 w-full rounded-xl border border-black/10 px-3 text-sm tabular-nums"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#52525B]">Motif obligatoire</label>
                    <input
                      type="text"
                      placeholder="Livraison marché, inventaire soir…"
                      value={stockForm.reason}
                      onChange={(e) => setStockForm({ ...stockForm, reason: e.target.value })}
                      className="mt-1 h-10 w-full rounded-xl border border-black/10 px-3 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    className="h-10 w-full rounded-xl bg-[#111111] text-sm font-semibold text-white hover:bg-black/85"
                  >
                    Enregistrer le mouvement
                  </button>
                </div>
              </form>

              <div className="rounded-2xl bg-white p-5">
                <h3 className="font-display text-sm font-bold">Derniers mouvements</h3>
                <div className="mt-3 max-h-64 space-y-2.5 overflow-y-auto text-xs">
                  {movements.slice(0, 12).map((m) => (
                    <div key={m.id} className="border-b border-black/5 pb-2 last:border-0">
                      <div className="flex items-center justify-between font-semibold">
                        <span>{m.targetName}</span>
                        <span className={`tabular-nums ${m.deltaQty >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'}`}>
                          {m.deltaQty >= 0 ? '+' : ''}
                          {m.deltaQty} {m.unit}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[#6B6B6B]">
                        {MOVEMENT_LABEL[m.type] ?? m.type} · {m.reason}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TEAM */}
        {tab === 'team' && (
          <div className="mt-6 space-y-6">
            <div className="overflow-x-auto rounded-2xl bg-white shadow-[0_2px_10px_rgba(17,17,17,0.03)]">
              <table className="w-full min-w-[680px] text-left text-sm">
                <thead className="border-b border-black/6 text-xs text-[#6B6B6B]">
                  <tr>
                    <th className="px-5 py-3.5">Employé</th>
                    <th className="px-4 py-3.5">Rôle</th>
                    <th className="px-4 py-3.5">Permissions clés</th>
                    <th className="px-4 py-3.5">Statut</th>
                    <th className="px-5 py-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5">
                  {staffList.map((member) => (
                    <tr key={member.id}>
                      <td className="px-5 py-3.5">
                        <p className="font-semibold text-[#111111]">{member.name}</p>
                        <p className="text-xs text-[#6B6B6B]">{member.email}</p>
                      </td>
                      <td className="px-4 py-3.5 font-medium text-[#111111]">
                        {ROLE_LABEL[member.role] ?? member.role}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-[#52525B]">
                        {member.permissions.slice(0, 4).join(' · ')}
                        {member.permissions.length > 4 ? ` (+${member.permissions.length - 4})` : ''}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className={`text-xs font-semibold ${member.active ? 'text-[#15803D]' : 'text-[#B91C1C]'}`}>
                          {member.active ? 'Actif' : 'Désactivé'}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => onUpdateStaff(member.id, { active: !member.active })}
                          className="h-8 rounded-lg border border-black/10 px-3 text-xs font-semibold hover:bg-black/[0.04]"
                        >
                          {member.active ? 'Désactiver' : 'Réactiver'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Waiter Service Assignments */}
            <div className="rounded-2xl bg-white p-5 shadow-[0_2px_10px_rgba(17,17,17,0.03)]">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#F25F18]" aria-hidden="true" />
                <h2 className="font-display text-base font-bold">Affectations par service &amp; date</h2>
              </div>
              <p className="mt-1 text-xs text-[#6B6B6B]">
                Attribue une table à un serveur pour un service précis. Les remplacements sont tracés dans l’audit.
              </p>

              {onAssignWaiter && waiterStaff.length > 0 && tables.length > 0 && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const userId = assignForm.userId || waiterStaff[0]?.id;
                    const tableId = assignForm.tableId || tables[0]?.id;
                    if (!userId || !tableId) return;
                    await onAssignWaiter({
                      userId,
                      tableId,
                      serviceDate: assignForm.serviceDate,
                      serviceLabel: assignForm.serviceLabel,
                    });
                  }}
                  className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5"
                >
                  <select
                    value={assignForm.userId || waiterStaff[0]?.id || ''}
                    onChange={(e) => setAssignForm({ ...assignForm, userId: e.target.value })}
                    className="h-10 rounded-xl border border-black/10 bg-white px-3 text-sm"
                  >
                    {waiterStaff.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({ROLE_LABEL[s.role] ?? s.role})
                      </option>
                    ))}
                  </select>
                  <select
                    value={assignForm.tableId || tables[0]?.id || ''}
                    onChange={(e) => setAssignForm({ ...assignForm, tableId: e.target.value })}
                    className="h-10 rounded-xl border border-black/10 bg-white px-3 text-sm"
                  >
                    {tables.map((t) => (
                      <option key={t.id} value={t.id}>
                        Table {t.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    value={assignForm.serviceDate}
                    onChange={(e) => setAssignForm({ ...assignForm, serviceDate: e.target.value })}
                    className="h-10 rounded-xl border border-black/10 bg-white px-3 text-sm"
                  />
                  <select
                    value={assignForm.serviceLabel}
                    onChange={(e) => setAssignForm({ ...assignForm, serviceLabel: e.target.value })}
                    className="h-10 rounded-xl border border-black/10 bg-white px-3 text-sm"
                  >
                    <option value="Déjeuner">Déjeuner</option>
                    <option value="Dîner">Dîner</option>
                    <option value="Continu">Continu</option>
                  </select>
                  <button
                    type="submit"
                    className="h-10 rounded-xl bg-[#111111] px-4 text-sm font-semibold text-white hover:bg-black/85 whitespace-nowrap"
                  >
                    Affecter
                  </button>
                </form>
              )}

              <div className="mt-4 overflow-x-auto">
                {assignments.length === 0 ? (
                  <p className="text-xs text-[#6B6B6B]">Aucune affectation enregistrée pour ce restaurant.</p>
                ) : (
                  <table className="w-full min-w-[520px] text-left text-xs">
                    <thead className="border-b border-black/6 text-[#6B6B6B]">
                      <tr>
                        <th className="py-2 pr-3">Table</th>
                        <th className="py-2 pr-3">Serveur</th>
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 pr-3">Service</th>
                        <th className="py-2">Par</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/5">
                      {assignments.map((a) => (
                        <tr key={a.id}>
                          <td className="py-2 pr-3 font-mono font-bold text-[#111111]">Table {a.tableLabel}</td>
                          <td className="py-2 pr-3 font-medium text-[#111111]">{a.waiterName}</td>
                          <td className="py-2 pr-3 tabular-nums text-[#52525B]">{a.serviceDate}</td>
                          <td className="py-2 pr-3 text-[#52525B]">{a.serviceLabel}</td>
                          <td className="py-2 text-[#6B6B6B]">{a.assignedBy}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}

        {/* SETTINGS */}
        {tab === 'settings' && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const pct = Math.min(50, Math.max(0, Number(settingsForm.taxRatePercent) || 0));
              await onUpdateSettings({
                validationMode: settingsForm.validationMode,
                sessionOpenMode: settingsForm.sessionOpenMode,
                allowSharedCart: settingsForm.allowSharedCart,
                taxRateBps: Math.round(pct * 100),
                soundAlertsEnabled: settingsForm.soundAlertsEnabled,
                prepAlertMinutes: Math.max(5, Number(settingsForm.prepAlertMinutes) || 15),
                consumeStockOn: settingsForm.consumeStockOn,
              });
            }}
            className="mt-6 max-w-2xl rounded-2xl bg-white p-6 shadow-[0_2px_10px_rgba(17,17,17,0.03)]"
          >
            <h2 className="font-display text-lg font-bold">Paramètres opérationnels</h2>
            <p className="mt-1 text-sm text-[#6B6B6B]">
              Ces réglages sont contrôlés côté serveur et tracés dans l’audit.
            </p>
            <div className="mt-5 space-y-4">
              <div>
                <label className="text-sm font-semibold">Mode de validation des commandes</label>
                <select
                  value={settingsForm.validationMode}
                  onChange={(e) => setSettingsForm({ ...settingsForm, validationMode: e.target.value as 'auto' | 'manual' })}
                  className="mt-1.5 h-11 w-full rounded-xl border border-black/10 bg-white px-3 text-sm"
                >
                  <option value="auto">Automatique (direct vers cuisine après contrôles serveur)</option>
                  <option value="manual">Manuelle (file d’attente serveur avant envoi cuisine)</option>
                </select>
              </div>
              <div>
                <label className="text-sm font-semibold">Ouverture de session de table</label>
                <select
                  value={settingsForm.sessionOpenMode}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      sessionOpenMode: e.target.value as 'auto_on_order' | 'waiter_only',
                    })
                  }
                  className="mt-1.5 h-11 w-full rounded-xl border border-black/10 bg-white px-3 text-sm"
                >
                  <option value="auto_on_order">Automatique au scan / première commande</option>
                  <option value="waiter_only">Ouverture obligatoire par le serveur</option>
                </select>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="text-sm font-semibold">Seuil alerte retard cuisine (min)</label>
                  <input
                    type="number"
                    min={5}
                    max={60}
                    value={settingsForm.prepAlertMinutes}
                    onChange={(e) => setSettingsForm({ ...settingsForm, prepAlertMinutes: e.target.value })}
                    className="mt-1.5 h-11 w-full rounded-xl border border-black/10 px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-sm font-semibold">Consommation définitive du stock</label>
                  <select
                    value={settingsForm.consumeStockOn}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        consumeStockOn: e.target.value as 'accepted' | 'in_preparation' | 'served',
                      })
                    }
                    className="mt-1.5 h-11 w-full rounded-xl border border-black/10 bg-white px-3 text-sm"
                  >
                    <option value="accepted">À l’acceptation cuisine</option>
                    <option value="in_preparation">Au début de préparation</option>
                    <option value="served">Au service à table</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="tax-rate-pct" className="text-sm font-semibold">
                  Taux de taxe (%)
                </label>
                <input
                  id="tax-rate-pct"
                  type="number"
                  min={0}
                  max={50}
                  step={0.5}
                  value={settingsForm.taxRatePercent}
                  onChange={(e) => setSettingsForm({ ...settingsForm, taxRatePercent: e.target.value })}
                  className="mt-1.5 h-11 w-full rounded-xl border border-black/10 px-3 text-sm tabular-nums"
                />
                <p className="mt-1 text-xs text-[#6B6B6B]">
                  0 % par défaut — aucune taxe inventée. Vérifier les obligations fiscales locales avant activation.
                </p>
              </div>
              <div className="space-y-2.5 rounded-xl border border-black/8 bg-[#FAFAFA] p-4">
                <label className="flex cursor-pointer items-center gap-3 text-sm font-medium text-[#111111]">
                  <input
                    type="checkbox"
                    checked={settingsForm.allowSharedCart}
                    onChange={(e) => setSettingsForm({ ...settingsForm, allowSharedCart: e.target.checked })}
                    className="h-4 w-4 accent-[#F25F18]"
                  />
                  <span>Activer Table Connect (panier partagé de table)</span>
                </label>
                <label className="flex cursor-pointer items-center gap-3 text-sm font-medium text-[#111111]">
                  <input
                    type="checkbox"
                    checked={settingsForm.soundAlertsEnabled}
                    onChange={(e) => setSettingsForm({ ...settingsForm, soundAlertsEnabled: e.target.checked })}
                    className="h-4 w-4 accent-[#F25F18]"
                  />
                  <span>Alertes sonores discrètes sur les postes salle &amp; cuisine</span>
                </label>
              </div>
              <button
                type="submit"
                className="mt-2 h-11 rounded-xl bg-[#111111] px-6 text-sm font-semibold text-white hover:bg-black/85"
              >
                Enregistrer les paramètres
              </button>
            </div>
          </form>
        )}

        {/* AUDIT */}
        {tab === 'audit' && (
          <div className="mt-6 overflow-x-auto rounded-2xl bg-white shadow-[0_2px_10px_rgba(17,17,17,0.03)]">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="border-b border-black/6 font-semibold text-[#6B6B6B]">
                <tr>
                  <th className="px-5 py-3.5">Date</th>
                  <th className="px-4 py-3.5">Acteur</th>
                  <th className="px-4 py-3.5">Action</th>
                  <th className="px-4 py-3.5">Entité</th>
                  <th className="px-4 py-3.5">Détails</th>
                  <th className="px-5 py-3.5">Avant → Après / IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-5 py-3 tabular-nums text-[#6B6B6B] whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString('fr-FR', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="px-4 py-3 font-medium text-[#111111]">{log.actor}</td>
                    <td className="px-4 py-3 font-mono text-[#52525B]">{log.action}</td>
                    <td className="px-4 py-3 text-[#52525B]">{log.entityType}</td>
                    <td className="px-4 py-3 text-[#52525B]">{log.details}</td>
                    <td className="px-5 py-3 font-mono text-[11px] text-[#52525B]">
                      {log.oldValues || log.newValues ? (
                        <div className="space-y-0.5">
                          {log.oldValues && (
                            <p className="text-[#B91C1C]">− {JSON.stringify(log.oldValues)}</p>
                          )}
                          {log.newValues && (
                            <p className="text-[#15803D]">+ {JSON.stringify(log.newValues)}</p>
                          )}
                        </div>
                      ) : (
                        <span className="text-[#8E8E93]">—</span>
                      )}
                      {log.ipAddress && (
                        <p className="mt-0.5 text-[10px] text-[#8E8E93]">IP {log.ipAddress}</p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add Dish Modal */}
      {showAddDish && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleCreateDishSubmit} className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Ajouter un plat</h2>
              <button type="button" onClick={() => setShowAddDish(false)} className="rounded-full p-1.5 hover:bg-black/5">
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                type="text"
                required
                placeholder="Nom du plat"
                value={newDish.name}
                onChange={(e) => setNewDish({ ...newDish, name: e.target.value })}
                className="h-11 w-full rounded-xl border border-black/10 px-3 text-sm"
              />
              <textarea
                placeholder="Description courte"
                rows={2}
                value={newDish.description}
                onChange={(e) => setNewDish({ ...newDish, description: e.target.value })}
                className="w-full rounded-xl border border-black/10 p-3 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  required
                  min={100}
                  step={100}
                  placeholder="Prix XAF"
                  value={newDish.priceXaf}
                  onChange={(e) => setNewDish({ ...newDish, priceXaf: e.target.value })}
                  className="h-11 w-full rounded-xl border border-black/10 px-3 text-sm tabular-nums"
                />
                <select
                  value={newDish.categoryId}
                  onChange={(e) => setNewDish({ ...newDish, categoryId: e.target.value })}
                  className="h-11 w-full rounded-xl border border-black/10 bg-white px-2.5 text-sm"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={newDish.stationId}
                  onChange={(e) => setNewDish({ ...newDish, stationId: e.target.value })}
                  className="h-10 rounded-xl border border-black/10 bg-white px-2 text-xs"
                >
                  {stations.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  placeholder="Min"
                  value={newDish.prepTimeMin}
                  onChange={(e) => setNewDish({ ...newDish, prepTimeMin: e.target.value })}
                  className="h-10 rounded-xl border border-black/10 px-2.5 text-xs tabular-nums"
                />
                <input
                  type="number"
                  min={1}
                  placeholder="Max"
                  value={newDish.prepTimeMax}
                  onChange={(e) => setNewDish({ ...newDish, prepTimeMax: e.target.value })}
                  className="h-10 rounded-xl border border-black/10 px-2.5 text-xs tabular-nums"
                />
              </div>
              <button
                type="submit"
                className="mt-2 h-11 w-full rounded-xl bg-[#111111] text-sm font-semibold text-white hover:bg-black/85"
              >
                Créer l’article
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Table Modal */}
      {showAddTable && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleCreateTableSubmit} className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Nouvelle table</h2>
              <button type="button" onClick={() => setShowAddTable(false)} className="rounded-full p-1.5 hover:bg-black/5">
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                type="text"
                required
                placeholder="Libellé (ex: T9, V2)"
                value={newTable.label}
                onChange={(e) => setNewTable({ ...newTable, label: e.target.value })}
                className="h-11 w-full rounded-xl border border-black/10 px-3 text-sm"
              />
              <input
                type="number"
                min={1}
                max={24}
                value={newTable.capacity}
                onChange={(e) => setNewTable({ ...newTable, capacity: e.target.value })}
                className="h-11 w-full rounded-xl border border-black/10 px-3 text-sm tabular-nums"
              />
              <select
                value={newTable.zoneId}
                onChange={(e) => setNewTable({ ...newTable, zoneId: e.target.value })}
                className="h-11 w-full rounded-xl border border-black/10 bg-white px-3 text-sm"
              >
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name}
                  </option>
                ))}
              </select>
              <button type="submit" className="h-11 w-full rounded-xl bg-[#111111] text-sm font-semibold text-white">
                Créer table et QR
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rotate / Revoke QR Modal */}
      {qrReasonModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-start gap-3">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#B91C1C]" aria-hidden="true" />
              <div>
                <h2 className="font-display text-base font-bold">
                  {qrReasonModal.mode === 'rotate'
                    ? `Remplacer le QR — Table ${qrReasonModal.tableLabel}`
                    : `Révoquer le QR — Table ${qrReasonModal.tableLabel}`}
                </h2>
                <p className="mt-1 text-xs text-[#6B6B6B]">
                  L’ancien jeton cessera immédiatement d’ouvrir de nouvelles sessions. L’historique des factures est conservé.
                </p>
              </div>
            </div>
            <input
              type="text"
              placeholder="Motif obligatoire (ex: QR abîmé, suspicion de copie)"
              value={qrReason}
              onChange={(e) => setQrReason(e.target.value)}
              className="mt-4 h-11 w-full rounded-xl border border-black/10 px-3 text-sm"
            />
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setQrReasonModal(null)}
                className="h-10 flex-1 rounded-xl border border-black/10 text-sm font-semibold"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleConfirmQrAction}
                className="h-10 flex-1 rounded-xl bg-[#B91C1C] text-sm font-semibold text-white"
              >
                Confirmer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
