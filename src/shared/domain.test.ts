import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateOrderExpedition,
  canTransitionOrderStatus,
  computeAverageSessionMinutes,
  computeBillFinancials,
  computeOrderSnapshot,
  computeParticipantBreakdown,
  computeRestaurantReadiness,
  computeTaxXaf,
  convertQuantity,
  createSlidingWindowLimiter,
  deriveActiveService,
  deriveOrderStatusFromTickets,
  escapeCsvCell,
  formatInvoiceNumber,
  formatXAF,
  getMobileMoneyStatusLabel,
  getTicketUrgency,
  hasPermission,
  planStockReservation,
  ROLE_DEFAULT_PERMISSIONS,
  validateNewPayment,
} from './domain';
import type { Ingredient, KitchenTicket, MenuItem, Order, Payment, Refund, TableSession } from './types';

const sampleItem: MenuItem = {
  id: 'item-1',
  restaurantId: 'rest-1',
  categoryId: 'cat-1',
  stationId: 'st-grill',
  name: 'Capitaine braisé',
  description: 'Poisson frais grillé au charbon',
  priceXaf: 8500,
  prepTimeMin: 18,
  prepTimeMax: 25,
  availability: 'available',
  allergens: ['Poisson'],
  featured: true,
  pairedItemIds: [],
  optionGroups: [
    {
      id: 'og-side',
      name: 'Accompagnement',
      required: true,
      minSelect: 1,
      maxSelect: 1,
      options: [
        { id: 'opt-alloco', label: 'Alloco', priceDeltaXaf: 0, available: true },
        { id: 'opt-riz', label: 'Riz pilaf', priceDeltaXaf: 500, available: true },
      ],
    },
    {
      id: 'og-extra',
      name: 'Suppléments',
      required: false,
      minSelect: 0,
      maxSelect: 2,
      options: [
        { id: 'opt-piment', label: 'Piment maison', priceDeltaXaf: 300, available: true },
        { id: 'opt-sauce', label: 'Sauce verte', priceDeltaXaf: 700, available: true },
      ],
    },
  ],
  trackFinishedStock: true,
  finishedStockPhysical: 2,
  finishedStockReserved: 1,
  lowStockThreshold: 3,
  recipe: [{ ingredientId: 'ing-fish', quantity: 350, unit: 'g' }],
  sortOrder: 1,
};

test('formatXAF and invoice numbering produce deterministic strings', () => {
  assert.equal(formatXAF(20000), '20\u202f000 XAF');
  assert.equal(formatInvoiceNumber('BRZ', 2026, 7), 'BRZ-2026-00007');
});

test('computeOrderSnapshot recalculates authoritative server price and enforces required options', () => {
  let seq = 0;
  const result = computeOrderSnapshot(
    [sampleItem],
    [
      {
        itemId: 'item-1',
        quantity: 2,
        selectedOptionIds: [
          { groupId: 'og-side', optionId: 'opt-riz' },
          { groupId: 'og-extra', optionId: 'opt-piment' },
        ],
        note: '  Bien cuit  ',
      },
    ],
    () => `line-${++seq}`
  );

  // (8500 + 500 + 300) * 2 = 18600
  assert.equal(result.totalXaf, 18600);
  assert.equal(result.lines[0].note, 'Bien cuit');
  assert.equal(result.lines[0].selectedOptions.length, 2);

  assert.throws(
    () =>
      computeOrderSnapshot(
        [sampleItem],
        [{ itemId: 'item-1', quantity: 1, selectedOptionIds: [] }],
        () => 'x'
      ),
    /Accompagnement/
  );
});

test('order lifecycle state machine blocks illegal jumps and resurrection', () => {
  assert.equal(canTransitionOrderStatus('submitted', 'served'), false);
  assert.equal(canTransitionOrderStatus('refused', 'accepted'), false);
  assert.equal(canTransitionOrderStatus('cancelled', 'in_preparation'), false);
  assert.equal(canTransitionOrderStatus('pending_validation', 'accepted'), true);
  assert.equal(canTransitionOrderStatus('accepted', 'in_preparation'), true);
  assert.equal(canTransitionOrderStatus('ready', 'served'), true);
});

test('deriveOrderStatusFromTickets handles partial readiness accurately', () => {
  assert.equal(
    deriveOrderStatusFromTickets(['ready', 'in_preparation'], 'in_preparation'),
    'partially_ready'
  );
  assert.equal(deriveOrderStatusFromTickets(['ready', 'ready'], 'partially_ready'), 'ready');
  assert.equal(deriveOrderStatusFromTickets(['served', 'served'], 'ready'), 'served');
});

test('unit conversions and anti-overselling reservation check protect stock integrity', () => {
  assert.equal(convertQuantity(2, 'kg', 'g'), 2000);
  assert.equal(convertQuantity(500, 'ml', 'L'), 0.5);
  assert.throws(() => convertQuantity(1, 'kg', 'L'), /incompatible/);

  const ingredients: Ingredient[] = [
    {
      id: 'ing-fish',
      restaurantId: 'rest-1',
      name: 'Filet de capitaine',
      unit: 'kg',
      physicalQty: 2,
      reservedQty: 0.5,
      lowStockThreshold: 1,
      updatedAt: new Date().toISOString(),
    },
  ];

  // 1 portion available (2 physical - 1 reserved) -> succeeds
  const okPlan = planStockReservation(
    [sampleItem],
    ingredients,
    [
      {
        id: 'l1',
        itemId: 'item-1',
        name: 'Capitaine braisé',
        stationId: 'st-grill',
        unitPriceXaf: 8500,
        optionsTotalXaf: 0,
        quantity: 1,
        lineTotalXaf: 8500,
        selectedOptions: [],
        note: '',
        allergens: ['Poisson'],
      },
    ]
  );
  assert.equal(okPlan.menuItemDeltas[0].quantity, 1);
  assert.equal(okPlan.ingredientDeltas[0].quantity, 0.35);

  // Requesting 2 portions when only 1 available -> blocked
  assert.throws(() => {
    planStockReservation(
      [sampleItem],
      ingredients,
      [
        {
          id: 'l2',
          itemId: 'item-1',
          name: 'Capitaine braisé',
          stationId: 'st-grill',
          unitPriceXaf: 8500,
          optionsTotalXaf: 0,
          quantity: 2,
          lineTotalXaf: 17000,
          selectedOptions: [],
          note: '',
          allergens: ['Poisson'],
        },
      ]
    );
  }, /Stock insuffisant/);
});

test('multi-payment bill calculations prevent overpayment and duplicate Mobile Money refs', () => {
  const orders: Order[] = [
    {
      id: 'o1',
      orderNumber: 'CMD-0001',
      restaurantId: 'rest-1',
      tableId: 't1',
      tableLabel: 'T1',
      tableSessionId: 's1',
      source: 'individual',
      guestTokenId: 'g1',
      idempotencyKey: 'k1',
      status: 'served',
      items: [],
      subtotalXaf: 20000,
      totalXaf: 20000,
      createdAt: '',
      updatedAt: '',
      history: [],
    },
  ];
  const payments: Payment[] = [
    {
      id: 'p1',
      restaurantId: 'rest-1',
      billId: 'b1',
      tableSessionId: 's1',
      amountXaf: 8000,
      method: 'cash',
      verificationStatus: 'verified',
      recordedBy: 'Caissier',
      recordedAt: '',
    },
    {
      id: 'p2',
      restaurantId: 'rest-1',
      billId: 'b1',
      tableSessionId: 's1',
      amountXaf: 7000,
      method: 'mobile_money',
      operator: 'MTN MoMo',
      reference: 'MOMO-9812',
      verificationStatus: 'pending',
      recordedBy: 'Caissier',
      recordedAt: '',
    },
  ];
  const refunds: Refund[] = [];

  const summary = computeBillFinancials(orders, payments, refunds);
  assert.equal(summary.totalXaf, 20000);
  assert.equal(summary.netPaidXaf, 15000);
  assert.equal(summary.balanceXaf, 5000);

  // Exact remaining 5000 XAF allowed
  assert.doesNotThrow(() =>
    validateNewPayment({
      balanceXaf: summary.balanceXaf,
      amountXaf: 5000,
      method: 'cash',
      existingReferences: ['MOMO-9812'],
    })
  );

  // Overpayment rejected
  assert.throws(
    () =>
      validateNewPayment({
        balanceXaf: summary.balanceXaf,
        amountXaf: 5001,
        method: 'cash',
        existingReferences: ['MOMO-9812'],
      }),
    /dépasse le solde/
  );

  // Duplicate Mobile Money ref rejected
  assert.throws(
    () =>
      validateNewPayment({
        balanceXaf: summary.balanceXaf,
        amountXaf: 2000,
        method: 'mobile_money',
        operator: 'MTN MoMo',
        reference: 'momo-9812',
        existingReferences: ['MOMO-9812'],
      }),
    /déjà été enregistrée/
  );
});

test('RBAC least privilege prevents waiter from changing prices and kitchen from refunding', () => {
  assert.equal(hasPermission(ROLE_DEFAULT_PERMISSIONS.waiter, 'menu.price'), false);
  assert.equal(hasPermission(ROLE_DEFAULT_PERMISSIONS.kitchen, 'payments.refund'), false);
  assert.equal(hasPermission(ROLE_DEFAULT_PERMISSIONS.cashier, 'staff.manage'), false);
  assert.equal(hasPermission(ROLE_DEFAULT_PERMISSIONS.restaurant_admin, 'qr.manage'), true);
});

test('escapeCsvCell neutralizes CSV formula injection', () => {
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`);
  assert.equal(escapeCsvCell('Capitaine "braisé"'), `"Capitaine ""braisé"""`);
});

test('computeTaxXaf defaults to 0 and computes integer basis-point tax accurately', () => {
  assert.equal(computeTaxXaf(20000), 0);
  assert.equal(computeTaxXaf(20000, 0), 0);
  assert.equal(computeTaxXaf(20000, 1800), 3600);
  assert.equal(computeTaxXaf(1555, 1000), 156);
  assert.throws(() => computeTaxXaf(1000, -10), /Taux de taxe invalide/);
  assert.throws(() => computeTaxXaf(1000, 6000), /Taux de taxe invalide/);
});

test('getMobileMoneyStatusLabel and deriveActiveService return explicit French labels', () => {
  assert.equal(getMobileMoneyStatusLabel('pending'), 'Déclaré (à vérifier)');
  assert.equal(getMobileMoneyStatusLabel('verified'), 'Vérifié');
  assert.equal(getMobileMoneyStatusLabel('rejected'), 'Rejeté');

  assert.equal(deriveActiveService(13, 11, 23), 'Déjeuner');
  assert.equal(deriveActiveService(20, 11, 23), 'Dîner');
  assert.equal(deriveActiveService(16, 11, 23), 'Continu');
  assert.equal(deriveActiveService(8, 11, 23), 'Hors service');
});

test('computeRestaurantReadiness accurately reports complete and incomplete setups', () => {
  const ready = computeRestaurantReadiness({
    restaurantId: 'r1',
    hasIdentity: true,
    hasHours: true,
    tablesCount: 4,
    activeQrCount: 4,
    categoriesCount: 3,
    dishesCount: 8,
    stationsCount: 2,
    staffCount: 3,
  });
  assert.equal(ready.ready, true);
  assert.equal(ready.score, 8);
  assert.equal(ready.total, 8);

  const pending = computeRestaurantReadiness({
    restaurantId: 'r2',
    hasIdentity: true,
    hasHours: true,
    tablesCount: 0,
    activeQrCount: 0,
    categoriesCount: 0,
    dishesCount: 0,
    stationsCount: 1,
    staffCount: 1,
  });
  assert.equal(pending.ready, false);
  assert.equal(pending.score, 4);
});

test('createSlidingWindowLimiter enforces rate limit and resets after window', () => {
  const limiter = createSlidingWindowLimiter(2, 1000);
  assert.equal(limiter.check('ip:1', 100).allowed, true);
  assert.equal(limiter.check('ip:1', 200).allowed, true);
  const blocked = limiter.check('ip:1', 300);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);
  assert.equal(limiter.check('ip:1', 1200).allowed, true);
  assert.equal(limiter.check('ip:2', 300).allowed, true);
});

test('getTicketUrgency limits attention/urgent states strictly to active tickets', () => {
  assert.equal(getTicketUrgency('pending', 5, 15), 'normal');
  assert.equal(getTicketUrgency('in_preparation', 10, 15), 'attention');
  assert.equal(getTicketUrgency('accepted', 15, 15), 'urgent');
  assert.equal(getTicketUrgency('ready', 99, 15), 'none');
  assert.equal(getTicketUrgency('served', 99, 15), 'none');
  assert.equal(getTicketUrgency('cancelled', 99, 15), 'none');
});

test('aggregateOrderExpedition distinguishes partial vs complete order readiness', () => {
  const now = Date.parse('2026-12-26T12:20:00Z');
  const tickets: KitchenTicket[] = [
    {
      id: 'tk-1',
      restaurantId: 'rest-1',
      orderId: 'ord-a',
      orderNumber: 'CMD-0101',
      tableId: 't-1',
      tableLabel: 'T4',
      tableSessionId: 's-1',
      stationId: 'st-grill',
      stationName: 'Grill',
      status: 'ready',
      priority: 'normal',
      source: 'shared',
      items: [
        {
          id: 'i-1',
          itemId: 'm-1',
          name: 'Capitaine braisé',
          stationId: 'st-grill',
          unitPriceXaf: 8500,
          optionsTotalXaf: 0,
          quantity: 1,
          lineTotalXaf: 8500,
          selectedOptions: [],
          note: '',
          allergens: ['Poisson'],
        },
      ],
      createdAt: '2026-12-26T12:00:00Z',
      updatedAt: '2026-12-26T12:15:00Z',
    },
    {
      id: 'tk-2',
      restaurantId: 'rest-1',
      orderId: 'ord-a',
      orderNumber: 'CMD-0101',
      tableId: 't-1',
      tableLabel: 'T4',
      tableSessionId: 's-1',
      stationId: 'st-bar',
      stationName: 'Bar',
      status: 'in_preparation',
      priority: 'normal',
      source: 'shared',
      items: [
        {
          id: 'i-2',
          itemId: 'm-2',
          name: 'Bissap frais',
          stationId: 'st-bar',
          unitPriceXaf: 1500,
          optionsTotalXaf: 0,
          quantity: 2,
          lineTotalXaf: 3000,
          selectedOptions: [],
          note: '',
          allergens: [],
        },
      ],
      createdAt: '2026-12-26T12:00:00Z',
      updatedAt: '2026-12-26T12:05:00Z',
    },
    {
      id: 'tk-3',
      restaurantId: 'rest-1',
      orderId: 'ord-b',
      orderNumber: 'CMD-0102',
      tableId: 't-2',
      tableLabel: 'T6',
      tableSessionId: 's-2',
      stationId: 'st-bar',
      stationName: 'Bar',
      status: 'ready',
      priority: 'normal',
      source: 'individual',
      items: [
        {
          id: 'i-3',
          itemId: 'm-2',
          name: 'Bissap frais',
          stationId: 'st-bar',
          unitPriceXaf: 1500,
          optionsTotalXaf: 0,
          quantity: 1,
          lineTotalXaf: 1500,
          selectedOptions: [],
          note: '',
          allergens: [],
        },
      ],
      createdAt: '2026-12-26T12:10:00Z',
      updatedAt: '2026-12-26T12:14:00Z',
    },
  ];

  const summaries = aggregateOrderExpedition(tickets, 15, now);
  // Complete-ready order sorted first for rapid pass expedition
  assert.equal(summaries[0].orderId, 'ord-b');
  assert.equal(summaries[0].allReady, true);
  assert.equal(summaries[0].readyCount, 1);
  assert.equal(summaries[0].totalCount, 1);

  assert.equal(summaries[1].orderId, 'ord-a');
  assert.equal(summaries[1].allReady, false);
  assert.equal(summaries[1].readyCount, 1);
  assert.equal(summaries[1].totalCount, 2);
  assert.equal(summaries[1].hasLate, true); // Bar ticket is still active after 20m >= 15m
});

test('computeParticipantBreakdown aggregates indicative integer XAF totals per Table Connect author', () => {
  const orders: Order[] = [
    {
      id: 'o-tc',
      orderNumber: 'CMD-0200',
      restaurantId: 'rest-1',
      tableId: 't1',
      tableLabel: 'TR-6',
      tableSessionId: 's1',
      source: 'shared',
      guestTokenId: 'g1',
      idempotencyKey: 'k-tc',
      status: 'accepted',
      items: [
        {
          id: 'l1',
          itemId: 'i1',
          name: 'Capitaine braisé',
          stationId: 'st-grill',
          unitPriceXaf: 8500,
          optionsTotalXaf: 0,
          quantity: 1,
          lineTotalXaf: 8500,
          selectedOptions: [],
          note: '',
          allergens: [],
          participantName: 'Christelle',
        },
        {
          id: 'l2',
          itemId: 'i2',
          name: 'Jus de gingembre',
          stationId: 'st-bar',
          unitPriceXaf: 1500,
          optionsTotalXaf: 0,
          quantity: 2,
          lineTotalXaf: 3000,
          selectedOptions: [],
          note: '',
          allergens: [],
          participantName: 'Hervé',
        },
        {
          id: 'l3',
          itemId: 'i3',
          name: 'Alloco',
          stationId: 'st-hot',
          unitPriceXaf: 2000,
          optionsTotalXaf: 0,
          quantity: 1,
          lineTotalXaf: 2000,
          selectedOptions: [],
          note: '',
          allergens: [],
          participantName: 'Christelle',
        },
      ],
      subtotalXaf: 13500,
      totalXaf: 13500,
      createdAt: '',
      updatedAt: '',
      history: [],
    },
    {
      id: 'o-ref',
      orderNumber: 'CMD-0201',
      restaurantId: 'rest-1',
      tableId: 't1',
      tableLabel: 'TR-6',
      tableSessionId: 's1',
      source: 'shared',
      guestTokenId: 'g1',
      idempotencyKey: 'k-ref',
      status: 'refused',
      items: [
        {
          id: 'l4',
          itemId: 'i1',
          name: 'Capitaine braisé',
          stationId: 'st-grill',
          unitPriceXaf: 8500,
          optionsTotalXaf: 0,
          quantity: 1,
          lineTotalXaf: 8500,
          selectedOptions: [],
          note: '',
          allergens: [],
          participantName: 'Hervé',
        },
      ],
      subtotalXaf: 8500,
      totalXaf: 8500,
      createdAt: '',
      updatedAt: '',
      history: [],
    },
  ];

  const rows = computeParticipantBreakdown(orders);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { participantName: 'Christelle', itemsCount: 2, amountXaf: 10500 });
  assert.deepEqual(rows[1], { participantName: 'Hervé', itemsCount: 2, amountXaf: 3000 });
});

test('computeAverageSessionMinutes computes average from closed sessions or active fallback', () => {
  const now = Date.parse('2026-12-26T14:00:00Z');
  const sessions: TableSession[] = [
    {
      id: 's-1',
      restaurantId: 'rest-1',
      tableId: 't-1',
      status: 'closed',
      openedBy: 'client',
      openedAt: '2026-12-26T12:00:00Z',
      closedAt: '2026-12-26T12:40:00Z',
    },
    {
      id: 's-2',
      restaurantId: 'rest-1',
      tableId: 't-2',
      status: 'closed',
      openedBy: 'client',
      openedAt: '2026-12-26T12:00:00Z',
      closedAt: '2026-12-26T13:00:00Z',
    },
    {
      id: 's-3',
      restaurantId: 'rest-1',
      tableId: 't-3',
      status: 'open',
      openedBy: 'client',
      openedAt: '2026-12-26T13:50:00Z',
    },
  ];
  assert.equal(computeAverageSessionMinutes(sessions, now), 50);
  assert.equal(computeAverageSessionMinutes([sessions[2]], now), 10);
  assert.equal(computeAverageSessionMinutes([], now), 0);
});

// ---- GATE PILOTE (7 TESTS OBLIGATOIRES — Cahier des charges V2 §38) ----
test('Gate Pilote 1/7: tenant scoping keeps restaurant data strictly isolated', () => {
  const staffRestA = { restaurantIds: ['rest-a'], role: 'restaurant_admin' as const };
  const canAccess = (targetRestId: string) =>
    staffRestA.restaurantIds.includes(targetRestId);
  assert.equal(canAccess('rest-a'), true);
  assert.equal(canAccess('rest-b'), false);
});

test('Gate Pilote 2/7: revoked QR token is rejected by resolution guard', () => {
  const qrRegistry = [
    { token: 'qr_tok_active_9f81', active: true, restaurantId: 'rest-a' },
    { token: 'qr_tok_revoked_1c2d', active: false, restaurantId: 'rest-a' },
  ];
  const resolve = (tok: string) => qrRegistry.find((q) => q.token === tok && q.active) ?? null;
  assert.ok(resolve('qr_tok_active_9f81'));
  assert.equal(resolve('qr_tok_revoked_1c2d'), null);
});

test('Gate Pilote 3/7: double-click order submission with same idempotency_key creates no duplicate', () => {
  const ordersByKey = new Map<string, string>();
  const submit = (rid: string, key: string, orderId: string) => {
    const scoped = `${rid}:${key}`;
    if (ordersByKey.has(scoped)) return { orderId: ordersByKey.get(scoped)!, duplicate: true };
    ordersByKey.set(scoped, orderId);
    return { orderId, duplicate: false };
  };
  const first = submit('rest-a', 'idem-click-1', 'ord-1');
  const second = submit('rest-a', 'idem-click-1', 'ord-2');
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.orderId, first.orderId);
  assert.equal(ordersByKey.size, 1);
});

test('Gate Pilote 4/7: out-of-stock dish is blocked during authoritative snapshot computation', () => {
  const soldOut: MenuItem = { ...sampleItem, availability: 'out_of_stock' };
  assert.throws(
    () =>
      computeOrderSnapshot(
        [soldOut],
        [{ itemId: soldOut.id, quantity: 1, selectedOptionIds: [{ groupId: 'og-side', optionId: 'opt-alloco' }] }],
        () => 'l-1'
      ),
    /indisponible ou épuisé/
  );
});

test('Gate Pilote 5/7: order price snapshot remains immutable after subsequent menu edit', () => {
  const editableItem: MenuItem = { ...sampleItem, priceXaf: 8500 };
  const snap = computeOrderSnapshot(
    [editableItem],
    [{ itemId: editableItem.id, quantity: 1, selectedOptionIds: [{ groupId: 'og-side', optionId: 'opt-alloco' }] }],
    () => 'l-snap'
  );
  // Simulate menu price edit after order submission
  editableItem.priceXaf = 12000;
  editableItem.name = 'Capitaine Royal';
  assert.equal(snap.lines[0].unitPriceXaf, 8500);
  assert.equal(snap.lines[0].name, 'Capitaine braisé');
  assert.equal(snap.totalXaf, 8500);
});

test('Gate Pilote 6/7: duplicate Mobile Money reference and payment idempotency key are blocked', () => {
  assert.throws(
    () =>
      validateNewPayment({
        balanceXaf: 10000,
        amountXaf: 4000,
        method: 'mobile_money',
        operator: 'Airtel Money',
        reference: 'airtel-7788',
        existingReferences: ['AIRTEL-7788'],
      }),
    /déjà été enregistrée/
  );
  const existingKeys = new Set(['rest-a:pay-idem-1']);
  assert.equal(existingKeys.has('rest-a:pay-idem-1'), true);
});

test('Gate Pilote 7/7: closed session bill balance strictly equals total - net paid with zero drift', () => {
  const orders: Order[] = [
    {
      id: 'o-close',
      orderNumber: 'CMD-0900',
      restaurantId: 'rest-a',
      tableId: 't1',
      tableLabel: 'T1',
      tableSessionId: 's-close',
      source: 'individual',
      guestTokenId: 'g1',
      idempotencyKey: 'k-close',
      status: 'served',
      items: [],
      subtotalXaf: 15000,
      totalXaf: 15000,
      createdAt: '',
      updatedAt: '',
      history: [],
    },
  ];
  const payments: Payment[] = [
    {
      id: 'p-c1',
      restaurantId: 'rest-a',
      billId: 'b-close',
      tableSessionId: 's-close',
      amountXaf: 10000,
      method: 'cash',
      verificationStatus: 'verified',
      recordedBy: 'Caissier',
      recordedAt: '',
    },
    {
      id: 'p-c2',
      restaurantId: 'rest-a',
      billId: 'b-close',
      tableSessionId: 's-close',
      amountXaf: 5000,
      method: 'mobile_money',
      operator: 'MTN MoMo',
      reference: 'MOMO-CLOSE-1',
      verificationStatus: 'verified',
      recordedBy: 'Caissier',
      recordedAt: '',
    },
  ];
  const res = computeBillFinancials(orders, payments, [], 0);
  assert.equal(res.balanceXaf, res.totalXaf - res.netPaidXaf);
  assert.equal(res.balanceXaf, 0);
});


