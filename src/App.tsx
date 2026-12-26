/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { QrCode } from 'lucide-react';
import type {
  AppNotification,
  AuditLog,
  CartItemInput,
  CashClosing,
  DiningZone,
  Ingredient,
  InventoryMovement,
  KitchenStation,
  KitchenTicket,
  KitchenTicketStatus,
  MenuCategory,
  MenuItem,
  MobileMoneyOperator,
  Order,
  OrderStatus,
  PaymentMethod,
  PublicStaffMember,
  QRCodeRecord,
  RestaurantStatus,
  Role,
  WaiterAssignment,
  WaiterRequest,
  WaiterRequestStatus,
  WaiterRequestType,
} from './shared/types';
import {
  api,
  makeIdempotencyKey,
  type DashboardPayload,
  type EnrichedBill,
  type EnrichedTable,
  type GuestMenuPayload,
  type GuestStatePayload,
  type SuperAdminOverviewPayload,
} from './utils/api';
import { ToastBanner } from './components/ui/Primitives';
import { playGentleChime } from './utils/sound';
import { RoleHubBar, type WorkspaceMode } from './components/RoleHubBar';
import { GuestExperience, type LocalCartLine } from './components/guest/GuestExperience';
import { WaiterConsole } from './components/staff/WaiterConsole';
import { KitchenKDS } from './components/staff/KitchenKDS';
import { CashierConsole } from './components/staff/CashierConsole';
import { AdminConsole } from './components/staff/AdminConsole';
import { SuperAdminConsole } from './components/staff/SuperAdminConsole';

const MODE_TO_ROLE: Record<Exclude<WorkspaceMode, 'guest'>, Role> = {
  waiter: 'waiter',
  kitchen: 'kitchen',
  cashier: 'cashier',
  admin: 'restaurant_admin',
  super_admin: 'super_admin',
};

function extractQrTokenFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const qr = params.get('qr');
  if (qr) return qr;
  const match = window.location.pathname.match(/^\/table\/([^/]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export default function App() {
  const [mode, setMode] = useState<WorkspaceMode>('guest');
  const [activeRestaurantId, setActiveRestaurantId] = useState('rest-brazza');
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Guest state
  const [qrError, setQrError] = useState<string | null>(null);
  const [guestLoading, setGuestLoading] = useState(true);
  const [guestToken, setGuestToken] = useState<string | null>(null);
  const [participantName, setParticipantName] = useState('Convive');
  const [guestMenu, setGuestMenu] = useState<GuestMenuPayload | null>(null);
  const [guestState, setGuestState] = useState<GuestStatePayload | null>(null);
  const [localCart, setLocalCart] = useState<LocalCartLine[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const idempotencyKeyRef = useRef<string>(makeIdempotencyKey());
  const sharedIdemKeyRef = useRef<string>(makeIdempotencyKey());

  // Staff state
  const [staffToken, setStaffToken] = useState<string | null>(null);
  const [staffUser, setStaffUser] = useState<PublicStaffMember | null>(null);
  const [sseConnected, setSseConnected] = useState(false);

  // Operational datasets
  const [zones, setZones] = useState<DiningZone[]>([]);
  const [tables, setTables] = useState<EnrichedTable[]>([]);
  const [qrHistory, setQrHistory] = useState<QRCodeRecord[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [requests, setRequests] = useState<WaiterRequest[]>([]);
  const [stations, setStations] = useState<KitchenStation[]>([]);
  const [tickets, setTickets] = useState<KitchenTicket[]>([]);
  const [prepAlertMinutes, setPrepAlertMinutes] = useState(15);
  const [bills, setBills] = useState<EnrichedBill[]>([]);
  const [cashClosings, setCashClosings] = useState<CashClosing[]>([]);
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [adminCategories, setAdminCategories] = useState<MenuCategory[]>([]);
  const [adminItems, setAdminItems] = useState<MenuItem[]>([]);
  const [adminStations, setAdminStations] = useState<KitchenStation[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [finishedStock, setFinishedStock] = useState<
    {
      id: string;
      name: string;
      availability: string;
      trackFinishedStock: boolean;
      finishedStockPhysical: number;
      finishedStockReserved: number;
      available: number;
      lowStockThreshold: number;
    }[]
  >([]);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [staffList, setStaffList] = useState<PublicStaffMember[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [assignments, setAssignments] = useState<WaiterAssignment[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [waiterMenuItems, setWaiterMenuItems] = useState<MenuItem[]>([]);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const saved = window.localStorage.getItem('talatable_sound_enabled');
    return saved === null ? true : saved === 'true';
  });
  const [superOverview, setSuperOverview] = useState<SuperAdminOverviewPayload | null>(null);

  const toggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('talatable_sound_enabled', String(next));
      }
      return next;
    });
  }, []);

  const notify = useCallback((type: 'success' | 'error' | 'info', text: string) => {
    setToast({ type, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  const loadGuestData = useCallback(async (token: string) => {
    const [m, s] = await Promise.all([api.getGuestMenu(token), api.getGuestState(token)]);
    setGuestMenu(m);
    setGuestState(s);
  }, []);

  const bootstrapGuest = useCallback(
    async (explicitQr?: string | null) => {
      setGuestLoading(true);
      setQrError(null);
      try {
        let tokenToUse = explicitQr ?? extractQrTokenFromUrl();
        if (!tokenToUse) {
          const def = await api.getDefaultQr();
          tokenToUse = def.token;
        }
        if (!tokenToUse) {
          setQrError('Aucune table active n’est disponible pour le moment. Veuillez contacter le personnel.');
          return;
        }
        const session = await api.createGuestSession(tokenToUse, 'Convive');
        setGuestToken(session.token);
        setParticipantName(session.participantName);
        await loadGuestData(session.token);
      } catch (err) {
        setQrError(
          err instanceof Error
            ? err.message
            : 'Ce QR code n’est plus valide ou a été révoqué. Veuillez demander de l’aide au serveur.'
        );
      } finally {
        setGuestLoading(false);
      }
    },
    [loadGuestData]
  );

  useEffect(() => {
    bootstrapGuest();
  }, [bootstrapGuest]);

  const loadStaffWorkspaceData = useCallback(
    async (targetMode: WorkspaceMode, token: string, rid: string) => {
      try {
        if (targetMode === 'waiter') {
          const [tData, oData, rData, mData, asData, nData] = await Promise.all([
            api.getTables(token, rid),
            api.getOrders(token, rid),
            api.getRequests(token, rid),
            api.getAdminMenu(token, rid).catch(() => ({ categories: [], items: [] as MenuItem[], stations: [] })),
            api.getAssignments(token, rid).catch(() => ({ assignments: [] as WaiterAssignment[] })),
            api.getNotifications(token, rid).catch(() => ({ notifications: [] as AppNotification[] })),
          ]);
          setZones(tData.zones);
          setTables(tData.tables);
          setQrHistory(tData.qrHistory);
          setOrders(oData.orders);
          setRequests(rData.requests);
          setWaiterMenuItems(mData.items);
          setAssignments(asData.assignments);
          setNotifications(nData.notifications);
        } else if (targetMode === 'kitchen') {
          const [kData, nData] = await Promise.all([
            api.getKitchenTickets(token, rid),
            api.getNotifications(token, rid).catch(() => ({ notifications: [] as AppNotification[] })),
          ]);
          setStations(kData.stations);
          setTickets(kData.tickets);
          setPrepAlertMinutes(kData.prepAlertMinutes);
          setNotifications(nData.notifications);
        } else if (targetMode === 'cashier') {
          const bData = await api.getBills(token, rid);
          setBills(bData.bills);
          setCashClosings(bData.cashClosings);
        } else if (targetMode === 'admin') {
          const [dData, mData, tData, iData, sData, aData, asData, nData] = await Promise.all([
            api.getDashboard(token, rid),
            api.getAdminMenu(token, rid),
            api.getTables(token, rid),
            api.getInventory(token, rid),
            api.getStaff(token, rid),
            api.getAuditLogs(token, rid),
            api.getAssignments(token, rid).catch(() => ({ assignments: [] as WaiterAssignment[] })),
            api.getNotifications(token, rid).catch(() => ({ notifications: [] as AppNotification[] })),
          ]);
          setDashboard(dData);
          setAdminCategories(mData.categories);
          setAdminItems(mData.items);
          setAdminStations(mData.stations);
          setZones(tData.zones);
          setTables(tData.tables);
          setQrHistory(tData.qrHistory);
          setIngredients(iData.ingredients);
          setFinishedStock(iData.menuItems);
          setMovements(iData.movements);
          setStaffList(sData.staff);
          setAuditLogs(aData.logs);
          setAssignments(asData.assignments);
          setNotifications(nData.notifications);
        } else if (targetMode === 'super_admin') {
          const sOver = await api.getSuperAdminOverview(token);
          setSuperOverview(sOver);
        }
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Erreur de chargement.');
      }
    },
    [notify]
  );

  const handleSelectMode = useCallback(
    async (nextMode: WorkspaceMode, overrideRestaurantId?: string) => {
      const rid = overrideRestaurantId ?? activeRestaurantId;
      if (nextMode === 'guest') {
        setMode('guest');
        if (guestToken) {
          loadGuestData(guestToken).catch(() => {});
        }
        return;
      }
      try {
        const role = MODE_TO_ROLE[nextMode];
        const session = await api.demoSession(role, rid);
        setStaffToken(session.token);
        setStaffUser(session.user);
        setMode(nextMode);
        await loadStaffWorkspaceData(nextMode, session.token, rid);
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Impossible d’ouvrir cet espace.');
      }
    },
    [activeRestaurantId, guestToken, loadGuestData, loadStaffWorkspaceData, notify]
  );

  const handleChangeRestaurant = useCallback(
    async (rid: string) => {
      setActiveRestaurantId(rid);
      if (mode !== 'guest' && mode !== 'super_admin') {
        await handleSelectMode(mode, rid);
      }
    },
    [handleSelectMode, mode]
  );

  const handleLogin = useCallback(
    async (email: string, password: string) => {
      const res = await api.login(email, password);
      setStaffToken(res.token);
      setStaffUser(res.user);
      const userRid = res.user.restaurantIds[0] ?? 'rest-brazza';
      setActiveRestaurantId(userRid);
      const roleModeMap: Record<Role, WorkspaceMode> = {
        super_admin: 'super_admin',
        owner: 'admin',
        restaurant_admin: 'admin',
        manager: 'admin',
        waiter: 'waiter',
        kitchen: 'kitchen',
        cashier: 'cashier',
      };
      const target = roleModeMap[res.user.role] ?? 'admin';
      setMode(target);
      await loadStaffWorkspaceData(target, res.token, userRid);
      notify('success', `Connecté en tant que ${res.user.name}.`);
    },
    [loadStaffWorkspaceData, notify]
  );

  const handleLogout = useCallback(async () => {
    if (staffToken) {
      await api.logout(staffToken).catch(() => {});
    }
    setStaffToken(null);
    setStaffUser(null);
    setMode('guest');
    notify('info', 'Session employé déconnectée.');
  }, [notify, staffToken]);

  // Scoped SSE realtime updates
  useEffect(() => {
    const rid = mode === 'guest' ? guestMenu?.restaurant.id : activeRestaurantId;
    if (!rid) return;
    const es = new EventSource(`/api/events?restaurantId=${encodeURIComponent(rid)}`);
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.onmessage = (evt) => {
      if (soundEnabled && evt.data) {
        try {
          const parsed = JSON.parse(evt.data) as { type?: string };
          if (parsed.type === 'order_created') playGentleChime('order');
          else if (parsed.type === 'ticket_updated') playGentleChime('ready');
          else if (parsed.type === 'waiter_request') playGentleChime('request');
        } catch {
          // ignore non-JSON heartbeat
        }
      }
      if (mode === 'guest' && guestToken) {
        loadGuestData(guestToken).catch(() => {});
      } else if (staffToken && mode !== 'guest' && mode !== 'super_admin') {
        loadStaffWorkspaceData(mode, staffToken, rid).catch(() => {});
      }
    };
    return () => {
      es.close();
      setSseConnected(false);
    };
  }, [activeRestaurantId, guestMenu?.restaurant.id, guestToken, loadGuestData, loadStaffWorkspaceData, mode, soundEnabled, staffToken]);

  // Guest handlers
  const handleAddLocalCart = (input: CartItemInput, item: MenuItem) => {
    const selectedLabels: string[] = [];
    let optionsTotal = 0;
    for (const sel of input.selectedOptionIds) {
      const grp = item.optionGroups.find((g) => g.id === sel.groupId);
      const opt = grp?.options.find((o) => o.id === sel.optionId);
      if (opt) {
        selectedLabels.push(opt.label);
        optionsTotal += opt.priceDeltaXaf;
      }
    }
    idempotencyKeyRef.current = makeIdempotencyKey();
    setLocalCart((prev) => [
      ...prev,
      {
        uid: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        input,
        itemName: item.name,
        imageUrl: item.imageUrl,
        unitPriceXaf: item.priceXaf,
        optionsTotalXaf: optionsTotal,
        optionLabels: selectedLabels,
      },
    ]);
    notify('success', `${item.name} ajouté au panier.`);
  };

  const handleUpdateLocalQty = (uid: string, delta: number) => {
    idempotencyKeyRef.current = makeIdempotencyKey();
    setLocalCart((prev) =>
      prev
        .map((line) =>
          line.uid === uid ? { ...line, input: { ...line.input, quantity: line.input.quantity + delta } } : line
        )
        .filter((line) => line.input.quantity > 0)
    );
  };

  const handleRemoveLocalLine = (uid: string) => {
    idempotencyKeyRef.current = makeIdempotencyKey();
    setLocalCart((prev) => prev.filter((l) => l.uid !== uid));
  };

  const handleSubmitIndividualOrder = async () => {
    if (!guestToken || localCart.length === 0) return;
    setSubmitting(true);
    try {
      const res = await api.submitGuestOrder(
        guestToken,
        localCart.map((l) => l.input),
        idempotencyKeyRef.current
      );
      setLocalCart([]);
      idempotencyKeyRef.current = makeIdempotencyKey();
      await loadGuestData(guestToken);
      notify(
        'success',
        res.order.status === 'pending_validation'
          ? `Commande ${res.order.orderNumber} transmise — en attente de validation serveur.`
          : `Commande ${res.order.orderNumber} reçue et transmise en cuisine.`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erreur lors de la commande.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickOrder = async (input: CartItemInput) => {
    if (!guestToken) return;
    setSubmitting(true);
    try {
      const res = await api.submitGuestOrder(guestToken, [input], makeIdempotencyKey());
      await loadGuestData(guestToken);
      notify(
        'success',
        res.order.status === 'pending_validation'
          ? `Commande ${res.order.orderNumber} en attente de validation.`
          : `Commande ${res.order.orderNumber} envoyée en cuisine.`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Impossible de commander ce plat.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateRequest = async (type: WaiterRequestType, note?: string) => {
    if (!guestToken) return;
    try {
      await api.createWaiterRequest(guestToken, type, note);
      await loadGuestData(guestToken);
      notify('success', 'Demande envoyée au serveur de votre table.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erreur lors de la demande.');
    }
  };

  const handleEnsureSharedCart = async () => {
    if (!guestToken) return;
    try {
      await api.ensureSharedCart(guestToken);
      await loadGuestData(guestToken);
      notify('success', 'Panier partagé prêt pour votre table.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Impossible d’ouvrir le panier partagé.');
    }
  };

  const handleJoinSharedCart = async (code: string, name: string) => {
    if (!guestToken) return;
    try {
      await api.joinSharedCart(guestToken, code, name);
      setParticipantName(name || participantName);
      await loadGuestData(guestToken);
      notify('success', 'Vous avez rejoint le panier partagé.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Code invalide ou expiré.');
    }
  };

  const handleAddSharedItem = async (input: CartItemInput) => {
    if (!guestToken) return;
    try {
      let currentVersion = guestState?.sharedCart?.version ?? 0;
      if (!guestState?.sharedCart) {
        const created = await api.ensureSharedCart(guestToken);
        currentVersion = created.sharedCart.version;
      }
      await api.addSharedCartItem(guestToken, input, currentVersion);
      sharedIdemKeyRef.current = makeIdempotencyKey();
      await loadGuestData(guestToken);
      notify('success', 'Article ajouté au panier partagé de la table.');
    } catch (err) {
      await loadGuestData(guestToken).catch(() => {});
      notify('error', err instanceof Error ? err.message : 'Conflit de panier, veuillez réessayer.');
    }
  };

  const handleRemoveSharedItem = async (lineId: string) => {
    if (!guestToken) return;
    try {
      await api.removeSharedCartItem(guestToken, lineId);
      await loadGuestData(guestToken);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erreur de suppression.');
    }
  };

  const handleSubmitSharedCart = async () => {
    if (!guestToken) return;
    setSubmitting(true);
    try {
      const res = await api.submitSharedCart(guestToken, sharedIdemKeyRef.current);
      sharedIdemKeyRef.current = makeIdempotencyKey();
      await loadGuestData(guestToken);
      notify('success', `Panier partagé envoyé (${res.order.orderNumber}).`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Impossible d’envoyer le panier partagé.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeRestaurantName =
    activeRestaurantId === 'rest-poto'
      ? 'Terrazza Poto-Poto'
      : activeRestaurantId === 'rest-pnr' || activeRestaurantId === 'rest-pointenoire'
      ? 'Saveurs de Pointe-Noire'
      : 'Le Brazza Grill';

  return (
    <div className="min-h-screen bg-[#F6F6F6] text-[#111111]">
      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

      <RoleHubBar
        activeMode={mode}
        onSelectMode={(m) => handleSelectMode(m)}
        staffUser={staffUser}
        activeRestaurantId={activeRestaurantId}
        onChangeRestaurant={handleChangeRestaurant}
        onLogin={handleLogin}
        onLogout={handleLogout}
      />

      {mode === 'guest' && (
        <>
          {guestLoading ? (
            <div className="flex min-h-[70vh] items-center justify-center text-sm font-medium text-[#6B6B6B]">
              Ouverture de votre table…
            </div>
          ) : qrError || !guestMenu || !guestState ? (
            <div className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-6 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white shadow-sm">
                <QrCode className="h-8 w-8 text-[#111111]" aria-hidden="true" />
              </div>
              <h1 className="mt-5 font-display text-xl font-extrabold text-[#111111]">
                QR code indisponible
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-[#6B6B6B]">
                {qrError ?? 'Ce code ne permet pas d’ouvrir une table active. Veuillez contacter le personnel.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  window.history.replaceState({}, '', '/');
                  bootstrapGuest(null);
                }}
                className="mt-6 h-11 rounded-2xl bg-[#111111] px-6 text-sm font-semibold text-white"
              >
                Ouvrir la table active (démo)
              </button>
            </div>
          ) : (
            <GuestExperience
              menu={guestMenu}
              state={guestState}
              participantName={participantName}
              localCart={localCart}
              submitting={submitting}
              onAddLocalCart={handleAddLocalCart}
              onUpdateLocalQty={handleUpdateLocalQty}
              onRemoveLocalLine={handleRemoveLocalLine}
              onSubmitIndividualOrder={handleSubmitIndividualOrder}
              onQuickOrder={handleQuickOrder}
              onCreateRequest={handleCreateRequest}
              onEnsureSharedCart={handleEnsureSharedCart}
              onJoinSharedCart={handleJoinSharedCart}
              onAddSharedItem={handleAddSharedItem}
              onRemoveSharedItem={handleRemoveSharedItem}
              onSubmitSharedCart={handleSubmitSharedCart}
              onNotify={notify}
            />
          )}
        </>
      )}

      {mode === 'waiter' && staffToken && (
        <WaiterConsole
          restaurantName={activeRestaurantName}
          zones={zones}
          tables={tables}
          orders={orders}
          requests={requests}
          menuItems={waiterMenuItems}
          assignments={assignments}
          notifications={notifications}
          currentStaffId={staffUser?.id}
          soundEnabled={soundEnabled}
          onToggleSound={toggleSound}
          onSubmitStaffOrder={async (tableId, items) => {
            try {
              const res = await api.submitStaffOrder(staffToken, activeRestaurantId, {
                tableId,
                items,
                idempotencyKey: makeIdempotencyKey(),
              });
              await loadStaffWorkspaceData('waiter', staffToken, activeRestaurantId);
              notify('success', `Commande serveur ${res.order.orderNumber} ajoutée à l’addition centrale.`);
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur saisie serveur.');
            }
          }}
          onMarkNotificationRead={async (nid) => {
            try {
              await api.markNotificationRead(staffToken, activeRestaurantId, nid);
              await loadStaffWorkspaceData('waiter', staffToken, activeRestaurantId);
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur notification.');
            }
          }}
          onMarkAllNotificationsRead={async () => {
            try {
              await api.markAllNotificationsRead(staffToken, activeRestaurantId);
              await loadStaffWorkspaceData('waiter', staffToken, activeRestaurantId);
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur notifications.');
            }
          }}
          onValidateOrder={async (oid, status: OrderStatus, reason) => {
            try {
              await api.transitionOrder(staffToken, activeRestaurantId, oid, status, reason);
              await loadStaffWorkspaceData('waiter', staffToken, activeRestaurantId);
              notify('success', status === 'refused' ? 'Commande refusée.' : 'Commande mise à jour.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur');
            }
          }}
          onTransitionRequest={async (reqId, status: WaiterRequestStatus, note) => {
            try {
              await api.transitionRequest(staffToken, activeRestaurantId, reqId, status, note);
              await loadStaffWorkspaceData('waiter', staffToken, activeRestaurantId);
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur');
            }
          }}
          onOpenSession={async (tableId) => {
            try {
              await api.openSession(staffToken, activeRestaurantId, tableId, 2);
              await loadStaffWorkspaceData('waiter', staffToken, activeRestaurantId);
              notify('success', 'Session ouverte pour la table.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur');
            }
          }}
          onUpdateTableStatus={async (tableId, status) => {
            try {
              await api.updateTable(staffToken, activeRestaurantId, tableId, { status });
              await loadStaffWorkspaceData('waiter', staffToken, activeRestaurantId);
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur');
            }
          }}
          onRefresh={() => loadStaffWorkspaceData('waiter', staffToken, activeRestaurantId)}
        />
      )}

      {mode === 'kitchen' && staffToken && (
        <KitchenKDS
          restaurantName={activeRestaurantName}
          stations={stations}
          tickets={tickets}
          prepAlertMinutes={prepAlertMinutes}
          connected={sseConnected}
          soundEnabled={soundEnabled}
          onToggleSound={toggleSound}
          onTransition={async (tid, status: KitchenTicketStatus) => {
            try {
              await api.transitionTicket(staffToken, activeRestaurantId, tid, status);
              await loadStaffWorkspaceData('kitchen', staffToken, activeRestaurantId);
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur transition ticket.');
            }
          }}
          onRefresh={() => loadStaffWorkspaceData('kitchen', staffToken, activeRestaurantId)}
        />
      )}

      {mode === 'cashier' && staffToken && (
        <CashierConsole
          restaurantName={activeRestaurantName}
          bills={bills}
          cashClosings={cashClosings}
          onRecordPayment={async (
            billId,
            payload: {
              amountXaf: number;
              method: PaymentMethod;
              operator?: MobileMoneyOperator;
              reference?: string;
              note?: string;
              idempotencyKey?: string;
            }
          ) => {
            try {
              await api.recordPayment(staffToken, activeRestaurantId, billId, payload);
              await loadStaffWorkspaceData('cashier', staffToken, activeRestaurantId);
              notify('success', 'Paiement enregistré.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Paiement refusé.');
            }
          }}
          onVerifyPayment={async (paymentId, status) => {
            try {
              await api.verifyPayment(staffToken, activeRestaurantId, paymentId, status);
              await loadStaffWorkspaceData('cashier', staffToken, activeRestaurantId);
              notify('success', status === 'verified' ? 'Paiement vérifié.' : 'Paiement rejeté.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur vérification.');
            }
          }}
          onRecordRefund={async (billId, payload) => {
            try {
              await api.recordRefund(staffToken, activeRestaurantId, billId, payload);
              await loadStaffWorkspaceData('cashier', staffToken, activeRestaurantId);
              notify('success', 'Remboursement audité enregistré.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Remboursement refusé.');
            }
          }}
          onIssueInvoice={async (billId) => {
            try {
              const res = await api.issueInvoice(staffToken, activeRestaurantId, billId);
              await loadStaffWorkspaceData('cashier', staffToken, activeRestaurantId);
              notify('success', `Facture ${res.invoice.invoiceNumber} émise.`);
              return res.invoice;
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur facturation.');
            }
          }}
          onIssueCreditNote={async (billId, reason) => {
            try {
              const res = await api.issueCreditNote(staffToken, activeRestaurantId, billId, reason);
              await loadStaffWorkspaceData('cashier', staffToken, activeRestaurantId);
              notify('success', `Avoir ${res.creditNote.invoiceNumber} émis.`);
              return res.creditNote;
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur émission avoir.');
            }
          }}
          onCloseSession={async (sid, reason, exceptional) => {
            try {
              await api.closeSession(staffToken, activeRestaurantId, sid, { reason, exceptional });
              await loadStaffWorkspaceData('cashier', staffToken, activeRestaurantId);
              notify('success', 'Session de table clôturée.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Impossible de clôturer la session.');
            }
          }}
          onCloseCashRegister={async (countedCashXaf, note) => {
            try {
              await api.closeCashRegister(staffToken, activeRestaurantId, { countedCashXaf, note });
              await loadStaffWorkspaceData('cashier', staffToken, activeRestaurantId);
              notify('success', 'Clôture de caisse enregistrée.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur clôture caisse.');
            }
          }}
        />
      )}

      {mode === 'admin' && staffToken && (
        <AdminConsole
          restaurantId={activeRestaurantId}
          staffToken={staffToken}
          dashboard={dashboard}
          categories={adminCategories}
          menuItems={adminItems}
          stations={adminStations}
          zones={zones}
          tables={tables}
          qrHistory={qrHistory}
          ingredients={ingredients}
          finishedStock={finishedStock}
          movements={movements}
          staffList={staffList}
          auditLogs={auditLogs}
          assignments={assignments}
          notifications={notifications}
          onAssignWaiter={async (body) => {
            try {
              await api.assignWaiter(staffToken, activeRestaurantId, body);
              await loadStaffWorkspaceData('admin', staffToken, activeRestaurantId);
              notify('success', 'Affectation de service enregistrée.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur affectation.');
            }
          }}
          onMarkNotificationRead={async (nid) => {
            try {
              await api.markNotificationRead(staffToken, activeRestaurantId, nid);
              await loadStaffWorkspaceData('admin', staffToken, activeRestaurantId);
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur notification.');
            }
          }}
          onMarkAllNotificationsRead={async () => {
            try {
              await api.markAllNotificationsRead(staffToken, activeRestaurantId);
              await loadStaffWorkspaceData('admin', staffToken, activeRestaurantId);
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur notifications.');
            }
          }}
          onCreateMenuItem={async (body) => {
            try {
              await api.createMenuItem(staffToken, activeRestaurantId, body);
              await loadStaffWorkspaceData('admin', staffToken, activeRestaurantId);
              notify('success', 'Plat ajouté à la carte.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur');
            }
          }}
          onUpdateMenuItem={async (id, body) => {
            try {
              await api.updateMenuItem(staffToken, activeRestaurantId, id, body);
              await loadStaffWorkspaceData('admin', staffToken, activeRestaurantId);
              notify('success', 'Article mis à jour.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur');
            }
          }}
          onCreateTable={async (body) => {
            try {
              await api.createTable(staffToken, activeRestaurantId, body);
              await loadStaffWorkspaceData('admin', staffToken, activeRestaurantId);
              notify('success', `Table ${body.label} et QR créés.`);
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur');
            }
          }}
          onRotateQr={async (tableId, reason) => {
            try {
              await api.rotateQr(staffToken, activeRestaurantId, tableId, reason);
              await loadStaffWorkspaceData('admin', staffToken, activeRestaurantId);
              notify('success', 'QR remplacé. L’ancien jeton est révoqué.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur');
            }
          }}
          onRevokeQr={async (tableId, reason) => {
            try {
              await api.revokeQr(staffToken, activeRestaurantId, tableId, reason);
              await loadStaffWorkspaceData('admin', staffToken, activeRestaurantId);
              notify('info', 'QR révoqué.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur');
            }
          }}
          onAdjustStock={async (body) => {
            try {
              await api.adjustStock(staffToken, activeRestaurantId, body);
              await loadStaffWorkspaceData('admin', staffToken, activeRestaurantId);
              notify('success', 'Mouvement de stock enregistré.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur');
            }
          }}
          onUpdateStaff={async (staffId, body) => {
            try {
              await api.updateStaff(staffToken, activeRestaurantId, staffId, body);
              await loadStaffWorkspaceData('admin', staffToken, activeRestaurantId);
              notify('success', 'Compte employé mis à jour.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur');
            }
          }}
          onUpdateSettings={async (body) => {
            try {
              await api.updateSettings(staffToken, activeRestaurantId, body);
              await loadStaffWorkspaceData('admin', staffToken, activeRestaurantId);
              notify('success', 'Paramètres enregistrés.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur');
            }
          }}
          onRefresh={() => loadStaffWorkspaceData('admin', staffToken, activeRestaurantId)}
          onNotify={notify}
        />
      )}

      {mode === 'super_admin' && staffToken && (
        <SuperAdminConsole
          overview={superOverview}
          onChangeStatus={async (rid, status: RestaurantStatus, reason) => {
            try {
              await api.changeRestaurantStatus(staffToken, rid, status, reason);
              await loadStaffWorkspaceData('super_admin', staffToken, activeRestaurantId);
              notify('success', 'Statut de l’établissement mis à jour.');
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur');
            }
          }}
          onRunIsolationTest={async () => {
            try {
              const res = await api.runIsolationTest(staffToken);
              notify(res.blocked ? 'success' : 'error', res.result);
              return res;
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur test isolation.');
              return null;
            }
          }}
          onRunRevokedQrTest={async () => {
            try {
              const res = await api.runRevokedQrTest(staffToken);
              notify(res.blocked ? 'success' : 'error', res.result);
              return res;
            } catch (e) {
              notify('error', e instanceof Error ? e.message : 'Erreur test QR révoqué.');
              return null;
            }
          }}
          onOpenRestaurantAdmin={(rid) => {
            setActiveRestaurantId(rid);
            handleSelectMode('admin', rid);
          }}
          onRefresh={() => loadStaffWorkspaceData('super_admin', staffToken, activeRestaurantId)}
        />
      )}
    </div>
  );
}
