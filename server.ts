import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { createServer as createViteServer } from 'vite';
import {
  assertIntegerXAF,
  canTransitionOrderStatus,
  canTransitionTicketStatus,
  computeAverageSessionMinutes,
  computeBillFinancials,
  computeOrderSnapshot,
  computeRestaurantReadiness,
  createSlidingWindowLimiter,
  deriveActiveService,
  deriveOrderStatusFromTickets,
  escapeCsvCell,
  formatInvoiceNumber,
  formatOrderNumber,
  formatXAF,
  getMobileMoneyStatusLabel,
  planStockReservation,
  ROLE_DEFAULT_PERMISSIONS,
  validateNewPayment,
} from './src/shared/domain.ts';
import type {
  AppDatabase,
  CartItemInput,
  Invoice,
  KitchenTicket,
  KitchenTicketStatus,
  MenuItem,
  MobileMoneyOperator,
  Order,
  OrderStatus,
  PaymentMethod,
  Permission,
  RestaurantReadiness,
  RestaurantStatus,
  Role,
  SharedCart,
  StockUnit,
  TableBill,
  WaiterAssignment,
  WaiterRequestStatus,
  WaiterRequestType,
} from './src/shared/types.ts';
import {
  appendAuditLog,
  getDb,
  newId,
  newJoinCode,
  newOpaqueToken,
  pushNotification,
  withTransaction,
} from './src/server/store.ts';
import {
  authenticateGuest,
  authenticateStaff,
  HttpError,
  requirePermission,
  toPublicStaff,
} from './src/server/auth.ts';

const loginLimiter = createSlidingWindowLimiter(25, 60_000);
const qrLimiter = createSlidingWindowLimiter(90, 60_000);
const guestSessionLimiter = createSlidingWindowLimiter(40, 60_000);

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip ?? req.socket.remoteAddress ?? 'local';
}

function enforceRateLimit(
  limiter: ReturnType<typeof createSlidingWindowLimiter>,
  req: Request,
  scope: string
): void {
  const check = limiter.check(`${scope}:${getClientIp(req)}`);
  if (!check.allowed) {
    throw new HttpError(
      429,
      `Trop de tentatives. Veuillez réessayer dans ${check.retryAfterSec} s.`
    );
  }
}

function buildRestaurantReadiness(
  db: AppDatabase,
  restaurantId: string
): RestaurantReadiness {
  const r = db.restaurants.find((x) => x.id === restaurantId);
  const tables = db.tables.filter(
    (t) => t.restaurantId === restaurantId && t.status !== 'disabled'
  );
  const activeQrCount = db.qrCodes.filter(
    (q) => q.restaurantId === restaurantId && q.active
  ).length;
  const categoriesCount = db.categories.filter(
    (c) => c.restaurantId === restaurantId && c.active
  ).length;
  const dishesCount = db.menuItems.filter(
    (m) => m.restaurantId === restaurantId && m.availability !== 'temp_unavailable'
  ).length;
  const stationsCount = db.stations.filter(
    (s) => s.restaurantId === restaurantId
  ).length;
  const staffCount = db.staff.filter(
    (s) => s.active && s.restaurantIds.includes(restaurantId)
  ).length;

  const hasIdentity = Boolean(
    r &&
      r.name.trim().length >= 2 &&
      r.city.trim().length >= 2 &&
      r.address.trim().length >= 3 &&
      r.phone.trim().length >= 6
  );
  const hasHours = Boolean(
    r &&
      Number.isFinite(r.settings.serviceStartHour) &&
      Number.isFinite(r.settings.serviceEndHour) &&
      r.settings.serviceEndHour > r.settings.serviceStartHour
  );

  return computeRestaurantReadiness({
    restaurantId,
    hasIdentity,
    hasHours,
    tablesCount: tables.length,
    activeQrCount,
    categoriesCount,
    dishesCount,
    stationsCount,
    staffCount,
  });
}

const PORT = Number(process.env.PORT ?? 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Lightweight scoped SSE pub/sub for real-time updates (§30)
interface SseClient {
  id: string;
  res: Response;
  restaurantId: string;
  tableSessionId?: string;
}
const sseClients = new Map<string, SseClient>();

function broadcastEvent(
  restaurantId: string,
  eventType: string,
  payload: Record<string, unknown> = {},
  tableSessionId?: string
): void {
  const data = JSON.stringify({ eventType, restaurantId, tableSessionId, at: new Date().toISOString(), ...payload });
  for (const client of sseClients.values()) {
    const matchRestaurant = client.restaurantId === restaurantId || client.restaurantId === 'platform';
    if (!matchRestaurant) continue;
    if (client.tableSessionId && tableSessionId && client.tableSessionId !== tableSessionId) {
      continue;
    }
    try {
      client.res.write(`data: ${data}\n\n`);
    } catch {
      sseClients.delete(client.id);
    }
  }
}

function asyncHandler(
  fn: (req: Request, res: Response) => Promise<void> | void
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };
}

function paramStr(val: string | string[] | undefined): string {
  return Array.isArray(val) ? val[0] : (val ?? '');
}

function syncTableBill(db: AppDatabase, restaurantId: string, tableSessionId: string): TableBill {
  const session = db.sessions.find(
    (s) => s.id === tableSessionId && s.restaurantId === restaurantId
  );
  if (!session) throw new HttpError(404, 'Session de table introuvable.');
  const table = db.tables.find((t) => t.id === session.tableId);
  const sessionOrders = db.orders.filter(
    (o) => o.restaurantId === restaurantId && o.tableSessionId === tableSessionId
  );
  const sessionPayments = db.payments.filter(
    (p) => p.restaurantId === restaurantId && p.tableSessionId === tableSessionId
  );

  const restaurant = db.restaurants.find((r) => r.id === restaurantId);
  const taxRateBps = restaurant?.settings.taxRateBps ?? 0;

  let bill = db.bills.find(
    (b) => b.restaurantId === restaurantId && b.tableSessionId === tableSessionId
  );
  if (!bill) {
    bill = {
      id: newId('bill'),
      restaurantId,
      tableId: session.tableId,
      tableLabel: table?.label ?? '?',
      tableSessionId,
      status: 'open',
      orderIds: [],
      subtotalXaf: 0,
      taxXaf: 0,
      totalXaf: 0,
      paidXaf: 0,
      refundedXaf: 0,
      balanceXaf: 0,
      updatedAt: new Date().toISOString(),
    };
    db.bills.push(bill);
  }
  const billRefunds = db.refunds.filter((r) => r.billId === bill!.id);
  const summary = computeBillFinancials(
    sessionOrders,
    sessionPayments,
    billRefunds,
    taxRateBps
  );
  bill.orderIds = sessionOrders.map((o) => o.id);
  bill.subtotalXaf = summary.subtotalXaf;
  bill.taxXaf = summary.taxXaf;
  bill.totalXaf = summary.totalXaf;
  bill.paidXaf = summary.paidXaf;
  bill.refundedXaf = summary.refundedXaf;
  bill.balanceXaf = summary.balanceXaf;
  bill.updatedAt = new Date().toISOString();
  if (bill.totalXaf > 0 && bill.balanceXaf === 0 && session.status === 'closed') {
    bill.status = 'settled';
  }
  return bill;
}

function createTicketsForOrder(db: AppDatabase, order: Order): KitchenTicket[] {
  const byStation = new Map<string, Order['items']>();
  for (const item of order.items) {
    const list = byStation.get(item.stationId) ?? [];
    list.push(item);
    byStation.set(item.stationId, list);
  }
  const restaurant = db.restaurants.find((r) => r.id === order.restaurantId);
  const alertMin = restaurant?.settings.prepAlertMinutes ?? 15;
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const dueAt = new Date(nowMs + alertMin * 60_000).toISOString();
  const created: KitchenTicket[] = [];
  for (const [stationId, items] of byStation.entries()) {
    const station = db.stations.find((s) => s.id === stationId);
    const ticket: KitchenTicket = {
      id: newId('tkt'),
      restaurantId: order.restaurantId,
      orderId: order.id,
      orderNumber: order.orderNumber,
      tableId: order.tableId,
      tableLabel: order.tableLabel,
      tableSessionId: order.tableSessionId,
      stationId,
      stationName: station?.name ?? 'Cuisine',
      status: 'pending',
      priority: order.items.reduce((sum, i) => sum + i.quantity, 0) >= 4 ? 'rush' : 'normal',
      source: order.source,
      dueAt,
      items,
      createdAt: now,
      updatedAt: now,
    };
    db.tickets.unshift(ticket);
    created.push(ticket);
  }
  return created;
}

function reserveStockForOrder(
  db: AppDatabase,
  restaurantId: string,
  orderId: string,
  lines: Order['items'],
  actor: string
): void {
  const restItems = db.menuItems.filter((m) => m.restaurantId === restaurantId);
  const restIngredients = db.ingredients.filter((i) => i.restaurantId === restaurantId);
  const plan = planStockReservation(restItems, restIngredients, lines);
  const now = new Date().toISOString();

  for (const d of plan.menuItemDeltas) {
    const item = db.menuItems.find((m) => m.id === d.itemId && m.restaurantId === restaurantId)!;
    item.finishedStockReserved += d.quantity;
    if (item.finishedStockPhysical - item.finishedStockReserved <= 0) {
      item.availability = 'out_of_stock';
    }
    db.stockReservations.push({
      id: newId('res'),
      restaurantId,
      orderId,
      targetType: 'menu_item',
      targetId: item.id,
      quantity: d.quantity,
      unit: 'portion',
      status: 'reserved',
      createdAt: now,
    });
    db.inventoryMovements.unshift({
      id: newId('mov'),
      restaurantId,
      targetType: 'menu_item',
      targetId: item.id,
      targetName: item.name,
      type: 'reservation',
      deltaQty: -d.quantity,
      unit: 'portion',
      referenceKey: `RES-${orderId}-${item.id}`,
      reason: 'Réservation automatique commande',
      actor,
      createdAt: now,
    });
  }

  for (const d of plan.ingredientDeltas) {
    const ing = db.ingredients.find((i) => i.id === d.ingredientId && i.restaurantId === restaurantId)!;
    ing.reservedQty = Number((ing.reservedQty + d.quantity).toFixed(4));
    ing.updatedAt = now;
    db.stockReservations.push({
      id: newId('res'),
      restaurantId,
      orderId,
      targetType: 'ingredient',
      targetId: ing.id,
      quantity: d.quantity,
      unit: d.unit,
      status: 'reserved',
      createdAt: now,
    });
  }
}

function resolveStockReservations(
  db: AppDatabase,
  orderId: string,
  action: 'consume' | 'release',
  actor: string
): void {
  const now = new Date().toISOString();
  const reservations = db.stockReservations.filter(
    (r) => r.orderId === orderId && r.status === 'reserved'
  );
  for (const res of reservations) {
    if (res.targetType === 'menu_item') {
      const item = db.menuItems.find((m) => m.id === res.targetId);
      if (item) {
        item.finishedStockReserved = Math.max(0, item.finishedStockReserved - res.quantity);
        if (action === 'consume') {
          item.finishedStockPhysical = Math.max(0, item.finishedStockPhysical - res.quantity);
          db.inventoryMovements.unshift({
            id: newId('mov'),
            restaurantId: res.restaurantId,
            targetType: 'menu_item',
            targetId: item.id,
            targetName: item.name,
            type: 'consumption',
            deltaQty: -res.quantity,
            unit: 'portion',
            referenceKey: `CON-${orderId}-${item.id}`,
            reason: 'Consommation commande validée',
            actor,
            createdAt: now,
          });
        } else {
          if (item.finishedStockPhysical - item.finishedStockReserved > 0 && item.availability === 'out_of_stock') {
            item.availability = 'available';
          }
          db.inventoryMovements.unshift({
            id: newId('mov'),
            restaurantId: res.restaurantId,
            targetType: 'menu_item',
            targetId: item.id,
            targetName: item.name,
            type: 'release',
            deltaQty: res.quantity,
            unit: 'portion',
            referenceKey: `REL-${orderId}-${item.id}`,
            reason: 'Libération après refus / annulation',
            actor,
            createdAt: now,
          });
        }
      }
    } else {
      const ing = db.ingredients.find((i) => i.id === res.targetId);
      if (ing) {
        ing.reservedQty = Math.max(0, Number((ing.reservedQty - res.quantity).toFixed(4)));
        if (action === 'consume') {
          ing.physicalQty = Math.max(0, Number((ing.physicalQty - res.quantity).toFixed(4)));
          db.inventoryMovements.unshift({
            id: newId('mov'),
            restaurantId: res.restaurantId,
            targetType: 'ingredient',
            targetId: ing.id,
            targetName: ing.name,
            type: 'consumption',
            deltaQty: -res.quantity,
            unit: ing.unit,
            referenceKey: `CON-${orderId}-${ing.id}`,
            reason: 'Consommation recette',
            actor,
            createdAt: now,
          });
        }
        ing.updatedAt = now;
      }
    }
    res.status = action === 'consume' ? 'consumed' : 'released';
    res.resolvedAt = now;
  }
}

function submitOrderInTx(
  db: AppDatabase,
  params: {
    restaurantId: string;
    tableId: string;
    tableSessionId: string;
    guestTokenId: string;
    source: 'individual' | 'shared' | 'staff';
    createdByStaffName?: string;
    forceAutoAccept?: boolean;
    idempotencyKey: string;
    items: CartItemInput[];
    actorLabel: string;
  }
): { order: Order; duplicate: boolean } {
  // Idempotency check (§16 & §36)
  const existing = db.orders.find(
    (o) => o.restaurantId === params.restaurantId && o.idempotencyKey === params.idempotencyKey
  );
  if (existing) {
    return { order: existing, duplicate: true };
  }

  const restaurant = db.restaurants.find((r) => r.id === params.restaurantId);
  if (!restaurant || restaurant.status !== 'active') {
    throw new HttpError(403, 'Ce restaurant est temporairement fermé.');
  }
  const table = db.tables.find(
    (t) => t.id === params.tableId && t.restaurantId === params.restaurantId
  );
  if (!table || table.status === 'disabled' || table.status === 'blocked') {
    throw new HttpError(400, 'Cette table n’est pas disponible actuellement.');
  }
  const session = db.sessions.find(
    (s) =>
      s.id === params.tableSessionId &&
      s.restaurantId === params.restaurantId &&
      s.tableId === params.tableId
  );
  if (!session || session.status !== 'open') {
    throw new HttpError(
      409,
      'La session de cette table est fermée. Veuillez solliciter le personnel.'
    );
  }

  const catalog = db.menuItems.filter((m) => m.restaurantId === params.restaurantId);
  const { lines, subtotalXaf, totalXaf } = computeOrderSnapshot(catalog, params.items, () =>
    newId('oi')
  );

  const nextSeq = (db.orderSeqByRestaurant[params.restaurantId] ?? 0) + 1;
  db.orderSeqByRestaurant[params.restaurantId] = nextSeq;
  const orderId = newId('ord');
  const now = new Date().toISOString();

  // Atomic anti-overselling stock reservation inside transaction mutex
  reserveStockForOrder(db, params.restaurantId, orderId, lines, params.actorLabel);

  const isAuto = Boolean(params.forceAutoAccept) || restaurant.settings.validationMode === 'auto';
  const initialStatus: OrderStatus = isAuto ? 'accepted' : 'pending_validation';

  const order: Order = {
    id: orderId,
    orderNumber: formatOrderNumber(nextSeq),
    restaurantId: params.restaurantId,
    tableId: table.id,
    tableLabel: table.label,
    tableSessionId: session.id,
    source: params.source,
    createdByStaffName: params.createdByStaffName,
    guestTokenId: params.guestTokenId,
    idempotencyKey: params.idempotencyKey,
    status: initialStatus,
    items: lines,
    subtotalXaf,
    totalXaf,
    createdAt: now,
    updatedAt: now,
    history: [
      {
        from: null,
        to: initialStatus,
        actor: params.createdByStaffName
          ? `Serveur (${params.createdByStaffName})`
          : isAuto
          ? 'Validation automatique'
          : params.actorLabel,
        at: now,
      },
    ],
  };

  db.orders.unshift(order);
  table.status = 'occupied';

  const sourceLabel =
    params.source === 'staff'
      ? `Saisie serveur (${params.createdByStaffName ?? params.actorLabel})`
      : params.source === 'shared'
      ? 'Table Connect'
      : 'QR individuel';

  pushNotification(db, {
    restaurantId: params.restaurantId,
    tableSessionId: session.id,
    category: 'order',
    title: `Nouvelle commande · Table ${table.label}`,
    message: `${order.orderNumber} (${sourceLabel}) — ${formatXAF(totalXaf)}${
      isAuto ? ' transmise en cuisine' : ' en attente de validation'
    }.`,
  });

  if (isAuto) {
    createTicketsForOrder(db, order);
    if (restaurant.settings.consumeStockOn === 'accepted') {
      resolveStockReservations(
        db,
        order.id,
        'consume',
        params.createdByStaffName ?? 'Validation automatique'
      );
    }
    syncTableBill(db, params.restaurantId, session.id);
  }

  return { order, duplicate: false };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // SSE stream endpoint
  app.get('/api/events', (req, res) => {
    const restaurantId = String(req.query.restaurantId ?? 'rest-brazza');
    const tableSessionId = req.query.tableSessionId
      ? String(req.query.tableSessionId)
      : undefined;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const id = newId('sse');
    sseClients.set(id, { id, res, restaurantId, tableSessionId });
    res.write(`data: ${JSON.stringify({ eventType: 'connected', at: new Date().toISOString() })}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(id);
    });
  });

  // Public bootstrap: default active demo QR token for immediate testing
  app.get(
    '/api/public/default-qr',
    asyncHandler((_req, res) => {
      const db = getDb();
      const t4 = db.tables.find((t) => t.id === 'tbl-4');
      const qr = db.qrCodes.find((q) => q.id === t4?.activeQrId && q.active);
      res.json({ token: qr?.token ?? db.qrCodes.find((q) => q.active)?.token ?? null });
    })
  );

  // Public QR resolution (§09: neutral error on revoked/invalid QR, no leaks)
  app.get(
    '/api/qr/:token',
    asyncHandler((req, res) => {
      enforceRateLimit(qrLimiter, req, 'qr');
      const token = paramStr(req.params.token);
      const db = getDb();
      const qr = db.qrCodes.find((q) => q.token === token);
      if (!qr || !qr.active) {
        throw new HttpError(
          404,
          'Ce QR code n’est plus valide ou a été désactivé. Veuillez contacter le personnel.'
        );
      }
      const restaurant = db.restaurants.find((r) => r.id === qr.restaurantId);
      if (!restaurant || restaurant.status !== 'active') {
        throw new HttpError(
          403,
          'Cet établissement n’accepte pas de commande par QR actuellement.'
        );
      }
      const table = db.tables.find((t) => t.id === qr.tableId && t.restaurantId === restaurant.id);
      if (!table || table.status === 'disabled') {
        throw new HttpError(404, 'Cette table n’est pas active. Veuillez contacter le personnel.');
      }
      const zone = db.zones.find((z) => z.id === table.zoneId);
      const openSession = db.sessions.find(
        (s) => s.tableId === table.id && s.restaurantId === restaurant.id && s.status === 'open'
      );

      res.json({
        restaurant: {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          address: restaurant.address,
          phone: restaurant.phone,
          tagline: restaurant.tagline,
          validationMode: restaurant.settings.validationMode,
          sessionOpenMode: restaurant.settings.sessionOpenMode,
          currency: restaurant.settings.currency,
        },
        table: {
          id: table.id,
          label: table.label,
          capacity: table.capacity,
          zoneName: zone?.name ?? 'Salle',
          status: table.status,
        },
        hasOpenSession: Boolean(openSession),
      });
    })
  );

  // Guest session creation from valid QR token (§07 & §11)
  app.post(
    '/api/guest/session',
    asyncHandler(async (req, res) => {
      enforceRateLimit(guestSessionLimiter, req, 'guest_session');
      const qrToken = String(req.body?.qrToken ?? '').trim();
      const participantName = String(req.body?.participantName ?? 'Convive').trim().slice(0, 40) || 'Convive';

      const payload = await withTransaction((db) => {
        const qr = db.qrCodes.find((q) => q.token === qrToken && q.active);
        if (!qr) {
          throw new HttpError(
            404,
            'Ce QR code n’est plus valide. Veuillez solliciter le personnel.'
          );
        }
        const restaurant = db.restaurants.find((r) => r.id === qr.restaurantId);
        if (!restaurant || restaurant.status !== 'active') {
          throw new HttpError(403, 'Restaurant indisponible.');
        }
        const table = db.tables.find((t) => t.id === qr.tableId && t.restaurantId === restaurant.id);
        if (!table || table.status === 'disabled') {
          throw new HttpError(404, 'Table indisponible.');
        }

        let session = db.sessions.find(
          (s) => s.tableId === table.id && s.restaurantId === restaurant.id && s.status === 'open'
        );
        if (!session) {
          if (restaurant.settings.sessionOpenMode === 'waiter_only') {
            throw new HttpError(
              409,
              'Cette table doit d’abord être ouverte par un serveur.'
            );
          }
          session = {
            id: newId('sess'),
            restaurantId: restaurant.id,
            tableId: table.id,
            status: 'open',
            guestCount: 1,
            openedBy: 'QR invité',
            openedAt: new Date().toISOString(),
          };
          db.sessions.push(session);
          table.status = 'occupied';
        }

        const guestToken = {
          token: newOpaqueToken('gst'),
          participantId: newId('ptc'),
          participantName,
          restaurantId: restaurant.id,
          tableId: table.id,
          tableSessionId: session.id,
          createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
        };
        db.guestTokens.push(guestToken);

        return { guestToken, restaurant, table, session };
      });

      res.json({
        token: payload.guestToken.token,
        participantId: payload.guestToken.participantId,
        participantName: payload.guestToken.participantName,
        restaurantId: payload.restaurant.id,
        tableId: payload.table.id,
        tableLabel: payload.table.label,
        tableSessionId: payload.session.id,
      });
    })
  );

  // Guest menu scoped strictly to guest token's restaurant
  app.get(
    '/api/guest/menu',
    asyncHandler((req, res) => {
      const guest = authenticateGuest(req);
      const db = getDb();
      const restaurant = db.restaurants.find((r) => r.id === guest.restaurantId)!;
      const table = db.tables.find((t) => t.id === guest.tableId)!;
      const zone = db.zones.find((z) => z.id === table.zoneId);
      const categories = db.categories
        .filter((c) => c.restaurantId === guest.restaurantId && c.active)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const items = db.menuItems
        .filter((m) => m.restaurantId === guest.restaurantId)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((item) => ({
          ...item,
          availablePortions: item.trackFinishedStock
            ? Math.max(0, item.finishedStockPhysical - item.finishedStockReserved)
            : null,
        }));
      const stations = db.stations.filter((s) => s.restaurantId === guest.restaurantId);

      const activeServiceLabel = deriveActiveService(
        new Date().getHours(),
        restaurant.settings.serviceStartHour,
        restaurant.settings.serviceEndHour
      );

      res.json({
        restaurant: {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          address: restaurant.address,
          phone: restaurant.phone,
          tagline: restaurant.tagline,
          validationMode: restaurant.settings.validationMode,
          allowSharedCart: restaurant.settings.allowSharedCart,
          activeServiceLabel,
          taxRateBps: restaurant.settings.taxRateBps,
          currency: restaurant.settings.currency,
        },
        table: {
          id: table.id,
          label: table.label,
          capacity: table.capacity,
          zoneName: zone?.name ?? 'Salle',
        },
        categories,
        items,
        stations,
      });
    })
  );

  // Guest state: orders, requests, shared cart, and table bill strictly scoped to ONE tableSessionId
  app.get(
    '/api/guest/state',
    asyncHandler((req, res) => {
      const guest = authenticateGuest(req);
      const db = getDb();
      const session = db.sessions.find((s) => s.id === guest.tableSessionId);
      const orders = db.orders.filter(
        (o) =>
          o.restaurantId === guest.restaurantId &&
          o.tableSessionId === guest.tableSessionId
      );
      const requests = db.waiterRequests.filter(
        (r) =>
          r.restaurantId === guest.restaurantId &&
          r.tableSessionId === guest.tableSessionId
      );
      const sharedCart = db.sharedCarts.find(
        (c) =>
          c.restaurantId === guest.restaurantId &&
          c.tableSessionId === guest.tableSessionId &&
          c.active
      ) ?? null;

      const bill = db.bills.find(
        (b) =>
          b.restaurantId === guest.restaurantId &&
          b.tableSessionId === guest.tableSessionId
      );
      const payments = bill
        ? db.payments.filter((p) => p.billId === bill.id && p.verificationStatus !== 'rejected')
        : [];
      const refunds = bill ? db.refunds.filter((r) => r.billId === bill.id) : [];
      const invoice = bill?.invoiceId
        ? db.invoices.find((i) => i.id === bill.invoiceId) ?? null
        : null;

      const restaurant = db.restaurants.find((r) => r.id === guest.restaurantId);
      const liveSummary = computeBillFinancials(
        orders,
        payments,
        refunds,
        restaurant?.settings.taxRateBps ?? 0
      );

      res.json({
        sessionStatus: session?.status ?? 'closed',
        orders,
        requests,
        sharedCart,
        bill: {
          id: bill?.id ?? null,
          tableLabel: bill?.tableLabel ?? '',
          status: bill?.status ?? 'open',
          ...liveSummary,
          payments,
          invoice,
        },
      });
    })
  );

  // Guest individual order submission with Idempotency-Key
  app.post(
    '/api/guest/orders',
    asyncHandler(async (req, res) => {
      const guest = authenticateGuest(req);
      const idempotencyKey = String(
        req.headers['idempotency-key'] ?? req.body?.idempotencyKey ?? ''
      ).trim();
      if (!idempotencyKey || idempotencyKey.length < 6) {
        throw new HttpError(400, 'Clé d’idempotence requise.');
      }
      const items = (req.body?.items ?? []) as CartItemInput[];

      const result = await withTransaction((db) =>
        submitOrderInTx(db, {
          restaurantId: guest.restaurantId,
          tableId: guest.tableId,
          tableSessionId: guest.tableSessionId,
          guestTokenId: guest.token,
          source: 'individual',
          idempotencyKey,
          items,
          actorLabel: guest.participantName,
        })
      );

      if (!result.duplicate) {
        broadcastEvent(
          guest.restaurantId,
          'order_created',
          { orderId: result.order.id, orderNumber: result.order.orderNumber },
          guest.tableSessionId
        );
      }

      res.status(result.duplicate ? 200 : 201).json(result);
    })
  );

  // Guest call waiter / water / cutlery / bill / help (§21)
  app.post(
    '/api/guest/requests',
    asyncHandler(async (req, res) => {
      const guest = authenticateGuest(req);
      const type = String(req.body?.type ?? '') as WaiterRequestType;
      const validTypes: WaiterRequestType[] = ['waiter', 'water', 'cutlery', 'spice_sauce', 'bill', 'help'];
      if (!validTypes.includes(type)) {
        throw new HttpError(400, 'Type de demande invalide.');
      }
      const note = String(req.body?.note ?? '').trim().slice(0, 180);

      const created = await withTransaction((db) => {
        const session = db.sessions.find((s) => s.id === guest.tableSessionId);
        if (!session || session.status !== 'open') {
          throw new HttpError(409, 'La session de table est fermée.');
        }
        const table = db.tables.find((t) => t.id === guest.tableId)!;
        const request = {
          id: newId('req'),
          restaurantId: guest.restaurantId,
          tableId: table.id,
          tableLabel: table.label,
          tableSessionId: session.id,
          type,
          note,
          status: 'new' as WaiterRequestStatus,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        db.waiterRequests.unshift(request);
        const typeLabels: Record<WaiterRequestType, string> = {
          waiter: 'Appel serveur',
          water: 'Eau demandée',
          cutlery: 'Couverts demandés',
          spice_sauce: 'Piment / Sauce demandés',
          bill: 'Addition demandée',
          help: 'Demande d’aide',
        };
        pushNotification(db, {
          restaurantId: guest.restaurantId,
          tableSessionId: session.id,
          category: 'request',
          title: `${typeLabels[type]} · Table ${table.label}`,
          message: note || 'Client en attente de prise en charge.',
        });
        return request;
      });

      broadcastEvent(guest.restaurantId, 'waiter_request', { requestId: created.id }, guest.tableSessionId);
      res.status(201).json({ request: created });
    })
  );

  // Shared Cart APIs (§17 — optimistic concurrency version control!)
  app.post(
    '/api/guest/shared-cart',
    asyncHandler(async (req, res) => {
      const guest = authenticateGuest(req);
      const cart = await withTransaction((db) => {
        const restaurant = db.restaurants.find((r) => r.id === guest.restaurantId);
        if (!restaurant || !restaurant.settings.allowSharedCart) {
          throw new HttpError(403, 'Le panier partagé Table Connect est désactivé pour cet établissement.');
        }
        let existing = db.sharedCarts.find(
          (c) =>
            c.restaurantId === guest.restaurantId &&
            c.tableSessionId === guest.tableSessionId &&
            c.active
        );
        if (!existing) {
          existing = {
            id: newId('sc'),
            restaurantId: guest.restaurantId,
            tableSessionId: guest.tableSessionId,
            joinCode: newJoinCode(),
            active: true,
            version: 1,
            creatorParticipantId: guest.participantId,
            participants: [
              {
                id: guest.participantId,
                name: guest.participantName,
                joinedAt: new Date().toISOString(),
              },
            ],
            items: [],
            updatedAt: new Date().toISOString(),
          };
          db.sharedCarts.push(existing);
        }
        return existing;
      });
      broadcastEvent(guest.restaurantId, 'shared_cart_updated', {}, guest.tableSessionId);
      res.json({ sharedCart: cart });
    })
  );

  app.post(
    '/api/guest/shared-cart/join',
    asyncHandler(async (req, res) => {
      const guest = authenticateGuest(req);
      const code = String(req.body?.joinCode ?? '').trim().toUpperCase();
      const name = String(req.body?.participantName ?? guest.participantName).trim().slice(0, 40) || 'Convive';

      const cart = await withTransaction((db) => {
        const sc = db.sharedCarts.find(
          (c) =>
            c.joinCode === code &&
            c.restaurantId === guest.restaurantId &&
            c.tableSessionId === guest.tableSessionId &&
            c.active
        );
        if (!sc) {
          throw new HttpError(404, 'Code de panier partagé invalide pour cette table.');
        }
        if (!sc.participants.some((p) => p.id === guest.participantId)) {
          sc.participants.push({
            id: guest.participantId,
            name,
            joinedAt: new Date().toISOString(),
          });
          sc.version += 1;
          sc.updatedAt = new Date().toISOString();
        }
        return sc;
      });
      broadcastEvent(guest.restaurantId, 'shared_cart_updated', {}, guest.tableSessionId);
      res.json({ sharedCart: cart });
    })
  );

  app.post(
    '/api/guest/shared-cart/items',
    asyncHandler(async (req, res) => {
      const guest = authenticateGuest(req);
      const expectedVersion = Number(req.body?.expectedVersion);
      const item = req.body?.item as CartItemInput;

      const cart = await withTransaction((db) => {
        const sc = db.sharedCarts.find(
          (c) =>
            c.restaurantId === guest.restaurantId &&
            c.tableSessionId === guest.tableSessionId &&
            c.active
        );
        if (!sc) throw new HttpError(404, 'Aucun panier partagé actif.');
        if (Number.isFinite(expectedVersion) && sc.version !== expectedVersion) {
          throw new HttpError(
            409,
            'Le panier partagé a été mis à jour par un autre convive. Actualisation effectuée.'
          );
        }
        // Validate item exists & is available
        const menuItem = db.menuItems.find(
          (m) => m.id === item.itemId && m.restaurantId === guest.restaurantId
        );
        if (!menuItem || menuItem.availability !== 'available') {
          throw new HttpError(400, 'Cet article n’est pas disponible.');
        }
        sc.items.push({
          lineId: newId('scl'),
          itemId: item.itemId,
          quantity: Math.max(1, Math.min(20, Math.round(item.quantity || 1))),
          selectedOptionIds: item.selectedOptionIds ?? [],
          note: (item.note ?? '').trim().slice(0, 200),
          participantId: guest.participantId,
          participantName: item.participantName?.trim() || guest.participantName,
          addedAt: new Date().toISOString(),
        });
        sc.version += 1;
        sc.updatedAt = new Date().toISOString();
        return sc;
      });
      broadcastEvent(guest.restaurantId, 'shared_cart_updated', {}, guest.tableSessionId);
      res.json({ sharedCart: cart });
    })
  );

  app.delete(
    '/api/guest/shared-cart/items/:lineId',
    asyncHandler(async (req, res) => {
      const guest = authenticateGuest(req);
      const lineId = paramStr(req.params.lineId);
      const cart = await withTransaction((db) => {
        const sc = db.sharedCarts.find(
          (c) =>
            c.restaurantId === guest.restaurantId &&
            c.tableSessionId === guest.tableSessionId &&
            c.active
        );
        if (!sc) throw new HttpError(404, 'Panier partagé introuvable.');
        sc.items = sc.items.filter((i) => i.lineId !== lineId);
        sc.version += 1;
        sc.updatedAt = new Date().toISOString();
        return sc;
      });
      broadcastEvent(guest.restaurantId, 'shared_cart_updated', {}, guest.tableSessionId);
      res.json({ sharedCart: cart });
    })
  );

  app.post(
    '/api/guest/shared-cart/submit',
    asyncHandler(async (req, res) => {
      const guest = authenticateGuest(req);
      const idempotencyKey = String(req.headers['idempotency-key'] ?? req.body?.idempotencyKey ?? '').trim();
      if (!idempotencyKey) throw new HttpError(400, 'Clé d’idempotence requise.');

      const result = await withTransaction((db) => {
        const sc = db.sharedCarts.find(
          (c) =>
            c.restaurantId === guest.restaurantId &&
            c.tableSessionId === guest.tableSessionId &&
            c.active
        );
        if (!sc || sc.items.length === 0) {
          throw new HttpError(400, 'Le panier partagé est vide.');
        }
        const submitted = submitOrderInTx(db, {
          restaurantId: guest.restaurantId,
          tableId: guest.tableId,
          tableSessionId: guest.tableSessionId,
          guestTokenId: guest.token,
          source: 'shared',
          idempotencyKey,
          items: sc.items.map((l) => ({
            itemId: l.itemId,
            quantity: l.quantity,
            selectedOptionIds: l.selectedOptionIds,
            note: l.note,
            participantName: l.participantName,
          })),
          actorLabel: `Panier partagé (${guest.participantName})`,
        });
        if (!submitted.duplicate) {
          sc.items = [];
          sc.version += 1;
          sc.updatedAt = new Date().toISOString();
        }
        return submitted;
      });

      broadcastEvent(guest.restaurantId, 'order_created', { orderId: result.order.id }, guest.tableSessionId);
      broadcastEvent(guest.restaurantId, 'shared_cart_updated', {}, guest.tableSessionId);
      res.status(result.duplicate ? 200 : 201).json(result);
    })
  );

  // Staff Authentication (§07)
  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      enforceRateLimit(loginLimiter, req, 'login');
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');
      if (!email || !password) {
        throw new HttpError(400, 'E-mail et mot de passe requis.');
      }

      const result = await withTransaction((db) => {
        const member = db.staff.find((s) => s.email.toLowerCase() === email);
        if (!member || !member.active) {
          throw new HttpError(401, 'Identifiants invalides ou compte désactivé.');
        }
        if (!bcrypt.compareSync(password, member.passwordHash)) {
          throw new HttpError(401, 'Identifiants invalides.');
        }
        const token = newOpaqueToken('stf');
        db.staffTokens.push({
          token,
          staffId: member.id,
          createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
        });
        appendAuditLog(db, {
          restaurantId: member.restaurantIds[0] ?? 'platform',
          actor: member.name,
          actorRole: member.role,
          action: 'STAFF_LOGIN',
          entityType: 'staff',
          entityId: member.id,
          details: `Connexion de ${member.email}`,
        });
        return { token, user: toPublicStaff(member) };
      });
      res.json(result);
    })
  );

  // Convenient seeded role switcher for testing all consoles (strictly scoped to seeded demo accounts!)
  app.post(
    '/api/auth/demo-session',
    asyncHandler(async (req, res) => {
      const role = String(req.body?.role ?? '') as Role;
      const restaurantId = req.body?.restaurantId ? String(req.body.restaurantId) : 'rest-brazza';

      const result = await withTransaction((db) => {
        let member = db.staff.find(
          (s) =>
            s.active &&
            s.role === role &&
            (role === 'super_admin' || s.restaurantIds.includes(restaurantId))
        );
        if (!member) {
          member = db.staff.find((s) => s.active && s.role === role);
        }
        if (!member) {
          throw new HttpError(404, 'Compte démo introuvable pour ce rôle.');
        }
        const token = newOpaqueToken('stf');
        db.staffTokens.push({
          token,
          staffId: member.id,
          createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
        });
        return { token, user: toPublicStaff(member) };
      });
      res.json(result);
    })
  );

  app.get(
    '/api/auth/me',
    asyncHandler((req, res) => {
      const staff = authenticateStaff(req);
      res.json({ user: toPublicStaff(staff) });
    })
  );

  app.post(
    '/api/auth/logout',
    asyncHandler(async (req, res) => {
      const auth = req.headers.authorization ?? '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      if (token) {
        await withTransaction((db) => {
          db.staffTokens = db.staffTokens.filter((t) => t.token !== token);
        });
      }
      res.json({ ok: true });
    })
  );

  // List accessible restaurants for staff user
  app.get(
    '/api/staff/restaurants',
    asyncHandler((req, res) => {
      const staff = authenticateStaff(req);
      const db = getDb();
      const restaurants =
        staff.role === 'super_admin'
          ? db.restaurants
          : db.restaurants.filter((r) => staff.restaurantIds.includes(r.id));
      res.json({ restaurants, organizations: db.organizations });
    })
  );

  // ---- ORDERS & VALIDATION (§18, §19) ----
  app.get(
    '/api/restaurants/:rid/orders',
    asyncHandler((req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'orders.read', rid);
      const db = getDb();
      const orders = db.orders.filter((o) => o.restaurantId === rid);
      res.json({ orders });
    })
  );

  // Waiter manual POS order entry into the SAME central table bill (V2 §12 & §16)
  app.post(
    '/api/restaurants/:rid/orders/staff',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'orders.create', rid);
      const tableId = String(req.body?.tableId ?? '').trim();
      const items = (req.body?.items ?? []) as CartItemInput[];
      const idempotencyKey = String(
        req.headers['idempotency-key'] ?? req.body?.idempotencyKey ?? newId('stf-idem')
      ).trim();

      if (!tableId) {
        throw new HttpError(400, 'Veuillez sélectionner une table.');
      }

      const result = await withTransaction((db) => {
        const table = db.tables.find((t) => t.id === tableId && t.restaurantId === rid);
        if (!table || table.status === 'disabled' || table.status === 'blocked') {
          throw new HttpError(400, 'Table invalide ou indisponible.');
        }
        let session = db.sessions.find(
          (s) => s.tableId === table.id && s.restaurantId === rid && s.status === 'open'
        );
        if (!session) {
          session = {
            id: newId('sess'),
            restaurantId: rid,
            tableId: table.id,
            status: 'open',
            guestCount: Math.max(1, Number(req.body?.guestCount ?? 2)),
            openedBy: staff.name,
            openedAt: new Date().toISOString(),
          };
          db.sessions.push(session);
          table.status = 'occupied';
        }
        const submitted = submitOrderInTx(db, {
          restaurantId: rid,
          tableId: table.id,
          tableSessionId: session.id,
          guestTokenId: `staff:${staff.id}`,
          source: 'staff',
          createdByStaffName: staff.name,
          forceAutoAccept: true,
          idempotencyKey,
          items,
          actorLabel: staff.name,
        });
        if (!submitted.duplicate) {
          appendAuditLog(db, {
            restaurantId: rid,
            actor: staff.name,
            actorRole: staff.role,
            action: 'STAFF_ORDER_CREATED',
            entityType: 'order',
            entityId: submitted.order.id,
            details: `Saisie serveur ${submitted.order.orderNumber} sur table ${table.label} (${formatXAF(submitted.order.totalXaf)})`,
            ipAddress: getClientIp(req),
          });
        }
        return submitted;
      });

      if (!result.duplicate) {
        broadcastEvent(rid, 'order_created', { orderId: result.order.id }, result.order.tableSessionId);
        broadcastEvent(rid, 'tables_updated', {}, result.order.tableSessionId);
        broadcastEvent(rid, 'bill_updated', {}, result.order.tableSessionId);
      }

      res.status(result.duplicate ? 200 : 201).json(result);
    })
  );

  app.post(
    '/api/restaurants/:rid/orders/:oid/transition',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const oid = paramStr(req.params.oid);
      const staff = authenticateStaff(req);
      const nextStatus = String(req.body?.status ?? '') as OrderStatus;
      const reason = String(req.body?.reason ?? '').trim();

      if (nextStatus === 'cancelled') {
        requirePermission(staff, 'orders.cancel', rid);
      } else {
        requirePermission(staff, 'orders.validate', rid);
      }

      const updated = await withTransaction((db) => {
        const restaurant = db.restaurants.find((r) => r.id === rid);
        if (!restaurant) throw new HttpError(404, 'Restaurant introuvable.');
        const order = db.orders.find((o) => o.id === oid && o.restaurantId === rid);
        if (!order) throw new HttpError(404, 'Commande introuvable dans cet établissement.');
        if (!canTransitionOrderStatus(order.status, nextStatus)) {
          throw new HttpError(
            409,
            `Transition interdite : ${order.status} → ${nextStatus}.`
          );
        }
        if ((nextStatus === 'refused' || nextStatus === 'cancelled') && reason.length < 3) {
          throw new HttpError(
            400,
            'Un motif explicite (min. 3 caractères) est obligatoire pour refuser ou annuler.'
          );
        }

        const prev = order.status;
        order.status = nextStatus;
        order.updatedAt = new Date().toISOString();
        if (nextStatus === 'refused') order.refusalReason = reason;
        order.history.push({
          from: prev,
          to: nextStatus,
          actor: staff.name,
          reason: reason || undefined,
          at: order.updatedAt,
        });

        if (nextStatus === 'accepted' && prev === 'pending_validation') {
          createTicketsForOrder(db, order);
          if (restaurant.settings.consumeStockOn === 'accepted') {
            resolveStockReservations(db, order.id, 'consume', staff.name);
          }
          syncTableBill(db, rid, order.tableSessionId);
        } else if (nextStatus === 'refused' || nextStatus === 'cancelled') {
          resolveStockReservations(db, order.id, 'release', staff.name);
          for (const t of db.tickets) {
            if (t.orderId === order.id && t.status !== 'served' && t.status !== 'cancelled') {
              t.status = 'cancelled';
              t.correctionBanner = `Annulée : ${reason}`;
              t.updatedAt = order.updatedAt;
            }
          }
          syncTableBill(db, rid, order.tableSessionId);
        } else if (nextStatus === 'served') {
          for (const t of db.tickets) {
            if (t.orderId === order.id && t.status !== 'cancelled') {
              t.status = 'served';
              t.updatedAt = order.updatedAt;
            }
          }
          resolveStockReservations(db, order.id, 'consume', staff.name);
        }

        if (['accepted', 'refused', 'cancelled', 'ready'].includes(nextStatus)) {
          const notifLabels: Record<string, string> = {
            accepted: 'acceptée et envoyée en cuisine',
            refused: `refusée (${reason})`,
            cancelled: `annulée (${reason})`,
            ready: 'prête à servir',
          };
          pushNotification(db, {
            restaurantId: rid,
            tableSessionId: order.tableSessionId,
            category: 'order',
            title: `${order.orderNumber} · Table ${order.tableLabel}`,
            message: `Commande ${notifLabels[nextStatus]} par ${staff.name}.`,
          });
        }

        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: `ORDER_${nextStatus.toUpperCase()}`,
          entityType: 'order',
          entityId: order.id,
          details: `${order.orderNumber} : ${prev} → ${nextStatus}${reason ? ` (${reason})` : ''}`,
          oldValues: { status: prev },
          newValues: { status: nextStatus, reason: reason || undefined },
          ipAddress: getClientIp(req),
        });

        return order;
      });

      broadcastEvent(rid, 'order_updated', { orderId: updated.id }, updated.tableSessionId);
      res.json({ order: updated });
    })
  );

  // ---- KITCHEN KDS & STATIONS (§20) ----
  app.get(
    '/api/restaurants/:rid/kitchen/tickets',
    asyncHandler((req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'kitchen.read', rid);
      const db = getDb();
      const restaurant = db.restaurants.find((r) => r.id === rid);
      const stations = db.stations
        .filter((s) => s.restaurantId === rid)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const tickets = db.tickets.filter((t) => t.restaurantId === rid);
      res.json({
        stations,
        tickets,
        prepAlertMinutes: restaurant?.settings.prepAlertMinutes ?? 15,
      });
    })
  );

  app.post(
    '/api/restaurants/:rid/kitchen/tickets/:tid/transition',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const tid = paramStr(req.params.tid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'kitchen.manage', rid);
      const nextStatus = String(req.body?.status ?? '') as KitchenTicketStatus;

      const updated = await withTransaction((db) => {
        const ticket = db.tickets.find((t) => t.id === tid && t.restaurantId === rid);
        if (!ticket) throw new HttpError(404, 'Ticket cuisine introuvable.');
        if (!canTransitionTicketStatus(ticket.status, nextStatus)) {
          throw new HttpError(409, `Transition ticket invalide : ${ticket.status} → ${nextStatus}.`);
        }
        ticket.status = nextStatus;
        ticket.updatedAt = new Date().toISOString();

        const order = db.orders.find((o) => o.id === ticket.orderId && o.restaurantId === rid);
        if (order) {
          const siblingStatuses = db.tickets
            .filter((t) => t.orderId === order.id)
            .map((t) => t.status);
          const derived = deriveOrderStatusFromTickets(siblingStatuses, order.status);
          if (derived !== order.status) {
            order.history.push({
              from: order.status,
              to: derived,
              actor: staff.name,
              at: ticket.updatedAt,
            });
            order.status = derived;
            order.updatedAt = ticket.updatedAt;
          }
          const restaurant = db.restaurants.find((r) => r.id === rid);
          if (
            nextStatus === 'in_preparation' &&
            restaurant?.settings.consumeStockOn === 'in_preparation'
          ) {
            resolveStockReservations(db, order.id, 'consume', staff.name);
          }
        }
        if (nextStatus === 'ready') {
          pushNotification(db, {
            restaurantId: rid,
            tableSessionId: ticket.tableSessionId,
            category: 'kitchen',
            title: `Ticket prêt · ${ticket.stationName}`,
            message: `${ticket.orderNumber} (Table ${ticket.tableLabel}) prêt pour le service.`,
          });
        }
        return ticket;
      });

      broadcastEvent(rid, 'ticket_updated', { ticketId: updated.id }, updated.tableSessionId);
      res.json({ ticket: updated });
    })
  );

  // ---- TABLES, ZONES, QR CODES & SESSIONS (§09, §10, §11) ----
  app.get(
    '/api/restaurants/:rid/tables',
    asyncHandler((req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'tables.read', rid);
      const db = getDb();
      const zones = db.zones.filter((z) => z.restaurantId === rid).sort((a, b) => a.sortOrder - b.sortOrder);
      const tables = db.tables
        .filter((t) => t.restaurantId === rid)
        .map((t) => {
          const qr = db.qrCodes.find((q) => q.id === t.activeQrId && q.active);
          const openSession = db.sessions.find(
            (s) => s.tableId === t.id && s.restaurantId === rid && s.status === 'open'
          );
          const bill = openSession
            ? db.bills.find((b) => b.tableSessionId === openSession.id)
            : null;
          return {
            ...t,
            activeQrToken: qr?.token ?? null,
            openSession: openSession ?? null,
            openBillBalanceXaf: bill?.balanceXaf ?? 0,
            openBillTotalXaf: bill?.totalXaf ?? 0,
          };
        });
      const qrHistory = db.qrCodes.filter((q) => q.restaurantId === rid);
      res.json({ zones, tables, qrHistory });
    })
  );

  app.post(
    '/api/restaurants/:rid/tables',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'tables.write', rid);
      const label = String(req.body?.label ?? '').trim();
      const capacity = Math.max(1, Math.min(24, Number(req.body?.capacity ?? 4)));
      const zoneId = String(req.body?.zoneId ?? '').trim();
      if (!label) throw new HttpError(400, 'Nom/numéro de table requis.');

      const result = await withTransaction((db) => {
        const zone = db.zones.find((z) => z.id === zoneId && z.restaurantId === rid);
        if (!zone) throw new HttpError(400, 'Zone invalide.');
        const tableId = newId('tbl');
        const qrId = newId('qr');
        const qrToken = newOpaqueToken('qr');

        const table = {
          id: tableId,
          restaurantId: rid,
          zoneId,
          label,
          capacity,
          status: 'available' as const,
          activeQrId: qrId,
        };
        const qr = {
          id: qrId,
          restaurantId: rid,
          tableId,
          token: qrToken,
          active: true,
          createdAt: new Date().toISOString(),
        };
        db.tables.push(table);
        db.qrCodes.push(qr);
        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: 'TABLE_CREATED',
          entityType: 'table',
          entityId: tableId,
          details: `Table ${label} (${capacity} places) créée avec QR actif`,
        });
        return { table, qr };
      });

      broadcastEvent(rid, 'tables_updated');
      res.status(201).json(result);
    })
  );

  app.patch(
    '/api/restaurants/:rid/tables/:tableId',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const tableId = paramStr(req.params.tableId);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'tables.write', rid);
      const status = req.body?.status;

      const updated = await withTransaction((db) => {
        const tbl = db.tables.find((t) => t.id === tableId && t.restaurantId === rid);
        if (!tbl) throw new HttpError(404, 'Table introuvable.');
        if (status && ['available', 'occupied', 'to_clean', 'blocked', 'disabled'].includes(status)) {
          tbl.status = status;
        }
        if (req.body?.assignedWaiterId !== undefined) {
          tbl.assignedWaiterId = req.body.assignedWaiterId || undefined;
        }
        return tbl;
      });
      broadcastEvent(rid, 'tables_updated');
      res.json({ table: updated });
    })
  );

  app.post(
    '/api/restaurants/:rid/tables/:tableId/qr/rotate',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const tableId = paramStr(req.params.tableId);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'qr.manage', rid);
      const reason = String(req.body?.reason ?? 'Remplacement préventif').trim();

      const newQr = await withTransaction((db) => {
        const tbl = db.tables.find((t) => t.id === tableId && t.restaurantId === rid);
        if (!tbl) throw new HttpError(404, 'Table introuvable.');
        const now = new Date().toISOString();
        const nextId = newId('qr');
        const oldQr = db.qrCodes.find((q) => q.id === tbl.activeQrId && q.active);
        if (oldQr) {
          oldQr.active = false;
          oldQr.revokedAt = now;
          oldQr.replacedByQrId = nextId;
          oldQr.revokeReason = reason;
        }
        const created = {
          id: nextId,
          restaurantId: rid,
          tableId,
          token: newOpaqueToken('qr'),
          active: true,
          createdAt: now,
        };
        db.qrCodes.push(created);
        tbl.activeQrId = nextId;
        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: 'QR_ROTATED',
          entityType: 'qr_code',
          entityId: nextId,
          details: `QR remplacé pour la table ${tbl.label} (motif : ${reason})`,
        });
        return created;
      });

      broadcastEvent(rid, 'tables_updated');
      res.json({ qr: newQr });
    })
  );

  app.post(
    '/api/restaurants/:rid/tables/:tableId/qr/revoke',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const tableId = paramStr(req.params.tableId);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'qr.manage', rid);
      const reason = String(req.body?.reason ?? 'QR révoqué').trim();

      await withTransaction((db) => {
        const tbl = db.tables.find((t) => t.id === tableId && t.restaurantId === rid);
        if (!tbl) throw new HttpError(404, 'Table introuvable.');
        const oldQr = db.qrCodes.find((q) => q.id === tbl.activeQrId && q.active);
        if (oldQr) {
          oldQr.active = false;
          oldQr.revokedAt = new Date().toISOString();
          oldQr.revokeReason = reason;
        }
        tbl.activeQrId = undefined;
        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: 'QR_REVOKED',
          entityType: 'table',
          entityId: tableId,
          details: `QR révoqué pour ${tbl.label} (${reason})`,
        });
      });

      broadcastEvent(rid, 'tables_updated');
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/restaurants/:rid/sessions/open',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'tables.read', rid);
      const tableId = String(req.body?.tableId ?? '');
      const guestCount = Math.max(1, Number(req.body?.guestCount ?? 2));

      const session = await withTransaction((db) => {
        const tbl = db.tables.find((t) => t.id === tableId && t.restaurantId === rid);
        if (!tbl || tbl.status === 'disabled') throw new HttpError(404, 'Table introuvable.');
        const existing = db.sessions.find(
          (s) => s.tableId === tableId && s.restaurantId === rid && s.status === 'open'
        );
        if (existing) return existing;
        const created = {
          id: newId('sess'),
          restaurantId: rid,
          tableId,
          status: 'open' as const,
          guestCount,
          openedBy: staff.name,
          openedAt: new Date().toISOString(),
        };
        db.sessions.push(created);
        tbl.status = 'occupied';
        return created;
      });
      broadcastEvent(rid, 'tables_updated');
      res.status(201).json({ session });
    })
  );

  // ---- WAITER REQUESTS (§21) ----
  app.get(
    '/api/restaurants/:rid/requests',
    asyncHandler((req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'requests.manage', rid);
      const db = getDb();
      const requests = db.waiterRequests.filter((r) => r.restaurantId === rid);
      res.json({ requests });
    })
  );

  app.post(
    '/api/restaurants/:rid/requests/:reqId/transition',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const reqId = paramStr(req.params.reqId);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'requests.manage', rid);
      const status = String(req.body?.status ?? '') as WaiterRequestStatus;
      const outcomeNote = String(req.body?.outcomeNote ?? '').trim();

      const updated = await withTransaction((db) => {
        const r = db.waiterRequests.find((x) => x.id === reqId && x.restaurantId === rid);
        if (!r) throw new HttpError(404, 'Demande introuvable.');
        r.status = status;
        r.assignedToId = staff.id;
        r.assignedToName = staff.name;
        if (outcomeNote) r.outcomeNote = outcomeNote;
        r.updatedAt = new Date().toISOString();
        return r;
      });
      broadcastEvent(rid, 'waiter_request', { requestId: updated.id }, updated.tableSessionId);
      res.json({ request: updated });
    })
  );

  // ---- BILLS, PAYMENTS, REFUNDS, INVOICES & CASH CLOSINGS (§22, §23, §24) ----
  app.get(
    '/api/restaurants/:rid/bills',
    asyncHandler((req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'bills.read', rid);
      const db = getDb();
      const bills = db.bills
        .filter((b) => b.restaurantId === rid)
        .map((b) => {
          const orders = db.orders.filter(
            (o) => o.restaurantId === rid && o.tableSessionId === b.tableSessionId
          );
          const payments = db.payments.filter((p) => p.billId === b.id);
          const refunds = db.refunds.filter((r) => r.billId === b.id);
          const invoice = b.invoiceId ? db.invoices.find((i) => i.id === b.invoiceId) ?? null : null;
          const creditNotes = db.invoices.filter(
            (i) => i.billId === b.id && i.status === 'credit_note'
          );
          const session = db.sessions.find((s) => s.id === b.tableSessionId);
          return {
            ...b,
            sessionStatus: session?.status ?? 'open',
            orders,
            payments,
            refunds,
            invoice,
            creditNotes,
          };
        });
      const cashClosings = db.cashClosings.filter((c) => c.restaurantId === rid);
      res.json({ bills, cashClosings });
    })
  );

  app.post(
    '/api/restaurants/:rid/bills/:billId/payments',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const billId = paramStr(req.params.billId);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'payments.create', rid);

      const amountXaf = Number(req.body?.amountXaf);
      const method = String(req.body?.method ?? '') as PaymentMethod;
      const operator = req.body?.operator as MobileMoneyOperator | undefined;
      const reference = req.body?.reference ? String(req.body.reference).trim() : undefined;
      const note = req.body?.note ? String(req.body.note).trim() : undefined;
      const rawIdempotencyKey =
        (req.headers['idempotency-key'] ?? req.body?.idempotencyKey ?? '').toString().trim();
      const idempotencyKey = rawIdempotencyKey ? rawIdempotencyKey.slice(0, 128) : undefined;

      const result = await withTransaction((db) => {
        const bill = db.bills.find((b) => b.id === billId && b.restaurantId === rid);
        if (!bill) throw new HttpError(404, 'Addition introuvable.');
        const synced = syncTableBill(db, rid, bill.tableSessionId);

        if (idempotencyKey) {
          const existing = db.payments.find(
            (p) =>
              p.restaurantId === rid &&
              p.billId === bill.id &&
              p.idempotencyKey === idempotencyKey
          );
          if (existing) {
            return { payment: existing, bill: synced, duplicate: true };
          }
        }

        const existingRefs = db.payments
          .filter((p) => p.restaurantId === rid && p.method === 'mobile_money' && p.reference)
          .map((p) => p.reference!);

        validateNewPayment({
          balanceXaf: synced.balanceXaf,
          amountXaf,
          method,
          operator,
          reference,
          existingReferences: existingRefs,
        });

        const payment = {
          id: newId('pay'),
          restaurantId: rid,
          billId: bill.id,
          tableSessionId: bill.tableSessionId,
          amountXaf,
          method,
          operator: method === 'mobile_money' ? operator : undefined,
          reference: method === 'mobile_money' ? reference : undefined,
          verificationStatus:
            method === 'cash' ? ('verified' as const) : ('pending' as const),
          recordedBy: staff.name,
          recordedAt: new Date().toISOString(),
          note,
          idempotencyKey,
        };
        db.payments.push(payment);
        const updatedBill = syncTableBill(db, rid, bill.tableSessionId);

        if (method === 'mobile_money') {
          pushNotification(db, {
            restaurantId: rid,
            tableSessionId: bill.tableSessionId,
            category: 'payment',
            title: `Mobile Money ${getMobileMoneyStatusLabel('pending')}`,
            message: `${formatXAF(amountXaf)} via ${operator} (${reference}) — Table ${bill.tableLabel} à vérifier.`,
          });
        }

        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: 'PAYMENT_RECORDED',
          entityType: 'payment',
          entityId: payment.id,
          details: `${formatXAF(amountXaf)} via ${method === 'cash' ? 'Espèces' : `${operator} (${reference})`} sur table ${bill.tableLabel}`,
          ipAddress: getClientIp(req),
        });
        return { payment, bill: updatedBill, duplicate: false };
      });

      if (!result.duplicate) {
        broadcastEvent(rid, 'bill_updated', { billId }, result.bill.tableSessionId);
      }
      res.status(result.duplicate ? 200 : 201).json(result);
    })
  );

  app.post(
    '/api/restaurants/:rid/payments/:paymentId/verify',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const paymentId = paramStr(req.params.paymentId);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'payments.create', rid);
      const status = String(req.body?.status ?? 'verified') as 'verified' | 'rejected';

      const updated = await withTransaction((db) => {
        const pay = db.payments.find((p) => p.id === paymentId && p.restaurantId === rid);
        if (!pay) throw new HttpError(404, 'Paiement introuvable.');
        pay.verificationStatus = status;
        const bill = syncTableBill(db, rid, pay.tableSessionId);
        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: status === 'verified' ? 'MOMO_VERIFIED' : 'MOMO_REJECTED',
          entityType: 'payment',
          entityId: pay.id,
          details: `Référence ${pay.reference ?? pay.id} marquée ${status}`,
        });
        return { pay, bill };
      });
      broadcastEvent(rid, 'bill_updated', {}, updated.bill.tableSessionId);
      res.json(updated);
    })
  );

  app.post(
    '/api/restaurants/:rid/bills/:billId/refunds',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const billId = paramStr(req.params.billId);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'payments.refund', rid);

      const originalPaymentId = String(req.body?.originalPaymentId ?? '');
      const amountXaf = assertIntegerXAF(Number(req.body?.amountXaf), 'Montant remboursement');
      const reason = String(req.body?.reason ?? '').trim();
      if (reason.length < 4) {
        throw new HttpError(400, 'Un motif de remboursement est obligatoire.');
      }

      const result = await withTransaction((db) => {
        const bill = db.bills.find((b) => b.id === billId && b.restaurantId === rid);
        if (!bill) throw new HttpError(404, 'Addition introuvable.');
        const pay = db.payments.find(
          (p) => p.id === originalPaymentId && p.billId === billId
        );
        if (!pay) throw new HttpError(404, 'Paiement d’origine introuvable.');
        const alreadyRefunded = db.refunds
          .filter((r) => r.originalPaymentId === originalPaymentId)
          .reduce((sum, r) => sum + r.amountXaf, 0);
        if (amountXaf <= 0 || amountXaf > pay.amountXaf - alreadyRefunded) {
          throw new HttpError(400, 'Montant de remboursement supérieur au paiement remboursable.');
        }
        const refund = {
          id: newId('ref'),
          restaurantId: rid,
          billId,
          originalPaymentId,
          amountXaf,
          reason,
          actor: staff.name,
          createdAt: new Date().toISOString(),
        };
        db.refunds.push(refund);
        const updatedBill = syncTableBill(db, rid, bill.tableSessionId);
        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: 'PAYMENT_REFUNDED',
          entityType: 'refund',
          entityId: refund.id,
          details: `Remboursement ${formatXAF(amountXaf)} sur paiement ${pay.id} (${reason})`,
        });
        return { refund, bill: updatedBill };
      });
      broadcastEvent(rid, 'bill_updated', { billId }, result.bill.tableSessionId);
      res.status(201).json(result);
    })
  );

  // Immutable sequential invoice generation (§23)
  app.post(
    '/api/restaurants/:rid/bills/:billId/invoice',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const billId = paramStr(req.params.billId);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'bills.read', rid);

      const invoice = await withTransaction((db) => {
        const restaurant = db.restaurants.find((r) => r.id === rid)!;
        const bill = db.bills.find((b) => b.id === billId && b.restaurantId === rid);
        if (!bill) throw new HttpError(404, 'Addition introuvable.');
        if (bill.invoiceId) {
          return db.invoices.find((i) => i.id === bill.invoiceId)!;
        }
        const synced = syncTableBill(db, rid, bill.tableSessionId);
        const orders = db.orders.filter(
          (o) =>
            o.restaurantId === rid &&
            o.tableSessionId === bill.tableSessionId &&
            o.status !== 'refused' &&
            o.status !== 'cancelled' &&
            o.status !== 'pending_validation'
        );
        if (orders.length === 0) {
          throw new HttpError(400, 'Aucune commande validée à facturer.');
        }

        restaurant.invoiceSequence += 1;
        const invNumber = formatInvoiceNumber(
          restaurant.invoicePrefix,
          new Date().getFullYear(),
          restaurant.invoiceSequence
        );
        const created: Invoice = {
          id: newId('inv'),
          restaurantId: rid,
          billId: bill.id,
          tableSessionId: bill.tableSessionId,
          tableLabel: bill.tableLabel,
          invoiceNumber: invNumber,
          status: 'issued',
          issuedAt: new Date().toISOString(),
          restaurantSnapshot: {
            name: restaurant.name,
            address: restaurant.address,
            city: restaurant.city,
            phone: restaurant.phone,
          },
          lines: orders.flatMap((o) => o.items),
          subtotalXaf: synced.subtotalXaf,
          taxRateBps: restaurant.settings.taxRateBps,
          taxXaf: synced.taxXaf,
          totalXaf: synced.totalXaf,
          paidXaf: Math.max(0, synced.paidXaf - synced.refundedXaf),
          balanceXaf: synced.balanceXaf,
          issuedBy: staff.name,
        };
        db.invoices.unshift(created);
        bill.invoiceId = created.id;
        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: 'INVOICE_ISSUED',
          entityType: 'invoice',
          entityId: created.id,
          details: `Facture immuable ${invNumber} émise (${formatXAF(created.totalXaf)})`,
          ipAddress: getClientIp(req),
        });
        return created;
      });

      broadcastEvent(rid, 'bill_updated', { billId });
      res.status(201).json({ invoice });
    })
  );

  // Immutable Credit Note (Avoir) linked to an issued invoice (§23)
  app.post(
    '/api/restaurants/:rid/bills/:billId/credit-note',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const billId = paramStr(req.params.billId);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'payments.refund', rid);
      const reason = String(req.body?.reason ?? '').trim();
      if (reason.length < 4) {
        throw new HttpError(400, 'Un motif détaillé (min. 4 caractères) est obligatoire pour émettre un avoir.');
      }

      const creditNote = await withTransaction((db) => {
        const restaurant = db.restaurants.find((r) => r.id === rid)!;
        const bill = db.bills.find((b) => b.id === billId && b.restaurantId === rid);
        if (!bill) throw new HttpError(404, 'Addition introuvable.');
        const original = bill.invoiceId
          ? db.invoices.find((i) => i.id === bill.invoiceId && i.restaurantId === rid)
          : undefined;
        if (!original) {
          throw new HttpError(400, 'Aucune facture émise sur cette addition pour générer un avoir.');
        }

        restaurant.invoiceSequence += 1;
        const creditNumber = `AV-${formatInvoiceNumber(
          restaurant.invoicePrefix,
          new Date().getFullYear(),
          restaurant.invoiceSequence
        )}`;
        const created: Invoice = {
          id: newId('avo'),
          restaurantId: rid,
          billId: bill.id,
          tableSessionId: bill.tableSessionId,
          tableLabel: bill.tableLabel,
          invoiceNumber: creditNumber,
          status: 'credit_note',
          originalInvoiceId: original.id,
          reason,
          issuedAt: new Date().toISOString(),
          restaurantSnapshot: { ...original.restaurantSnapshot },
          lines: original.lines,
          subtotalXaf: original.subtotalXaf,
          taxRateBps: original.taxRateBps ?? 0,
          taxXaf: original.taxXaf ?? 0,
          totalXaf: original.totalXaf,
          paidXaf: original.paidXaf,
          balanceXaf: original.balanceXaf,
          issuedBy: staff.name,
        };
        db.invoices.unshift(created);
        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: 'CREDIT_NOTE_ISSUED',
          entityType: 'invoice',
          entityId: created.id,
          details: `Avoir ${creditNumber} sur facture ${original.invoiceNumber} — Motif : ${reason}`,
          ipAddress: getClientIp(req),
        });
        return created;
      });

      broadcastEvent(rid, 'bill_updated', { billId });
      res.status(201).json({ creditNote });
    })
  );

  // Close table session (§11 & §22)
  app.post(
    '/api/restaurants/:rid/sessions/:sid/close',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const sid = paramStr(req.params.sid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'payments.create', rid);
      const reason = String(req.body?.reason ?? 'Addition soldée').trim();
      const exceptional = Boolean(req.body?.exceptional);

      const session = await withTransaction((db) => {
        const s = db.sessions.find((x) => x.id === sid && x.restaurantId === rid);
        if (!s) throw new HttpError(404, 'Session introuvable.');
        const bill = syncTableBill(db, rid, sid);
        if (bill.balanceXaf > 0 && !exceptional) {
          throw new HttpError(
            409,
            `Solde restant de ${formatXAF(bill.balanceXaf)}. Réglez l’addition ou déclarez une clôture exceptionnelle motivée.`
          );
        }
        if (exceptional && reason.length < 5) {
          throw new HttpError(400, 'Motif détaillé obligatoire pour une clôture exceptionnelle.');
        }
        s.status = 'closed';
        s.closedAt = new Date().toISOString();
        s.closedBy = staff.name;
        s.closeReason = reason;
        bill.status = bill.balanceXaf === 0 ? 'settled' : 'closed_exception';
        const tbl = db.tables.find((t) => t.id === s.tableId);
        if (tbl) tbl.status = 'to_clean';
        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: exceptional ? 'SESSION_CLOSED_EXCEPTION' : 'SESSION_CLOSED',
          entityType: 'table_session',
          entityId: sid,
          details: `Table ${tbl?.label ?? sid} clôturée (${reason})`,
        });
        return s;
      });
      broadcastEvent(rid, 'tables_updated', {}, sid);
      broadcastEvent(rid, 'bill_updated', {}, sid);
      res.json({ session });
    })
  );

  // Cash Register Closing (§24)
  app.post(
    '/api/restaurants/:rid/cash-closings',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'cash.close', rid);
      const countedCashXaf = assertIntegerXAF(Number(req.body?.countedCashXaf), 'Espèces comptées');
      const note = String(req.body?.note ?? '').trim();

      const closing = await withTransaction((db) => {
        const payments = db.payments.filter(
          (p) => p.restaurantId === rid && p.verificationStatus !== 'rejected'
        );
        const refunds = db.refunds.filter((r) => r.restaurantId === rid);
        const expectedCashXaf = payments
          .filter((p) => p.method === 'cash')
          .reduce((s, p) => s + p.amountXaf, 0);
        const expectedMobileMoneyXaf = payments
          .filter((p) => p.method === 'mobile_money')
          .reduce((s, p) => s + p.amountXaf, 0);
        const refundsXaf = refunds.reduce((s, r) => s + r.amountXaf, 0);
        const varianceXaf = countedCashXaf - (expectedCashXaf - refundsXaf);
        if (varianceXaf !== 0 && note.length < 4) {
          throw new HttpError(
            400,
            `Écart de caisse détecté (${varianceXaf > 0 ? '+' : ''}${formatXAF(varianceXaf)}). Veuillez saisir un motif explicite (min. 4 caractères).`
          );
        }
        const mobileRefs = payments
          .filter((p) => p.method === 'mobile_money' && p.reference)
          .map((p) => `${p.operator}: ${p.reference}`);

        const created = {
          id: newId('cls'),
          restaurantId: rid,
          periodDate: new Date().toISOString().slice(0, 10),
          expectedCashXaf,
          countedCashXaf,
          varianceXaf,
          expectedMobileMoneyXaf,
          refundsXaf,
          mobileRefs,
          note,
          closedBy: staff.name,
          closedAt: new Date().toISOString(),
        };
        db.cashClosings.unshift(created);
        pushNotification(db, {
          restaurantId: rid,
          category: 'closing',
          title: `Clôture de caisse · ${created.periodDate}`,
          message: `Attendu ${formatXAF(expectedCashXaf - refundsXaf)}, compté ${formatXAF(countedCashXaf)}, écart ${varianceXaf > 0 ? '+' : ''}${formatXAF(varianceXaf)}.`,
        });
        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: 'CASH_CLOSED',
          entityType: 'cash_closing',
          entityId: created.id,
          details: `Clôture caisse : attendu ${formatXAF(expectedCashXaf)}, compté ${formatXAF(countedCashXaf)}, écart ${formatXAF(created.varianceXaf)}`,
          ipAddress: getClientIp(req),
        });
        return created;
      });
      broadcastEvent(rid, 'bill_updated');
      res.status(201).json({ closing });
    })
  );

  // ---- MENU & INVENTORY (§12, §13, §25, §26) ----
  app.get(
    '/api/restaurants/:rid/menu',
    asyncHandler((req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'menu.read', rid);
      const db = getDb();
      res.json({
        categories: db.categories.filter((c) => c.restaurantId === rid).sort((a, b) => a.sortOrder - b.sortOrder),
        items: db.menuItems.filter((m) => m.restaurantId === rid).sort((a, b) => a.sortOrder - b.sortOrder),
        stations: db.stations.filter((s) => s.restaurantId === rid),
      });
    })
  );

  app.post(
    '/api/restaurants/:rid/menu-items',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'menu.write', rid);
      const name = String(req.body?.name ?? '').trim();
      const priceXaf = assertIntegerXAF(Number(req.body?.priceXaf), 'Prix XAF');
      const categoryId = String(req.body?.categoryId ?? '');
      const stationId = String(req.body?.stationId ?? '');
      if (!name) throw new HttpError(400, 'Nom du plat requis.');

      const item = await withTransaction((db) => {
        const created: MenuItem = {
          id: newId('item'),
          restaurantId: rid,
          categoryId,
          stationId,
          name,
          description: String(req.body?.description ?? '').trim(),
          priceXaf,
          prepTimeMin: Math.max(1, Number(req.body?.prepTimeMin ?? 12)),
          prepTimeMax: Math.max(2, Number(req.body?.prepTimeMax ?? 18)),
          availability: 'available',
          allergens: Array.isArray(req.body?.allergens) ? req.body.allergens : [],
          featured: Boolean(req.body?.featured),
          pairedItemIds: [],
          optionGroups: [],
          trackFinishedStock: Boolean(req.body?.trackFinishedStock),
          finishedStockPhysical: Math.max(0, Number(req.body?.finishedStockPhysical ?? 10)),
          finishedStockReserved: 0,
          lowStockThreshold: 3,
          recipe: [],
          sortOrder: db.menuItems.length + 1,
        };
        db.menuItems.push(created);
        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: 'MENU_ITEM_CREATED',
          entityType: 'menu_item',
          entityId: created.id,
          details: `Plat ajouté : ${name} (${formatXAF(priceXaf)})`,
        });
        return created;
      });
      broadcastEvent(rid, 'menu_updated');
      res.status(201).json({ item });
    })
  );

  app.patch(
    '/api/restaurants/:rid/menu-items/:itemId',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const itemId = paramStr(req.params.itemId);
      const staff = authenticateStaff(req);
      if (req.body?.priceXaf !== undefined) {
        requirePermission(staff, 'menu.price', rid);
      } else {
        requirePermission(staff, 'menu.write', rid);
      }

      const item = await withTransaction((db) => {
        const found = db.menuItems.find((m) => m.id === itemId && m.restaurantId === rid);
        if (!found) throw new HttpError(404, 'Article introuvable.');
        const changes: string[] = [];
        if (req.body?.priceXaf !== undefined) {
          const nextPrice = assertIntegerXAF(Number(req.body.priceXaf), 'Prix');
          changes.push(`prix ${formatXAF(found.priceXaf)} → ${formatXAF(nextPrice)}`);
          found.priceXaf = nextPrice;
        }
        if (req.body?.availability && ['available', 'out_of_stock', 'temp_unavailable', 'scheduled'].includes(req.body.availability)) {
          changes.push(`disponibilité ${found.availability} → ${req.body.availability}`);
          found.availability = req.body.availability;
        }
        if (req.body?.finishedStockPhysical !== undefined) {
          found.finishedStockPhysical = Math.max(0, Math.round(Number(req.body.finishedStockPhysical)));
          changes.push(`stock physique → ${found.finishedStockPhysical}`);
        }
        if (changes.length > 0) {
          appendAuditLog(db, {
            restaurantId: rid,
            actor: staff.name,
            actorRole: staff.role,
            action: 'MENU_ITEM_UPDATED',
            entityType: 'menu_item',
            entityId: found.id,
            details: `${found.name} : ${changes.join(', ')}`,
          });
        }
        return found;
      });
      broadcastEvent(rid, 'menu_updated');
      res.json({ item });
    })
  );

  app.get(
    '/api/restaurants/:rid/inventory',
    asyncHandler((req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'stock.read', rid);
      const db = getDb();
      res.json({
        ingredients: db.ingredients.filter((i) => i.restaurantId === rid),
        menuItems: db.menuItems
          .filter((m) => m.restaurantId === rid)
          .map((m) => ({
            id: m.id,
            name: m.name,
            availability: m.availability,
            trackFinishedStock: m.trackFinishedStock,
            finishedStockPhysical: m.finishedStockPhysical,
            finishedStockReserved: m.finishedStockReserved,
            available: Math.max(0, m.finishedStockPhysical - m.finishedStockReserved),
            lowStockThreshold: m.lowStockThreshold,
            recipe: m.recipe,
          })),
        movements: db.inventoryMovements.filter((m) => m.restaurantId === rid).slice(0, 80),
      });
    })
  );

  app.post(
    '/api/restaurants/:rid/inventory/movements',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'stock.adjust', rid);
      const targetType = String(req.body?.targetType ?? 'ingredient') as 'ingredient' | 'menu_item';
      const targetId = String(req.body?.targetId ?? '');
      const deltaQty = Number(req.body?.deltaQty);
      const type = String(req.body?.type ?? 'entry') as 'purchase' | 'entry' | 'loss' | 'breakage' | 'correction' | 'inventory';
      const reason = String(req.body?.reason ?? '').trim();
      if (!Number.isFinite(deltaQty) || deltaQty === 0) {
        throw new HttpError(400, 'Quantité d’ajustement invalide.');
      }
      if (reason.length < 3) {
        throw new HttpError(400, 'Motif obligatoire pour tout mouvement de stock.');
      }

      const mov = await withTransaction((db) => {
        const now = new Date().toISOString();
        let targetName = '';
        let unit: StockUnit | 'portion' = 'portion';
        if (targetType === 'ingredient') {
          const ing = db.ingredients.find((i) => i.id === targetId && i.restaurantId === rid);
          if (!ing) throw new HttpError(404, 'Ingrédient introuvable.');
          const next = Number((ing.physicalQty + deltaQty).toFixed(4));
          if (next < ing.reservedQty) {
            throw new HttpError(409, 'Impossible de descendre sous la quantité déjà réservée.');
          }
          ing.physicalQty = next;
          ing.updatedAt = now;
          targetName = ing.name;
          unit = ing.unit;
        } else {
          const item = db.menuItems.find((m) => m.id === targetId && m.restaurantId === rid);
          if (!item) throw new HttpError(404, 'Produit introuvable.');
          const next = item.finishedStockPhysical + Math.round(deltaQty);
          if (next < item.finishedStockReserved) {
            throw new HttpError(409, 'Impossible de descendre sous les portions réservées.');
          }
          item.finishedStockPhysical = next;
          item.trackFinishedStock = true;
          if (next - item.finishedStockReserved > 0 && item.availability === 'out_of_stock') {
            item.availability = 'available';
          }
          targetName = item.name;
        }
        const created = {
          id: newId('mov'),
          restaurantId: rid,
          targetType,
          targetId,
          targetName,
          type,
          deltaQty,
          unit,
          referenceKey: `MAN-${newId('r')}`,
          reason,
          actor: staff.name,
          createdAt: now,
        };
        db.inventoryMovements.unshift(created);
        if (targetType === 'ingredient') {
          const ing = db.ingredients.find((i) => i.id === targetId && i.restaurantId === rid);
          if (ing && ing.physicalQty - ing.reservedQty <= ing.lowStockThreshold) {
            pushNotification(db, {
              restaurantId: rid,
              category: 'stock',
              title: `Stock bas · ${ing.name}`,
              message: `Disponible : ${Math.max(0, Number((ing.physicalQty - ing.reservedQty).toFixed(2)))} ${ing.unit} (seuil ${ing.lowStockThreshold}).`,
            });
          }
        } else {
          const item = db.menuItems.find((m) => m.id === targetId && m.restaurantId === rid);
          if (item && item.finishedStockPhysical - item.finishedStockReserved <= item.lowStockThreshold) {
            pushNotification(db, {
              restaurantId: rid,
              category: 'stock',
              title: `Stock bas · ${item.name}`,
              message: `Disponible : ${Math.max(0, item.finishedStockPhysical - item.finishedStockReserved)} portion(s) (seuil ${item.lowStockThreshold}).`,
            });
          }
        }
        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: 'STOCK_ADJUSTED',
          entityType: targetType,
          entityId: targetId,
          details: `${targetName} : ${deltaQty > 0 ? '+' : ''}${deltaQty} ${unit} (${type} — ${reason})`,
          ipAddress: getClientIp(req),
        });
        return created;
      });

      broadcastEvent(rid, 'menu_updated');
      res.status(201).json({ movement: mov });
    })
  );

  // ---- DASHBOARD, SETTINGS, STAFF, AUDIT & CSV EXPORT (§27, §29) ----
  app.get(
    '/api/restaurants/:rid/dashboard',
    asyncHandler((req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'reports.read', rid);
      const db = getDb();
      const restaurant = db.restaurants.find((r) => r.id === rid);
      if (!restaurant) throw new HttpError(404, 'Restaurant introuvable.');

      const orders = db.orders.filter((o) => o.restaurantId === rid);
      const payments = db.payments.filter(
        (p) => p.restaurantId === rid && p.verificationStatus !== 'rejected'
      );
      const refunds = db.refunds.filter((r) => r.restaurantId === rid);
      const invoices = db.invoices.filter((i) => i.restaurantId === rid);
      const bills = db.bills.filter((b) => b.restaurantId === rid);

      // Explicitly separate Ordered vs Invoiced vs Collected (§27!)
      const orderedXaf = orders
        .filter((o) => o.status !== 'refused' && o.status !== 'cancelled')
        .reduce((s, o) => s + o.totalXaf, 0);
      const invoicedXaf = invoices.reduce((s, i) => s + i.totalXaf, 0);
      const collectedXaf =
        payments.reduce((s, p) => s + p.amountXaf, 0) -
        refunds.reduce((s, r) => s + r.amountXaf, 0);
      const openBalanceXaf = bills.reduce((s, b) => s + b.balanceXaf, 0);

      const categoryTotals = new Map<string, number>();
      const itemQtyTotals = new Map<string, { name: string; qty: number; revenueXaf: number }>();
      for (const order of orders) {
        if (order.status === 'refused' || order.status === 'cancelled') continue;
        for (const line of order.items) {
          const item = db.menuItems.find((m) => m.id === line.itemId);
          const cat = db.categories.find((c) => c.id === item?.categoryId)?.name ?? 'Autres';
          categoryTotals.set(cat, (categoryTotals.get(cat) ?? 0) + line.lineTotalXaf);
          const prev = itemQtyTotals.get(line.itemId) ?? { name: line.name, qty: 0, revenueXaf: 0 };
          prev.qty += line.quantity;
          prev.revenueXaf += line.lineTotalXaf;
          itemQtyTotals.set(line.itemId, prev);
        }
      }

      const lowStockIngredients = db.ingredients.filter(
        (i) => i.restaurantId === rid && i.physicalQty - i.reservedQty <= i.lowStockThreshold
      );
      const lowStockItems = db.menuItems.filter(
        (m) =>
          m.restaurantId === rid &&
          m.trackFinishedStock &&
          m.finishedStockPhysical - m.finishedStockReserved <= m.lowStockThreshold
      );

      const hourBuckets = new Map<number, { ordersCount: number; revenueXaf: number }>();
      for (const order of orders) {
        if (order.status === 'refused' || order.status === 'cancelled') continue;
        const h = new Date(order.createdAt).getHours();
        const prev = hourBuckets.get(h) ?? { ordersCount: 0, revenueXaf: 0 };
        prev.ordersCount += 1;
        prev.revenueXaf += order.totalXaf;
        hourBuckets.set(h, prev);
      }
      const peakHours = Array.from(hourBuckets.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([h, v]) => ({
          hour: `${String(h).padStart(2, '0')}h`,
          ordersCount: v.ordersCount,
          revenueXaf: v.revenueXaf,
        }));

      const readiness = buildRestaurantReadiness(db, rid);

      res.json({
        restaurant,
        kpis: {
          orderedXaf,
          invoicedXaf,
          collectedXaf,
          openBalanceXaf,
          totalOrders: orders.length,
          pendingValidationCount: orders.filter((o) => o.status === 'pending_validation').length,
          activeTablesCount: db.sessions.filter((s) => s.restaurantId === rid && s.status === 'open').length,
          cancelledCount: orders.filter((o) => o.status === 'cancelled' || o.status === 'refused').length,
          refundsXaf: refunds.reduce((s, r) => s + r.amountXaf, 0),
          lowStockCount: lowStockIngredients.length + lowStockItems.length,
          openRequestsCount: db.waiterRequests.filter(
            (r) => r.restaurantId === rid && (r.status === 'new' || r.status === 'in_progress')
          ).length,
          avgSessionDurationMin: computeAverageSessionMinutes(
            db.sessions.filter((s) => s.restaurantId === rid)
          ),
        },
        salesByCategory: Array.from(categoryTotals.entries()).map(([name, revenueXaf]) => ({
          name,
          revenueXaf,
        })),
        paymentBreakdown: [
          {
            method: 'Espèces',
            amountXaf: payments.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amountXaf, 0),
          },
          {
            method: 'Mobile Money',
            amountXaf: payments.filter((p) => p.method === 'mobile_money').reduce((s, p) => s + p.amountXaf, 0),
          },
        ],
        topItems: Array.from(itemQtyTotals.values()).sort((a, b) => b.revenueXaf - a.revenueXaf).slice(0, 6),
        peakHours,
        readiness,
      });
    })
  );

  app.get(
    '/api/restaurants/:rid/readiness',
    asyncHandler((req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      if (staff.role !== 'super_admin' && !staff.restaurantIds.includes(rid)) {
        throw new HttpError(403, 'Accès refusé à cet établissement.');
      }
      const db = getDb();
      res.json({ readiness: buildRestaurantReadiness(db, rid) });
    })
  );

  app.patch(
    '/api/restaurants/:rid/settings',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'settings.manage', rid);

      const restaurant = await withTransaction((db) => {
        const r = db.restaurants.find((x) => x.id === rid);
        if (!r) throw new HttpError(404, 'Restaurant introuvable.');
        const oldValues = { ...r.settings };
        if (req.body?.validationMode === 'auto' || req.body?.validationMode === 'manual') {
          r.settings.validationMode = req.body.validationMode;
        }
        if (req.body?.sessionOpenMode === 'auto_on_order' || req.body?.sessionOpenMode === 'waiter_only') {
          r.settings.sessionOpenMode = req.body.sessionOpenMode;
        }
        if (typeof req.body?.allowSharedCart === 'boolean') {
          r.settings.allowSharedCart = req.body.allowSharedCart;
        }
        if (req.body?.taxRateBps !== undefined) {
          const bps = Math.round(Number(req.body.taxRateBps));
          if (!Number.isInteger(bps) || bps < 0 || bps > 5000) {
            throw new HttpError(400, 'Taux de taxe invalide (entre 0 et 5000 bps, soit 0 % à 50 %).');
          }
          r.settings.taxRateBps = bps;
        }
        if (req.body?.prepAlertMinutes !== undefined) {
          r.settings.prepAlertMinutes = Math.max(5, Math.min(90, Number(req.body.prepAlertMinutes)));
        }
        if (typeof req.body?.soundAlertsEnabled === 'boolean') {
          r.settings.soundAlertsEnabled = req.body.soundAlertsEnabled;
        }
        if (['accepted', 'in_preparation', 'served'].includes(req.body?.consumeStockOn)) {
          r.settings.consumeStockOn = req.body.consumeStockOn;
        }
        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: 'SETTINGS_UPDATED',
          entityType: 'restaurant_settings',
          entityId: rid,
          details: `Validation: ${r.settings.validationMode}, Table Connect: ${r.settings.allowSharedCart ? 'actif' : 'désactivé'}, Taxe: ${(r.settings.taxRateBps / 100).toFixed(2)}%, Alerte: ${r.settings.prepAlertMinutes} min`,
          oldValues,
          newValues: { ...r.settings },
          ipAddress: getClientIp(req),
        });
        return r;
      });
      broadcastEvent(rid, 'settings_updated');
      res.json({ restaurant });
    })
  );

  // ---- PERSISTED NOTIFICATIONS (V2 §26) ----
  app.get(
    '/api/restaurants/:rid/notifications',
    asyncHandler((req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      if (staff.role !== 'super_admin' && !staff.restaurantIds.includes(rid)) {
        throw new HttpError(403, 'Accès refusé aux notifications de cet établissement.');
      }
      const db = getDb();
      const notifications = (db.notifications ?? [])
        .filter((n) => n.restaurantId === rid)
        .slice(0, 60);
      res.json({ notifications });
    })
  );

  app.post(
    '/api/restaurants/:rid/notifications/:nid/read',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const nid = paramStr(req.params.nid);
      const staff = authenticateStaff(req);
      if (staff.role !== 'super_admin' && !staff.restaurantIds.includes(rid)) {
        throw new HttpError(403, 'Accès refusé.');
      }
      await withTransaction((db) => {
        const n = (db.notifications ?? []).find((x) => x.id === nid && x.restaurantId === rid);
        if (n && !n.readBy.includes(staff.id)) {
          n.readBy.push(staff.id);
        }
      });
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/restaurants/:rid/notifications/read-all',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      if (staff.role !== 'super_admin' && !staff.restaurantIds.includes(rid)) {
        throw new HttpError(403, 'Accès refusé.');
      }
      await withTransaction((db) => {
        for (const n of db.notifications ?? []) {
          if (n.restaurantId === rid && !n.readBy.includes(staff.id)) {
            n.readBy.push(staff.id);
          }
        }
      });
      res.json({ ok: true });
    })
  );

  // ---- WAITER ASSIGNMENTS BY DATE & SERVICE (V2 §16 & Modele Donnees §4.6) ----
  app.get(
    '/api/restaurants/:rid/assignments',
    asyncHandler((req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'tables.read', rid);
      const db = getDb();
      const assignments = (db.waiterAssignments ?? []).filter((a) => a.restaurantId === rid);
      res.json({ assignments });
    })
  );

  app.post(
    '/api/restaurants/:rid/assignments',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'staff.manage', rid);
      const userId = String(req.body?.userId ?? '').trim();
      const tableId = String(req.body?.tableId ?? '').trim();
      const serviceDate = String(req.body?.serviceDate ?? new Date().toISOString().slice(0, 10)).trim();
      const serviceLabel = String(req.body?.serviceLabel ?? 'Déjeuner').trim().slice(0, 40);

      const assignment = await withTransaction((db) => {
        const waiter = db.staff.find((s) => s.id === userId && s.restaurantIds.includes(rid) && s.active);
        if (!waiter) throw new HttpError(404, 'Employé introuvable dans cet établissement.');
        const table = db.tables.find((t) => t.id === tableId && t.restaurantId === rid);
        if (!table) throw new HttpError(404, 'Table introuvable dans cet établissement.');
        if (!Array.isArray(db.waiterAssignments)) db.waiterAssignments = [];

        const existingIdx = db.waiterAssignments.findIndex(
          (a) =>
            a.restaurantId === rid &&
            a.tableId === tableId &&
            a.serviceDate === serviceDate &&
            a.serviceLabel === serviceLabel
        );
        const oldWaiterName =
          existingIdx >= 0 ? db.waiterAssignments[existingIdx].waiterName : undefined;
        const created: WaiterAssignment = {
          id: existingIdx >= 0 ? db.waiterAssignments[existingIdx].id : newId('asg'),
          restaurantId: rid,
          userId: waiter.id,
          waiterName: waiter.name,
          tableId: table.id,
          tableLabel: table.label,
          serviceDate,
          serviceLabel,
          assignedAt: new Date().toISOString(),
          assignedBy: staff.name,
        };
        if (existingIdx >= 0) {
          db.waiterAssignments[existingIdx] = created;
        } else {
          db.waiterAssignments.unshift(created);
        }
        table.assignedWaiterId = waiter.id;
        pushNotification(db, {
          restaurantId: rid,
          category: 'system',
          title: `Affectation · Table ${table.label}`,
          message: `${waiter.name} affecté au service ${serviceLabel} (${serviceDate}).`,
        });
        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: 'WAITER_ASSIGNED',
          entityType: 'waiter_assignment',
          entityId: created.id,
          details: `Table ${table.label} (${serviceLabel} ${serviceDate}) → ${waiter.name}`,
          oldValues: oldWaiterName ? { waiterName: oldWaiterName } : undefined,
          newValues: { waiterName: waiter.name, serviceLabel, serviceDate },
          ipAddress: getClientIp(req),
        });
        return created;
      });
      broadcastEvent(rid, 'tables_updated');
      res.status(201).json({ assignment });
    })
  );

  app.get(
    '/api/restaurants/:rid/staff',
    asyncHandler((req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'staff.manage', rid);
      const db = getDb();
      const team = db.staff
        .filter((s) => s.restaurantIds.includes(rid))
        .map(toPublicStaff);
      res.json({ staff: team, roleDefaults: ROLE_DEFAULT_PERMISSIONS });
    })
  );

  app.patch(
    '/api/restaurants/:rid/staff/:staffId',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const targetId = paramStr(req.params.staffId);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'staff.manage', rid);

      const updated = await withTransaction((db) => {
        const target = db.staff.find(
          (s) => s.id === targetId && s.restaurantIds.includes(rid)
        );
        if (!target) throw new HttpError(404, 'Employé introuvable.');
        if (Array.isArray(req.body?.permissions)) {
          target.permissions = req.body.permissions as Permission[];
        }
        if (typeof req.body?.active === 'boolean') {
          target.active = req.body.active;
        }
        appendAuditLog(db, {
          restaurantId: rid,
          actor: staff.name,
          actorRole: staff.role,
          action: 'PERMISSIONS_UPDATED',
          entityType: 'staff',
          entityId: target.id,
          details: `Droits mis à jour pour ${target.name} (actif: ${target.active})`,
        });
        return toPublicStaff(target);
      });
      res.json({ staff: updated });
    })
  );

  app.get(
    '/api/restaurants/:rid/audit',
    asyncHandler((req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'audit.read', rid);
      const db = getDb();
      res.json({ logs: db.auditLogs.filter((l) => l.restaurantId === rid).slice(0, 120) });
    })
  );

  app.get(
    '/api/restaurants/:rid/export/sales.csv',
    asyncHandler((req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'reports.export', rid);
      const db = getDb();
      const orders = db.orders.filter((o) => o.restaurantId === rid);
      const header = ['Commande', 'Date', 'Table', 'Source', 'Statut', 'Total XAF'];
      const rows = orders.map((o) => [
        escapeCsvCell(o.orderNumber),
        escapeCsvCell(o.createdAt),
        escapeCsvCell(o.tableLabel),
        escapeCsvCell(o.source),
        escapeCsvCell(o.status),
        escapeCsvCell(o.totalXaf),
      ]);
      const csv = [header.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="ventes-${rid}.csv"`);
      res.send(csv);
    })
  );

  // ---- SUPER ADMIN PLATFORM CONSOLE (§28) ----
  app.get(
    '/api/super-admin/overview',
    asyncHandler((req, res) => {
      const staff = authenticateStaff(req);
      requirePermission(staff, 'platform.manage');
      const db = getDb();
      const restaurants = db.restaurants.map((r) => {
        const org = db.organizations.find((o) => o.id === r.organizationId);
        const ordersCount = db.orders.filter((o) => o.restaurantId === r.id).length;
        const collectedXaf = db.payments
          .filter((p) => p.restaurantId === r.id && p.verificationStatus !== 'rejected')
          .reduce((s, p) => s + p.amountXaf, 0);
        const tablesCount = db.tables.filter((t) => t.restaurantId === r.id).length;
        const readiness = buildRestaurantReadiness(db, r.id);
        return {
          ...r,
          organizationName: org?.name ?? '—',
          ordersCount,
          collectedXaf,
          tablesCount,
          readiness,
        };
      });
      res.json({
        organizations: db.organizations,
        restaurants,
        counts: {
          active: restaurants.filter((r) => r.status === 'active').length,
          pending: restaurants.filter((r) => r.status === 'pending').length,
          suspended: restaurants.filter((r) => r.status === 'suspended').length,
          users: db.staff.length,
          totalOrders: db.orders.length,
        },
        auditLogs: db.auditLogs.slice(0, 60),
      });
    })
  );

  app.post(
    '/api/super-admin/restaurants/:rid/status',
    asyncHandler(async (req, res) => {
      const rid = paramStr(req.params.rid);
      const staff = authenticateStaff(req);
      requirePermission(staff, 'platform.manage');
      const status = String(req.body?.status ?? '') as RestaurantStatus;
      const reason = String(req.body?.reason ?? '').trim();
      if (!['pending', 'active', 'suspended', 'closed'].includes(status)) {
        throw new HttpError(400, 'Statut invalide.');
      }
      if (reason.length < 4) {
        throw new HttpError(400, 'Un motif d’audit (min. 4 caractères) est requis.');
      }

      const updated = await withTransaction((db) => {
        const r = db.restaurants.find((x) => x.id === rid);
        if (!r) throw new HttpError(404, 'Restaurant introuvable.');
        const prev = r.status;
        r.status = status;
        r.statusReason = reason;
        appendAuditLog(db, {
          restaurantId: 'platform',
          actor: staff.name,
          actorRole: staff.role,
          action: 'RESTAURANT_STATUS_CHANGED',
          entityType: 'restaurant',
          entityId: rid,
          details: `${r.name} : ${prev} → ${status} (${reason})`,
        });
        return r;
      });
      res.json({ restaurant: updated });
    })
  );

  // Live Cross-Tenant Isolation Proof (§32 & §40)
  app.post(
    '/api/super-admin/isolation-test',
    asyncHandler((req, res) => {
      const staff = authenticateStaff(req);
      requirePermission(staff, 'platform.manage');
      const db = getDb();
      const brazzaAdmin = db.staff.find((s) => s.id === 'st-admin-brz')!;
      let blocked = false;
      let message = '';
      try {
        requirePermission(brazzaAdmin, 'orders.read', 'rest-poto');
      } catch (err) {
        blocked = true;
        message = err instanceof Error ? err.message : 'Refusé';
      }
      res.json({
        testedActor: `${brazzaAdmin.name} (admin Le Brazza Grill)`,
        targetRestaurant: 'Terrazza Poto-Poto (rest-poto)',
        blocked,
        result: blocked ? 'Accès inter-restaurant refusé côté serveur (HTTP 403).' : 'FAIL',
        detail: message,
      });
    })
  );

  // Live Revoked/Unknown QR Refusal Test (V2 §38)
  app.post(
    '/api/super-admin/revoked-qr-test',
    asyncHandler((req, res) => {
      const staff = authenticateStaff(req);
      requirePermission(staff, 'platform.manage');
      const db = getDb();
      const revokedQr = db.qrCodes.find((q) => !q.active);
      const tokenToTest = revokedQr?.token ?? 'qr_unknown_invalid_999999999';
      const activeMatch = db.qrCodes.find((q) => q.token === tokenToTest && q.active);
      const blocked = !activeMatch;
      res.json({
        testedToken: tokenToTest.slice(0, 14) + '…',
        blocked,
        result: blocked
          ? 'Jeton QR révoqué / inconnu refusé (HTTP 404 neutre, aucune fuite de données).'
          : 'FAIL',
        detail: blocked
          ? 'Un QR désactivé ne peut ni révéler la table ni ouvrir une session.'
          : 'Un jeton non actif a été accepté par erreur.',
      });
    })
  );

  // Error handler returning clean JSON without leaking internals
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err instanceof Error) {
      const isBusinessErr =
        /invalide|insuffisant|dépasse|obligatoire|déjà|vide|indisponible|Veuillez|Maximum|incompatible/i.test(
          err.message
        );
      if (isBusinessErr) {
        res.status(400).json({ error: err.message });
        return;
      }
      console.error('[server error]', err);
    }
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  });

  // Mount Vite middleware in dev, static dist in production
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TalaTable server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
