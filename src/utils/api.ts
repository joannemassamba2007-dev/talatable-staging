import type {
  CartItemInput,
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
  Payment,
  PaymentMethod,
  PublicStaffMember,
  QRCodeRecord,
  Refund,
  Restaurant,
  RestaurantTable,
  Role,
  SharedCart,
  TableBill,
  WaiterRequest,
  WaiterRequestStatus,
  WaiterRequestType,
  AppNotification,
  AuditLog,
  CashClosing,
  DiningZone,
  Invoice,
  Organization,
  RestaurantReadiness,
  WaiterAssignment,
} from '../shared/types';

export interface GuestMenuPayload {
  restaurant: {
    id: string;
    name: string;
    city: string;
    address: string;
    phone: string;
    tagline: string;
    validationMode: 'auto' | 'manual';
    allowSharedCart: boolean;
    activeServiceLabel?: string;
    taxRateBps: number;
    currency: 'XAF';
  };
  table: {
    id: string;
    label: string;
    capacity: number;
    zoneName: string;
  };
  categories: MenuCategory[];
  items: (MenuItem & { availablePortions: number | null })[];
  stations: KitchenStation[];
}

export interface GuestStatePayload {
  sessionStatus: string;
  orders: Order[];
  requests: WaiterRequest[];
  sharedCart: SharedCart | null;
  bill: {
    id: string | null;
    tableLabel: string;
    status: string;
    subtotalXaf: number;
    taxXaf: number;
    totalXaf: number;
    paidXaf: number;
    refundedXaf: number;
    netPaidXaf: number;
    balanceXaf: number;
    payments: Payment[];
    invoice: Invoice | null;
  };
}

export interface EnrichedTable extends RestaurantTable {
  activeQrToken: string | null;
  openSession: { id: string; openedAt: string; guestCount?: number; status: string } | null;
  openBillBalanceXaf: number;
  openBillTotalXaf: number;
}

export interface EnrichedBill extends TableBill {
  sessionStatus: string;
  orders: Order[];
  payments: Payment[];
  refunds: Refund[];
  invoice: Invoice | null;
  creditNotes?: Invoice[];
}

export interface DashboardPayload {
  restaurant: Restaurant;
  kpis: {
    orderedXaf: number;
    invoicedXaf: number;
    collectedXaf: number;
    openBalanceXaf: number;
    totalOrders: number;
    pendingValidationCount: number;
    activeTablesCount: number;
    cancelledCount: number;
    refundsXaf: number;
    lowStockCount: number;
    openRequestsCount: number;
    avgSessionDurationMin?: number;
  };
  salesByCategory: { name: string; revenueXaf: number }[];
  paymentBreakdown: { method: string; amountXaf: number }[];
  topItems: { name: string; qty: number; revenueXaf: number }[];
  peakHours: { hour: string; ordersCount: number; revenueXaf: number }[];
  readiness: RestaurantReadiness;
}

export interface SuperAdminOverviewPayload {
  organizations: Organization[];
  restaurants: (Restaurant & {
    organizationName: string;
    ordersCount: number;
    collectedXaf: number;
    tablesCount: number;
    readiness: RestaurantReadiness;
  })[];
  counts: {
    active: number;
    pending: number;
    suspended: number;
    users: number;
    totalOrders: number;
  };
  auditLogs: AuditLog[];
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Erreur serveur (${res.status})`);
  }
  return data as T;
}

export function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `idem-${crypto.randomUUID()}`;
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const api = {
  getDefaultQr: () => requestJson<{ token: string | null }>('/api/public/default-qr'),
  resolveQr: (token: string) =>
    requestJson<{
      restaurant: { id: string; name: string; city: string; tagline: string; validationMode: 'auto' | 'manual' };
      table: { id: string; label: string; capacity: number; zoneName: string; status: string };
      hasOpenSession: boolean;
    }>(`/api/qr/${encodeURIComponent(token)}`),
  createGuestSession: (qrToken: string, participantName = 'Convive') =>
    requestJson<{
      token: string;
      participantId: string;
      participantName: string;
      restaurantId: string;
      tableId: string;
      tableLabel: string;
      tableSessionId: string;
    }>('/api/guest/session', {
      method: 'POST',
      body: JSON.stringify({ qrToken, participantName }),
    }),
  getGuestMenu: (guestToken: string) =>
    requestJson<GuestMenuPayload>('/api/guest/menu', {
      headers: { 'x-guest-token': guestToken },
    }),
  getGuestState: (guestToken: string) =>
    requestJson<GuestStatePayload>('/api/guest/state', {
      headers: { 'x-guest-token': guestToken },
    }),
  submitGuestOrder: (
    guestToken: string,
    items: CartItemInput[],
    idempotencyKey: string
  ) =>
    requestJson<{ order: Order; duplicate: boolean }>('/api/guest/orders', {
      method: 'POST',
      headers: {
        'x-guest-token': guestToken,
        'idempotency-key': idempotencyKey,
      },
      body: JSON.stringify({ items, idempotencyKey }),
    }),
  createWaiterRequest: (
    guestToken: string,
    type: WaiterRequestType,
    note?: string
  ) =>
    requestJson<{ request: WaiterRequest }>('/api/guest/requests', {
      method: 'POST',
      headers: { 'x-guest-token': guestToken },
      body: JSON.stringify({ type, note }),
    }),
  ensureSharedCart: (guestToken: string) =>
    requestJson<{ sharedCart: SharedCart }>('/api/guest/shared-cart', {
      method: 'POST',
      headers: { 'x-guest-token': guestToken },
    }),
  joinSharedCart: (guestToken: string, joinCode: string, participantName: string) =>
    requestJson<{ sharedCart: SharedCart }>('/api/guest/shared-cart/join', {
      method: 'POST',
      headers: { 'x-guest-token': guestToken },
      body: JSON.stringify({ joinCode, participantName }),
    }),
  addSharedCartItem: (
    guestToken: string,
    item: CartItemInput,
    expectedVersion: number
  ) =>
    requestJson<{ sharedCart: SharedCart }>('/api/guest/shared-cart/items', {
      method: 'POST',
      headers: { 'x-guest-token': guestToken },
      body: JSON.stringify({ item, expectedVersion }),
    }),
  removeSharedCartItem: (guestToken: string, lineId: string) =>
    requestJson<{ sharedCart: SharedCart }>(`/api/guest/shared-cart/items/${lineId}`, {
      method: 'DELETE',
      headers: { 'x-guest-token': guestToken },
    }),
  submitSharedCart: (guestToken: string, idempotencyKey: string) =>
    requestJson<{ order: Order; duplicate: boolean }>('/api/guest/shared-cart/submit', {
      method: 'POST',
      headers: {
        'x-guest-token': guestToken,
        'idempotency-key': idempotencyKey,
      },
      body: JSON.stringify({ idempotencyKey }),
    }),

  // Staff Auth
  login: (email: string, password: string) =>
    requestJson<{ token: string; user: PublicStaffMember }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  demoSession: (role: Role, restaurantId = 'rest-brazza') =>
    requestJson<{ token: string; user: PublicStaffMember }>('/api/auth/demo-session', {
      method: 'POST',
      body: JSON.stringify({ role, restaurantId }),
    }),
  me: (staffToken: string) =>
    requestJson<{ user: PublicStaffMember }>('/api/auth/me', {
      headers: { Authorization: `Bearer ${staffToken}` },
    }),
  logout: (staffToken: string) =>
    requestJson<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}` },
    }),

  // Operations
  getOrders: (staffToken: string, rid: string) =>
    requestJson<{ orders: Order[] }>(`/api/restaurants/${rid}/orders`, {
      headers: { Authorization: `Bearer ${staffToken}` },
    }),
  transitionOrder: (
    staffToken: string,
    rid: string,
    oid: string,
    status: OrderStatus,
    reason?: string
  ) =>
    requestJson<{ order: Order }>(`/api/restaurants/${rid}/orders/${oid}/transition`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}` },
      body: JSON.stringify({ status, reason }),
    }),
  getKitchenTickets: (staffToken: string, rid: string) =>
    requestJson<{ stations: KitchenStation[]; tickets: KitchenTicket[]; prepAlertMinutes: number }>(
      `/api/restaurants/${rid}/kitchen/tickets`,
      { headers: { Authorization: `Bearer ${staffToken}` } }
    ),
  transitionTicket: (
    staffToken: string,
    rid: string,
    tid: string,
    status: KitchenTicketStatus
  ) =>
    requestJson<{ ticket: KitchenTicket }>(
      `/api/restaurants/${rid}/kitchen/tickets/${tid}/transition`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({ status }),
      }
    ),
  getTables: (staffToken: string, rid: string) =>
    requestJson<{ zones: DiningZone[]; tables: EnrichedTable[]; qrHistory: QRCodeRecord[] }>(
      `/api/restaurants/${rid}/tables`,
      { headers: { Authorization: `Bearer ${staffToken}` } }
    ),
  createTable: (
    staffToken: string,
    rid: string,
    body: { label: string; capacity: number; zoneId: string }
  ) =>
    requestJson<{ table: RestaurantTable; qr: QRCodeRecord }>(
      `/api/restaurants/${rid}/tables`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify(body),
      }
    ),
  updateTable: (
    staffToken: string,
    rid: string,
    tableId: string,
    body: { status?: string; assignedWaiterId?: string }
  ) =>
    requestJson<{ table: RestaurantTable }>(`/api/restaurants/${rid}/tables/${tableId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${staffToken}` },
      body: JSON.stringify(body),
    }),
  rotateQr: (staffToken: string, rid: string, tableId: string, reason: string) =>
    requestJson<{ qr: QRCodeRecord }>(`/api/restaurants/${rid}/tables/${tableId}/qr/rotate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}` },
      body: JSON.stringify({ reason }),
    }),
  revokeQr: (staffToken: string, rid: string, tableId: string, reason: string) =>
    requestJson<{ ok: boolean }>(`/api/restaurants/${rid}/tables/${tableId}/qr/revoke`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}` },
      body: JSON.stringify({ reason }),
    }),
  openSession: (staffToken: string, rid: string, tableId: string, guestCount: number) =>
    requestJson<{ session: unknown }>(`/api/restaurants/${rid}/sessions/open`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}` },
      body: JSON.stringify({ tableId, guestCount }),
    }),
  getRequests: (staffToken: string, rid: string) =>
    requestJson<{ requests: WaiterRequest[] }>(`/api/restaurants/${rid}/requests`, {
      headers: { Authorization: `Bearer ${staffToken}` },
    }),
  transitionRequest: (
    staffToken: string,
    rid: string,
    reqId: string,
    status: WaiterRequestStatus,
    outcomeNote?: string
  ) =>
    requestJson<{ request: WaiterRequest }>(
      `/api/restaurants/${rid}/requests/${reqId}/transition`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({ status, outcomeNote }),
      }
    ),
  getBills: (staffToken: string, rid: string) =>
    requestJson<{ bills: EnrichedBill[]; cashClosings: CashClosing[] }>(
      `/api/restaurants/${rid}/bills`,
      { headers: { Authorization: `Bearer ${staffToken}` } }
    ),
  recordPayment: (
    staffToken: string,
    rid: string,
    billId: string,
    body: {
      amountXaf: number;
      method: PaymentMethod;
      operator?: MobileMoneyOperator;
      reference?: string;
      note?: string;
      idempotencyKey?: string;
    }
  ) =>
    requestJson<{ payment: Payment; bill: TableBill; duplicate?: boolean }>(
      `/api/restaurants/${rid}/bills/${billId}/payments`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${staffToken}`,
          ...(body.idempotencyKey ? { 'idempotency-key': body.idempotencyKey } : {}),
        },
        body: JSON.stringify(body),
      }
    ),
  verifyPayment: (
    staffToken: string,
    rid: string,
    paymentId: string,
    status: 'verified' | 'rejected'
  ) =>
    requestJson<{ pay: Payment; bill: TableBill }>(
      `/api/restaurants/${rid}/payments/${paymentId}/verify`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({ status }),
      }
    ),
  recordRefund: (
    staffToken: string,
    rid: string,
    billId: string,
    body: { originalPaymentId: string; amountXaf: number; reason: string }
  ) =>
    requestJson<{ refund: Refund; bill: TableBill }>(
      `/api/restaurants/${rid}/bills/${billId}/refunds`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify(body),
      }
    ),
  issueInvoice: (staffToken: string, rid: string, billId: string) =>
    requestJson<{ invoice: Invoice }>(`/api/restaurants/${rid}/bills/${billId}/invoice`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}` },
    }),
  closeSession: (
    staffToken: string,
    rid: string,
    sid: string,
    body: { reason: string; exceptional?: boolean }
  ) =>
    requestJson<{ session: unknown }>(`/api/restaurants/${rid}/sessions/${sid}/close`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}` },
      body: JSON.stringify(body),
    }),
  closeCashRegister: (
    staffToken: string,
    rid: string,
    body: { countedCashXaf: number; note: string }
  ) =>
    requestJson<{ closing: CashClosing }>(`/api/restaurants/${rid}/cash-closings`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}` },
      body: JSON.stringify(body),
    }),
  getAdminMenu: (staffToken: string, rid: string) =>
    requestJson<{ categories: MenuCategory[]; items: MenuItem[]; stations: KitchenStation[] }>(
      `/api/restaurants/${rid}/menu`,
      { headers: { Authorization: `Bearer ${staffToken}` } }
    ),
  createMenuItem: (staffToken: string, rid: string, body: Record<string, unknown>) =>
    requestJson<{ item: MenuItem }>(`/api/restaurants/${rid}/menu-items`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}` },
      body: JSON.stringify(body),
    }),
  updateMenuItem: (staffToken: string, rid: string, itemId: string, body: Record<string, unknown>) =>
    requestJson<{ item: MenuItem }>(`/api/restaurants/${rid}/menu-items/${itemId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${staffToken}` },
      body: JSON.stringify(body),
    }),
  getInventory: (staffToken: string, rid: string) =>
    requestJson<{
      ingredients: Ingredient[];
      menuItems: {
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
    }>(`/api/restaurants/${rid}/inventory`, {
      headers: { Authorization: `Bearer ${staffToken}` },
    }),
  adjustStock: (
    staffToken: string,
    rid: string,
    body: {
      targetType: 'ingredient' | 'menu_item';
      targetId: string;
      deltaQty: number;
      type: string;
      reason: string;
    }
  ) =>
    requestJson<{ movement: InventoryMovement }>(
      `/api/restaurants/${rid}/inventory/movements`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify(body),
      }
    ),
  getDashboard: (staffToken: string, rid: string) =>
    requestJson<DashboardPayload>(`/api/restaurants/${rid}/dashboard`, {
      headers: { Authorization: `Bearer ${staffToken}` },
    }),
  updateSettings: (staffToken: string, rid: string, body: Record<string, unknown>) =>
    requestJson<{ restaurant: Restaurant }>(`/api/restaurants/${rid}/settings`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${staffToken}` },
      body: JSON.stringify(body),
    }),
  getStaff: (staffToken: string, rid: string) =>
    requestJson<{ staff: PublicStaffMember[]; roleDefaults: Record<string, string[]> }>(
      `/api/restaurants/${rid}/staff`,
      { headers: { Authorization: `Bearer ${staffToken}` } }
    ),
  updateStaff: (staffToken: string, rid: string, staffId: string, body: Record<string, unknown>) =>
    requestJson<{ staff: PublicStaffMember }>(`/api/restaurants/${rid}/staff/${staffId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${staffToken}` },
      body: JSON.stringify(body),
    }),
  getAuditLogs: (staffToken: string, rid: string) =>
    requestJson<{ logs: AuditLog[] }>(`/api/restaurants/${rid}/audit`, {
      headers: { Authorization: `Bearer ${staffToken}` },
    }),
  getSuperAdminOverview: (staffToken: string) =>
    requestJson<SuperAdminOverviewPayload>('/api/super-admin/overview', {
      headers: { Authorization: `Bearer ${staffToken}` },
    }),
  changeRestaurantStatus: (
    staffToken: string,
    rid: string,
    status: string,
    reason: string
  ) =>
    requestJson<{ restaurant: Restaurant }>(
      `/api/super-admin/restaurants/${rid}/status`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({ status, reason }),
      }
    ),
  runIsolationTest: (staffToken: string) =>
    requestJson<{
      testedActor: string;
      targetRestaurant: string;
      blocked: boolean;
      result: string;
      detail: string;
    }>('/api/super-admin/isolation-test', {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}` },
    }),
  runRevokedQrTest: (staffToken: string) =>
    requestJson<{
      testedToken: string;
      blocked: boolean;
      result: string;
      detail: string;
    }>('/api/super-admin/revoked-qr-test', {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}` },
    }),
  submitStaffOrder: (
    staffToken: string,
    rid: string,
    body: { tableId: string; items: CartItemInput[]; idempotencyKey: string; guestCount?: number }
  ) =>
    requestJson<{ order: Order; duplicate: boolean }>(`/api/restaurants/${rid}/orders/staff`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${staffToken}`,
        'idempotency-key': body.idempotencyKey,
      },
      body: JSON.stringify(body),
    }),
  getNotifications: (staffToken: string, rid: string) =>
    requestJson<{ notifications: AppNotification[] }>(
      `/api/restaurants/${rid}/notifications`,
      { headers: { Authorization: `Bearer ${staffToken}` } }
    ),
  markNotificationRead: (staffToken: string, rid: string, nid: string) =>
    requestJson<{ ok: boolean }>(`/api/restaurants/${rid}/notifications/${nid}/read`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}` },
    }),
  markAllNotificationsRead: (staffToken: string, rid: string) =>
    requestJson<{ ok: boolean }>(`/api/restaurants/${rid}/notifications/read-all`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}` },
    }),
  getAssignments: (staffToken: string, rid: string) =>
    requestJson<{ assignments: WaiterAssignment[] }>(
      `/api/restaurants/${rid}/assignments`,
      { headers: { Authorization: `Bearer ${staffToken}` } }
    ),
  assignWaiter: (
    staffToken: string,
    rid: string,
    body: { userId: string; tableId: string; serviceDate: string; serviceLabel: string }
  ) =>
    requestJson<{ assignment: WaiterAssignment }>(`/api/restaurants/${rid}/assignments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}` },
      body: JSON.stringify(body),
    }),
  issueCreditNote: (staffToken: string, rid: string, billId: string, reason: string) =>
    requestJson<{ creditNote: Invoice }>(`/api/restaurants/${rid}/bills/${billId}/credit-note`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}` },
      body: JSON.stringify({ reason }),
    }),
  getReadiness: (staffToken: string, rid: string) =>
    requestJson<{ readiness: RestaurantReadiness }>(`/api/restaurants/${rid}/readiness`, {
      headers: { Authorization: `Bearer ${staffToken}` },
    }),
};
