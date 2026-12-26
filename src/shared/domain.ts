import type {
  CartItemInput,
  Ingredient,
  KitchenTicket,
  KitchenTicketStatus,
  MenuItem,
  MobileMoneyOperator,
  Order,
  OrderItemSnapshot,
  OrderStatus,
  Payment,
  PaymentMethod,
  Permission,
  ReadinessCheckItem,
  Refund,
  RestaurantReadiness,
  Role,
  SelectedOptionSnapshot,
  StockUnit,
  TableSession,
  VerificationStatus,
} from './types';

export const ROLE_DEFAULT_PERMISSIONS: Record<Role, Permission[]> = {
  super_admin: [
    'platform.manage',
    'audit.read',
    'reports.read',
    'orders.read',
    'tables.read',
    'menu.read',
    'stock.read',
    'bills.read',
  ],
  owner: [
    'orders.read',
    'orders.validate',
    'orders.cancel',
    'kitchen.read',
    'menu.read',
    'menu.write',
    'menu.price',
    'tables.read',
    'tables.write',
    'qr.manage',
    'requests.manage',
    'stock.read',
    'stock.adjust',
    'bills.read',
    'payments.create',
    'payments.refund',
    'cash.close',
    'reports.read',
    'reports.export',
    'staff.manage',
    'settings.manage',
    'audit.read',
  ],
  restaurant_admin: [
    'orders.read',
    'orders.validate',
    'orders.cancel',
    'kitchen.read',
    'kitchen.manage',
    'menu.read',
    'menu.write',
    'menu.price',
    'tables.read',
    'tables.write',
    'qr.manage',
    'requests.manage',
    'stock.read',
    'stock.adjust',
    'bills.read',
    'payments.create',
    'payments.refund',
    'cash.close',
    'reports.read',
    'reports.export',
    'staff.manage',
    'settings.manage',
    'audit.read',
  ],
  manager: [
    'orders.read',
    'orders.validate',
    'orders.cancel',
    'kitchen.read',
    'menu.read',
    'menu.write',
    'tables.read',
    'tables.write',
    'qr.manage',
    'requests.manage',
    'stock.read',
    'stock.adjust',
    'bills.read',
    'payments.create',
    'reports.read',
    'reports.export',
    'audit.read',
  ],
  waiter: [
    'orders.read',
    'orders.create',
    'orders.validate',
    'tables.read',
    'requests.manage',
    'menu.read',
    'bills.read',
  ],
  kitchen: ['kitchen.read', 'kitchen.manage', 'orders.read', 'menu.read'],
  cashier: [
    'orders.read',
    'bills.read',
    'payments.create',
    'payments.refund',
    'cash.close',
    'tables.read',
    'reports.read',
  ],
};

export function hasPermission(
  userPermissions: Permission[],
  required: Permission
): boolean {
  return userPermissions.includes(required);
}

/** Integer XAF formatting without floating point drift */
export function assertIntegerXAF(amount: number, label = 'Montant XAF'): number {
  if (!Number.isInteger(amount) || amount < 0) {
    throw new Error(`${label} invalide : doit être un entier XAF >= 0.`);
  }
  return amount;
}

export function formatXAF(amount: number): string {
  const safe = Math.round(Number.isFinite(amount) ? amount : 0);
  const formatted = safe
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
  return `${formatted} XAF`;
}

export function formatInvoiceNumber(
  prefix: string,
  year: number,
  sequence: number
): string {
  return `${prefix}-${year}-${String(sequence).padStart(5, '0')}`;
}

export function formatOrderNumber(sequence: number): string {
  return `CMD-${String(sequence).padStart(4, '0')}`;
}

/** Strict order lifecycle state machine (Cahier des Charges §19) */
export const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  submitted: ['pending_validation', 'accepted', 'refused', 'cancelled'],
  pending_validation: ['accepted', 'refused', 'cancelled'],
  accepted: ['in_preparation', 'partially_ready', 'ready', 'cancelled'],
  in_preparation: ['partially_ready', 'ready', 'cancelled'],
  partially_ready: ['in_preparation', 'ready', 'in_service', 'cancelled'],
  ready: ['in_service', 'served', 'cancelled'],
  in_service: ['served', 'cancelled'],
  served: [],
  refused: [],
  cancelled: [],
};

export function canTransitionOrderStatus(
  from: OrderStatus,
  to: OrderStatus
): boolean {
  return ALLOWED_ORDER_TRANSITIONS[from]?.includes(to) ?? false;
}

export const ALLOWED_TICKET_TRANSITIONS: Record<
  KitchenTicketStatus,
  KitchenTicketStatus[]
> = {
  pending: ['accepted', 'in_preparation', 'cancelled'],
  accepted: ['in_preparation', 'ready', 'cancelled'],
  in_preparation: ['ready', 'cancelled'],
  ready: ['served', 'cancelled'],
  served: [],
  cancelled: [],
};

export function canTransitionTicketStatus(
  from: KitchenTicketStatus,
  to: KitchenTicketStatus
): boolean {
  return ALLOWED_TICKET_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Derive parent order status from its linked station kitchen tickets */
export function deriveOrderStatusFromTickets(
  ticketStatuses: KitchenTicketStatus[],
  currentOrderStatus: OrderStatus
): OrderStatus {
  if (
    currentOrderStatus === 'cancelled' ||
    currentOrderStatus === 'refused' ||
    currentOrderStatus === 'served'
  ) {
    return currentOrderStatus;
  }
  const active = ticketStatuses.filter((s) => s !== 'cancelled');
  if (active.length === 0) return 'cancelled';
  if (active.every((s) => s === 'served')) return 'served';
  if (active.every((s) => s === 'ready' || s === 'served')) return 'ready';
  if (active.some((s) => s === 'ready' || s === 'served')) {
    return 'partially_ready';
  }
  if (active.some((s) => s === 'in_preparation')) return 'in_preparation';
  if (active.some((s) => s === 'accepted')) return 'accepted';
  return currentOrderStatus;
}

/** Validate option groups and compute authoritative extra price */
export function validateAndResolveOptions(
  item: MenuItem,
  selectedOptionIds: { groupId: string; optionId: string }[]
): { snapshots: SelectedOptionSnapshot[]; optionsTotalXaf: number } {
  const byGroup = new Map<string, string[]>();
  for (const sel of selectedOptionIds || []) {
    const arr = byGroup.get(sel.groupId) ?? [];
    if (!arr.includes(sel.optionId)) {
      arr.push(sel.optionId);
    }
    byGroup.set(sel.groupId, arr);
  }

  // Reject unknown groups
  for (const groupId of byGroup.keys()) {
    if (!item.optionGroups.some((g) => g.id === groupId)) {
      throw new Error(`Groupe d'options invalide pour "${item.name}".`);
    }
  }

  const snapshots: SelectedOptionSnapshot[] = [];
  let optionsTotalXaf = 0;

  for (const group of item.optionGroups) {
    const chosenIds = byGroup.get(group.id) ?? [];
    const effectiveMin = group.required ? Math.max(1, group.minSelect) : group.minSelect;

    if (chosenIds.length < effectiveMin) {
      throw new Error(
        `Veuillez sélectionner au moins ${effectiveMin} option(s) dans "${group.name}" pour "${item.name}".`
      );
    }
    if (group.maxSelect > 0 && chosenIds.length > group.maxSelect) {
      throw new Error(
        `Maximum ${group.maxSelect} choix autorisé(s) dans "${group.name}" pour "${item.name}".`
      );
    }

    for (const optId of chosenIds) {
      const opt = group.options.find((o) => o.id === optId);
      if (!opt) {
        throw new Error(`Option inconnue dans "${group.name}" pour "${item.name}".`);
      }
      if (!opt.available) {
        throw new Error(`L'option "${opt.label}" n'est plus disponible.`);
      }
      const delta = assertIntegerXAF(opt.priceDeltaXaf, `Supplément ${opt.label}`);
      snapshots.push({
        groupId: group.id,
        groupName: group.name,
        optionId: opt.id,
        optionLabel: opt.label,
        priceDeltaXaf: delta,
      });
      optionsTotalXaf += delta;
    }
  }

  return { snapshots, optionsTotalXaf };
}

/** Authoritative server-side order line & total computation (ignores client prices) */
export function computeOrderSnapshot(
  catalog: MenuItem[],
  cartItems: CartItemInput[],
  idGenerator: () => string
): { lines: OrderItemSnapshot[]; subtotalXaf: number; totalXaf: number } {
  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    throw new Error('Le panier est vide.');
  }

  const lines: OrderItemSnapshot[] = [];
  let subtotalXaf = 0;

  for (const entry of cartItems) {
    const item = catalog.find((m) => m.id === entry.itemId);
    if (!item) {
      throw new Error('Un article du panier n’existe plus dans la carte.');
    }
    if (item.availability !== 'available') {
      throw new Error(`"${item.name}" est actuellement indisponible ou épuisé.`);
    }
    if (!Number.isInteger(entry.quantity) || entry.quantity < 1 || entry.quantity > 50) {
      throw new Error(`Quantité invalide pour "${item.name}".`);
    }

    const { snapshots, optionsTotalXaf } = validateAndResolveOptions(
      item,
      entry.selectedOptionIds
    );

    const unitPriceXaf = assertIntegerXAF(item.priceXaf, item.name);
    const lineTotalXaf = (unitPriceXaf + optionsTotalXaf) * entry.quantity;
    subtotalXaf += lineTotalXaf;

    lines.push({
      id: idGenerator(),
      itemId: item.id,
      name: item.name,
      stationId: item.stationId,
      unitPriceXaf,
      optionsTotalXaf,
      quantity: entry.quantity,
      lineTotalXaf,
      selectedOptions: snapshots,
      note: (entry.note ?? '').trim().slice(0, 200),
      allergens: [...item.allergens],
      participantName: entry.participantName?.trim().slice(0, 60),
    });
  }

  return { lines, subtotalXaf, totalXaf: subtotalXaf };
}

/** Explicit unit conversion (Cahier des Charges §25) */
export function convertQuantity(
  quantity: number,
  fromUnit: StockUnit,
  toUnit: StockUnit
): number {
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new Error('La quantité doit être un nombre positif.');
  }
  if (fromUnit === toUnit) return quantity;

  if (fromUnit === 'kg' && toUnit === 'g') return quantity * 1000;
  if (fromUnit === 'g' && toUnit === 'kg') return quantity / 1000;
  if (fromUnit === 'L' && toUnit === 'ml') return quantity * 1000;
  if (fromUnit === 'ml' && toUnit === 'L') return quantity / 1000;

  throw new Error(`Conversion d'unité incompatible : ${fromUnit} → ${toUnit}.`);
}

export interface StockCheckResult {
  menuItemDeltas: { itemId: string; quantity: number }[];
  ingredientDeltas: { ingredientId: string; quantity: number; unit: StockUnit }[];
}

/** Anti-overselling reservation check against current balances */
export function planStockReservation(
  catalog: MenuItem[],
  ingredients: Ingredient[],
  lines: OrderItemSnapshot[]
): StockCheckResult {
  const itemNeeds = new Map<string, number>();
  const ingredientNeeds = new Map<string, number>();

  for (const line of lines) {
    const item = catalog.find((m) => m.id === line.itemId);
    if (!item) continue;

    if (item.trackFinishedStock) {
      itemNeeds.set(item.id, (itemNeeds.get(item.id) ?? 0) + line.quantity);
    }

    for (const r of item.recipe) {
      const ing = ingredients.find((i) => i.id === r.ingredientId);
      if (!ing) continue;
      const converted = convertQuantity(r.quantity * line.quantity, r.unit, ing.unit);
      ingredientNeeds.set(ing.id, (ingredientNeeds.get(ing.id) ?? 0) + converted);
    }
  }

  const menuItemDeltas: { itemId: string; quantity: number }[] = [];
  for (const [itemId, needed] of itemNeeds.entries()) {
    const item = catalog.find((m) => m.id === itemId)!;
    const available = item.finishedStockPhysical - item.finishedStockReserved;
    if (available < needed) {
      throw new Error(
        `Stock insuffisant pour "${item.name}" : ${Math.max(0, available)} portion(s) disponible(s).`
      );
    }
    menuItemDeltas.push({ itemId, quantity: needed });
  }

  const ingredientDeltas: { ingredientId: string; quantity: number; unit: StockUnit }[] = [];
  for (const [ingredientId, needed] of ingredientNeeds.entries()) {
    const ing = ingredients.find((i) => i.id === ingredientId)!;
    const available = Number((ing.physicalQty - ing.reservedQty).toFixed(4));
    const roundedNeed = Number(needed.toFixed(4));
    if (available + 1e-9 < roundedNeed) {
      throw new Error(
        `Ingrédient insuffisant ("${ing.name}") : disponible ${Math.max(0, available)} ${ing.unit}, requis ${roundedNeed} ${ing.unit}.`
      );
    }
    ingredientDeltas.push({
      ingredientId,
      quantity: roundedNeed,
      unit: ing.unit,
    });
  }

  return { menuItemDeltas, ingredientDeltas };
}

/** Integer XAF tax computation in basis points (0 = no invented tax, 1800 = 18%) */
export function computeTaxXaf(subtotalXaf: number, taxRateBps = 0): number {
  const safeSub = assertIntegerXAF(subtotalXaf, 'Sous-total XAF');
  if (!Number.isInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 5000) {
    throw new Error('Taux de taxe invalide (doit être un entier entre 0 et 5000 bps).');
  }
  if (taxRateBps === 0) return 0;
  return Math.round((safeSub * taxRateBps) / 10000);
}

/** Bill balance & multi-payment computation (integer XAF, §22 & §24) */
export function computeBillFinancials(
  orders: Order[],
  payments: Payment[],
  refunds: Refund[],
  taxRateBps = 0
): {
  subtotalXaf: number;
  taxXaf: number;
  totalXaf: number;
  paidXaf: number;
  refundedXaf: number;
  netPaidXaf: number;
  balanceXaf: number;
} {
  const billableOrders = orders.filter(
    (o) =>
      o.status !== 'refused' &&
      o.status !== 'cancelled' &&
      o.status !== 'pending_validation' &&
      o.status !== 'submitted'
  );
  const subtotalXaf = billableOrders.reduce((acc, o) => acc + o.subtotalXaf, 0);
  const taxXaf = computeTaxXaf(subtotalXaf, taxRateBps);
  const totalXaf = subtotalXaf + taxXaf;
  const paidXaf = payments
    .filter((p) => p.verificationStatus !== 'rejected')
    .reduce((acc, p) => acc + p.amountXaf, 0);
  const refundedXaf = refunds.reduce((acc, r) => acc + r.amountXaf, 0);
  const netPaidXaf = Math.max(0, paidXaf - refundedXaf);
  const balanceXaf = Math.max(0, totalXaf - netPaidXaf);
  return { subtotalXaf, taxXaf, totalXaf, paidXaf, refundedXaf, netPaidXaf, balanceXaf };
}

/** Explicit French status label for manual Mobile Money (V2 §13) */
export function getMobileMoneyStatusLabel(status: VerificationStatus): string {
  switch (status) {
    case 'pending':
      return 'Déclaré (à vérifier)';
    case 'verified':
      return 'Vérifié';
    case 'rejected':
      return 'Rejeté';
  }
}

/** Derive active service window from restaurant opening hours */
export function deriveActiveService(
  hour: number,
  startHour: number,
  endHour: number
): 'Déjeuner' | 'Dîner' | 'Continu' | 'Hors service' {
  if (hour < startHour || hour >= endHour) return 'Hors service';
  if (hour >= 11 && hour < 16) return 'Déjeuner';
  if (hour >= 18 && hour <= endHour) return 'Dîner';
  return 'Continu';
}

/** Compute 8-point onboarding readiness checklist for a restaurant (V2 §23) */
export function computeRestaurantReadiness(input: {
  restaurantId: string;
  hasIdentity: boolean;
  hasHours: boolean;
  tablesCount: number;
  activeQrCount: number;
  categoriesCount: number;
  dishesCount: number;
  stationsCount: number;
  staffCount: number;
}): RestaurantReadiness {
  const checks: ReadinessCheckItem[] = [
    {
      key: 'identity',
      label: 'Identité & coordonnées',
      description: 'Nom commercial, ville, adresse et téléphone renseignés.',
      done: input.hasIdentity,
    },
    {
      key: 'hours',
      label: 'Horaires de service',
      description: 'Plage horaire et mode de validation définis.',
      done: input.hasHours,
    },
    {
      key: 'tables',
      label: 'Tables configurées',
      description: 'Au moins une table physique active en salle ou terrasse.',
      done: input.tablesCount > 0,
      count: input.tablesCount,
    },
    {
      key: 'qr',
      label: 'QR codes actifs',
      description: 'Au moins un jeton QR aléatoire généré et actif.',
      done: input.activeQrCount > 0,
      count: input.activeQrCount,
    },
    {
      key: 'categories',
      label: 'Catégories de carte',
      description: 'Au moins une catégorie active (entrées, grillades, boissons…).',
      done: input.categoriesCount > 0,
      count: input.categoriesCount,
    },
    {
      key: 'dishes',
      label: 'Plats publiés',
      description: 'Au moins un plat disponible avec prix entier XAF.',
      done: input.dishesCount > 0,
      count: input.dishesCount,
    },
    {
      key: 'stations',
      label: 'Stations cuisine',
      description: 'Au moins un poste de préparation (Grill, Cuisine chaude, Bar…).',
      done: input.stationsCount > 0,
      count: input.stationsCount,
    },
    {
      key: 'staff',
      label: 'Équipe active',
      description: 'Au moins un compte employé actif rattaché à l’établissement.',
      done: input.staffCount > 0,
      count: input.staffCount,
    },
  ];

  const score = checks.filter((c) => c.done).length;
  return {
    restaurantId: input.restaurantId,
    score,
    total: checks.length,
    ready: score === checks.length,
    checks,
  };
}

/** Sliding-window rate limiter for auth and QR endpoints (V2 §35) */
export function createSlidingWindowLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, number[]>();
  return {
    check(key: string, nowMs = Date.now()): { allowed: boolean; retryAfterSec: number } {
      const cutoff = nowMs - windowMs;
      const list = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);
      if (list.length >= maxRequests) {
        const oldest = list[0];
        const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
        buckets.set(key, list);
        return { allowed: false, retryAfterSec };
      }
      list.push(nowMs);
      buckets.set(key, list);
      if (buckets.size > 5000) {
        for (const [k, timestamps] of buckets.entries()) {
          if (timestamps.every((ts) => ts <= cutoff)) buckets.delete(k);
        }
      }
      return { allowed: true, retryAfterSec: 0 };
    },
  };
}

export function validateNewPayment(params: {
  balanceXaf: number;
  amountXaf: number;
  method: PaymentMethod;
  operator?: MobileMoneyOperator;
  reference?: string;
  existingReferences: string[];
}): void {
  const amount = assertIntegerXAF(params.amountXaf, 'Montant du paiement');
  if (amount <= 0) {
    throw new Error('Le montant du paiement doit être supérieur à 0 XAF.');
  }
  if (params.balanceXaf <= 0) {
    throw new Error('Cette addition est déjà intégralement soldée.');
  }
  if (amount > params.balanceXaf) {
    throw new Error(
      `Le paiement (${formatXAF(amount)}) dépasse le solde restant (${formatXAF(params.balanceXaf)}).`
    );
  }
  if (params.method === 'mobile_money') {
    if (!params.operator) {
      throw new Error('Veuillez sélectionner un opérateur Mobile Money.');
    }
    const cleanRef = (params.reference ?? '').trim();
    if (cleanRef.length < 4) {
      throw new Error('Veuillez saisir une référence Mobile Money valide (min. 4 caractères).');
    }
    const duplicate = params.existingReferences.some(
      (r) => r.trim().toUpperCase() === cleanRef.toUpperCase()
    );
    if (duplicate) {
      throw new Error(
        `La référence Mobile Money "${cleanRef}" a déjà été enregistrée. Vérifiez la transaction.`
      );
    }
  }
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value == null ? '' : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function formatElapsedTime(createdAtIso: string, nowMs = Date.now()): {
  label: string;
  minutes: number;
} {
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(createdAtIso).getTime()) / 1000));
  const min = Math.floor(diffSec / 60);
  const sec = diffSec % 60;
  return {
    label: `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`,
    minutes: min,
  };
}

export type TicketUrgencyLevel = 'none' | 'normal' | 'attention' | 'urgent';

/** Urgency indicator strictly limited to active non-ready/non-served/non-cancelled tickets */
export function getTicketUrgency(
  status: KitchenTicketStatus,
  elapsedMinutes: number,
  prepAlertMinutes: number
): TicketUrgencyLevel {
  if (status === 'ready' || status === 'served' || status === 'cancelled') {
    return 'none';
  }
  const threshold = Math.max(1, Math.round(prepAlertMinutes));
  if (elapsedMinutes >= threshold) return 'urgent';
  const attentionThreshold = Math.max(1, Math.floor(threshold * 0.7));
  if (elapsedMinutes >= attentionThreshold) return 'attention';
  return 'normal';
}

export interface ParticipantBreakdownRow {
  participantName: string;
  itemsCount: number;
  amountXaf: number;
}

/** Read-only indicative breakdown by Table Connect participant (never replaces the single central bill) */
export function computeParticipantBreakdown(orders: Order[]): ParticipantBreakdownRow[] {
  const billableOrders = orders.filter(
    (o) =>
      o.status !== 'refused' &&
      o.status !== 'cancelled' &&
      o.status !== 'pending_validation' &&
      o.status !== 'submitted'
  );
  const map = new Map<string, { itemsCount: number; amountXaf: number }>();

  for (const order of billableOrders) {
    for (const line of order.items) {
      const key = (line.participantName ?? '').trim() || 'Table / Invité';
      const prev = map.get(key) ?? { itemsCount: 0, amountXaf: 0 };
      map.set(key, {
        itemsCount: prev.itemsCount + line.quantity,
        amountXaf: prev.amountXaf + assertIntegerXAF(line.lineTotalXaf, line.name),
      });
    }
  }

  return Array.from(map.entries())
    .map(([participantName, data]) => ({
      participantName,
      itemsCount: data.itemsCount,
      amountXaf: data.amountXaf,
    }))
    .sort((a, b) => b.amountXaf - a.amountXaf);
}

export interface ExpeditionOrderSummary {
  orderId: string;
  orderNumber: string;
  tableId: string;
  tableLabel: string;
  source: 'individual' | 'shared' | 'staff';
  createdAt: string;
  totalCount: number;
  readyCount: number;
  servedCount: number;
  allReady: boolean;
  allServed: boolean;
  hasLate: boolean;
  tickets: {
    id: string;
    stationName: string;
    status: KitchenTicketStatus;
    itemsCount: number;
    itemsSummary: string;
    urgency: TicketUrgencyLevel;
    elapsedLabel: string;
  }[];
}

/** Aggregate kitchen tickets by order_id for KDS Passe / Expédition view */
export function aggregateOrderExpedition(
  tickets: KitchenTicket[],
  prepAlertMinutes: number,
  nowMs = Date.now()
): ExpeditionOrderSummary[] {
  const grouped = new Map<string, KitchenTicket[]>();
  for (const ticket of tickets) {
    if (ticket.status === 'cancelled') continue;
    const arr = grouped.get(ticket.orderId) ?? [];
    arr.push(ticket);
    grouped.set(ticket.orderId, arr);
  }

  const summaries: ExpeditionOrderSummary[] = [];
  for (const [orderId, group] of grouped.entries()) {
    const first = group[0];
    const enriched = group.map((t) => {
      const elapsed = formatElapsedTime(t.createdAt, nowMs);
      const urgency = getTicketUrgency(t.status, elapsed.minutes, prepAlertMinutes);
      return {
        id: t.id,
        stationName: t.stationName,
        status: t.status,
        itemsCount: t.items.reduce((sum, item) => sum + item.quantity, 0),
        itemsSummary: t.items.map((item) => `${item.quantity}× ${item.name}`).join(', '),
        urgency,
        elapsedLabel: elapsed.label,
      };
    });
    const totalCount = group.length;
    const readyCount = group.filter((t) => t.status === 'ready' || t.status === 'served').length;
    const servedCount = group.filter((t) => t.status === 'served').length;
    summaries.push({
      orderId,
      orderNumber: first.orderNumber,
      tableId: first.tableId,
      tableLabel: first.tableLabel,
      source: first.source ?? 'individual',
      createdAt: first.createdAt,
      totalCount,
      readyCount,
      servedCount,
      allReady: totalCount > 0 && readyCount === totalCount && servedCount < totalCount,
      allServed: totalCount > 0 && servedCount === totalCount,
      hasLate: enriched.some((t) => t.urgency === 'urgent'),
      tickets: enriched,
    });
  }

  return summaries.sort((a, b) => {
    if (a.allReady !== b.allReady) return a.allReady ? -1 : 1;
    if (a.hasLate !== b.hasLate) return a.hasLate ? -1 : 1;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
}

/** Average session duration in integer minutes (prefers closed sessions; falls back to active sessions) */
export function computeAverageSessionMinutes(
  sessions: TableSession[],
  nowMs = Date.now()
): number {
  const closed = sessions.filter((s) => s.status === 'closed' && s.closedAt);
  const sample = closed.length > 0 ? closed : sessions.filter((s) => s.status !== 'cancelled');
  if (sample.length === 0) return 0;

  let totalMinutes = 0;
  for (const s of sample) {
    const start = new Date(s.openedAt).getTime();
    const end = s.closedAt ? new Date(s.closedAt).getTime() : nowMs;
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      totalMinutes += (end - start) / 60000;
    }
  }
  return Math.round(totalMinutes / sample.length);
}

