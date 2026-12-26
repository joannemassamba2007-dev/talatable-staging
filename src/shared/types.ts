export type Role =
  | 'super_admin'
  | 'owner'
  | 'restaurant_admin'
  | 'manager'
  | 'waiter'
  | 'kitchen'
  | 'cashier';

export type Permission =
  | 'orders.read'
  | 'orders.create'
  | 'orders.validate'
  | 'orders.cancel'
  | 'kitchen.read'
  | 'kitchen.manage'
  | 'menu.read'
  | 'menu.write'
  | 'menu.price'
  | 'tables.read'
  | 'tables.write'
  | 'qr.manage'
  | 'requests.manage'
  | 'stock.read'
  | 'stock.adjust'
  | 'bills.read'
  | 'payments.create'
  | 'payments.refund'
  | 'cash.close'
  | 'reports.read'
  | 'reports.export'
  | 'staff.manage'
  | 'settings.manage'
  | 'audit.read'
  | 'platform.manage';

export type RestaurantStatus = 'pending' | 'active' | 'suspended' | 'closed';

export type ValidationMode = 'auto' | 'manual';

export type SessionOpenMode = 'auto_on_order' | 'waiter_only';

export type TablePhysicalStatus =
  | 'available'
  | 'occupied'
  | 'to_clean'
  | 'blocked'
  | 'disabled';

export type TableSessionStatus = 'open' | 'settling' | 'closed' | 'cancelled';

export type ItemAvailability =
  | 'available'
  | 'out_of_stock'
  | 'temp_unavailable'
  | 'scheduled';

export type OrderStatus =
  | 'submitted'
  | 'pending_validation'
  | 'accepted'
  | 'in_preparation'
  | 'partially_ready'
  | 'ready'
  | 'in_service'
  | 'served'
  | 'refused'
  | 'cancelled';

export type KitchenTicketStatus =
  | 'pending'
  | 'accepted'
  | 'in_preparation'
  | 'ready'
  | 'served'
  | 'cancelled';

export type WaiterRequestType =
  | 'waiter'
  | 'water'
  | 'cutlery'
  | 'spice_sauce'
  | 'bill'
  | 'help';

export type WaiterRequestStatus =
  | 'new'
  | 'in_progress'
  | 'completed'
  | 'impossible';

export type PaymentMethod = 'cash' | 'mobile_money';

export type MobileMoneyOperator = 'MTN MoMo' | 'Airtel Money';

export type VerificationStatus = 'pending' | 'verified' | 'rejected';

export type StockUnit = 'kg' | 'g' | 'L' | 'ml' | 'piece' | 'paquet';

export type InventoryMovementType =
  | 'purchase'
  | 'entry'
  | 'consumption'
  | 'loss'
  | 'breakage'
  | 'correction'
  | 'inventory'
  | 'reservation'
  | 'release';

export interface Organization {
  id: string;
  name: string;
  createdAt: string;
}

export interface RestaurantSettings {
  validationMode: ValidationMode;
  sessionOpenMode: SessionOpenMode;
  allowSharedCart: boolean;
  taxRateBps: number; // integer basis points (0 = no tax, 1800 = 18%)
  timezone: string;
  currency: 'XAF';
  prepAlertMinutes: number;
  serviceStartHour: number;
  serviceEndHour: number;
  consumeStockOn: 'accepted' | 'in_preparation' | 'served';
  soundAlertsEnabled: boolean;
}

export interface Restaurant {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  city: string;
  address: string;
  phone: string;
  tagline: string;
  status: RestaurantStatus;
  statusReason?: string;
  invoicePrefix: string;
  invoiceSequence: number;
  settings: RestaurantSettings;
  createdAt: string;
}

export interface StaffMember {
  id: string;
  organizationId: string;
  restaurantIds: string[]; // empty for platform super_admin or scoped per restaurant
  name: string;
  email: string;
  phone: string;
  passwordHash: string;
  role: Role;
  permissions: Permission[];
  stationIds?: string[];
  active: boolean;
  createdAt: string;
}

export interface PublicStaffMember {
  id: string;
  organizationId: string;
  restaurantIds: string[];
  name: string;
  email: string;
  phone: string;
  role: Role;
  permissions: Permission[];
  stationIds?: string[];
  active: boolean;
}

export interface DiningZone {
  id: string;
  restaurantId: string;
  name: string;
  sortOrder: number;
}

export interface RestaurantTable {
  id: string;
  restaurantId: string;
  zoneId: string;
  label: string;
  capacity: number;
  status: TablePhysicalStatus;
  assignedWaiterId?: string;
  activeQrId?: string;
}

export interface QRCodeRecord {
  id: string;
  restaurantId: string;
  tableId: string;
  token: string;
  active: boolean;
  createdAt: string;
  revokedAt?: string;
  replacedByQrId?: string;
  revokeReason?: string;
}

export interface TableSession {
  id: string;
  restaurantId: string;
  tableId: string;
  status: TableSessionStatus;
  guestCount?: number;
  openedBy: string;
  openedAt: string;
  closedAt?: string;
  closedBy?: string;
  closeReason?: string;
}

export interface WaiterAssignment {
  id: string;
  restaurantId: string;
  userId: string;
  waiterName: string;
  tableId: string;
  tableLabel: string;
  serviceDate: string; // YYYY-MM-DD
  serviceLabel: string; // Déjeuner | Dîner | Continu
  assignedAt: string;
  assignedBy: string;
}

export type NotificationCategory =
  | 'order'
  | 'kitchen'
  | 'request'
  | 'stock'
  | 'payment'
  | 'closing'
  | 'system';

export interface AppNotification {
  id: string;
  restaurantId: string;
  tableSessionId?: string;
  category: NotificationCategory;
  title: string;
  message: string;
  readBy: string[];
  createdAt: string;
}

export interface ReadinessCheckItem {
  key:
    | 'identity'
    | 'hours'
    | 'tables'
    | 'qr'
    | 'categories'
    | 'dishes'
    | 'stations'
    | 'staff';
  label: string;
  description: string;
  done: boolean;
  count?: number;
}

export interface RestaurantReadiness {
  restaurantId: string;
  score: number;
  total: number;
  ready: boolean;
  checks: ReadinessCheckItem[];
}

export interface KitchenStation {
  id: string;
  restaurantId: string;
  name: string;
  code: string;
  sortOrder: number;
}

export interface OptionItem {
  id: string;
  label: string;
  priceDeltaXaf: number; // integer >= 0
  available: boolean;
}

export interface OptionGroup {
  id: string;
  name: string;
  required: boolean;
  minSelect: number;
  maxSelect: number;
  options: OptionItem[];
}

export interface MenuCategory {
  id: string;
  restaurantId: string;
  name: string;
  slug: string;
  iconKey: string;
  thumbnailUrl?: string;
  sortOrder: number;
  active: boolean;
}

export interface RecipeLine {
  ingredientId: string;
  quantity: number;
  unit: StockUnit;
}

export interface MenuItem {
  id: string;
  restaurantId: string;
  categoryId: string;
  stationId: string;
  name: string;
  description: string;
  priceXaf: number; // integer XAF
  prepTimeMin: number;
  prepTimeMax: number;
  calories?: number;
  imageUrl?: string;
  availability: ItemAvailability;
  allergens: string[];
  featured: boolean;
  pairedItemIds: string[];
  optionGroups: OptionGroup[];
  trackFinishedStock: boolean;
  finishedStockPhysical: number;
  finishedStockReserved: number;
  lowStockThreshold: number;
  recipe: RecipeLine[];
  sortOrder: number;
}

export interface SelectedOptionSnapshot {
  groupId: string;
  groupName: string;
  optionId: string;
  optionLabel: string;
  priceDeltaXaf: number;
}

export interface CartParticipant {
  id: string;
  name: string;
  joinedAt: string;
}

export interface CartItemInput {
  itemId: string;
  quantity: number;
  selectedOptionIds: { groupId: string; optionId: string }[];
  note?: string;
  participantName?: string;
}

export interface SharedCartItem {
  lineId: string;
  itemId: string;
  quantity: number;
  selectedOptionIds: { groupId: string; optionId: string }[];
  note: string;
  participantId: string;
  participantName: string;
  addedAt: string;
}

export interface SharedCart {
  id: string;
  restaurantId: string;
  tableSessionId: string;
  joinCode: string;
  active: boolean;
  version: number; // optimistic concurrency control
  creatorParticipantId: string;
  participants: CartParticipant[];
  items: SharedCartItem[];
  updatedAt: string;
}

export interface OrderItemSnapshot {
  id: string;
  itemId: string;
  name: string;
  stationId: string;
  unitPriceXaf: number;
  optionsTotalXaf: number;
  quantity: number;
  lineTotalXaf: number;
  selectedOptions: SelectedOptionSnapshot[];
  note: string;
  allergens: string[];
  participantName?: string;
  modifiedFlag?: boolean;
}

export interface OrderStatusHistoryEntry {
  from: OrderStatus | null;
  to: OrderStatus;
  actor: string;
  reason?: string;
  at: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  restaurantId: string;
  tableId: string;
  tableLabel: string;
  tableSessionId: string;
  source: 'individual' | 'shared' | 'staff';
  createdByStaffName?: string;
  guestTokenId: string;
  idempotencyKey: string;
  status: OrderStatus;
  items: OrderItemSnapshot[];
  subtotalXaf: number;
  totalXaf: number;
  refusalReason?: string;
  createdAt: string;
  updatedAt: string;
  history: OrderStatusHistoryEntry[];
}

export interface KitchenTicket {
  id: string;
  restaurantId: string;
  orderId: string;
  orderNumber: string;
  tableId: string;
  tableLabel: string;
  tableSessionId: string;
  stationId: string;
  stationName: string;
  status: KitchenTicketStatus;
  priority: 'normal' | 'rush';
  source?: 'individual' | 'shared' | 'staff';
  dueAt?: string;
  items: OrderItemSnapshot[];
  correctionBanner?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WaiterRequest {
  id: string;
  restaurantId: string;
  tableId: string;
  tableLabel: string;
  tableSessionId: string;
  type: WaiterRequestType;
  note?: string;
  status: WaiterRequestStatus;
  assignedToId?: string;
  assignedToName?: string;
  outcomeNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Ingredient {
  id: string;
  restaurantId: string;
  name: string;
  unit: StockUnit;
  physicalQty: number;
  reservedQty: number;
  lowStockThreshold: number;
  updatedAt: string;
}

export interface InventoryMovement {
  id: string;
  restaurantId: string;
  targetType: 'ingredient' | 'menu_item';
  targetId: string;
  targetName: string;
  type: InventoryMovementType;
  deltaQty: number;
  unit: StockUnit | 'portion';
  referenceKey: string;
  reason: string;
  actor: string;
  createdAt: string;
}

export interface StockReservation {
  id: string;
  restaurantId: string;
  orderId: string;
  targetType: 'ingredient' | 'menu_item';
  targetId: string;
  quantity: number;
  unit: StockUnit | 'portion';
  status: 'reserved' | 'consumed' | 'released';
  createdAt: string;
  resolvedAt?: string;
}

export interface Payment {
  id: string;
  restaurantId: string;
  billId: string;
  tableSessionId: string;
  amountXaf: number;
  method: PaymentMethod;
  operator?: MobileMoneyOperator;
  reference?: string;
  verificationStatus: VerificationStatus;
  idempotencyKey?: string;
  recordedBy: string;
  recordedAt: string;
  note?: string;
}

export interface Refund {
  id: string;
  restaurantId: string;
  billId: string;
  originalPaymentId: string;
  amountXaf: number;
  reason: string;
  actor: string;
  createdAt: string;
}

export type InvoiceStatus = 'issued' | 'cancelled' | 'credit_note';

export interface Invoice {
  id: string;
  restaurantId: string;
  billId: string;
  tableSessionId: string;
  tableLabel: string;
  invoiceNumber: string;
  status: InvoiceStatus;
  originalInvoiceId?: string;
  reason?: string;
  issuedAt: string;
  restaurantSnapshot: {
    name: string;
    address: string;
    city: string;
    phone: string;
  };
  lines: OrderItemSnapshot[];
  subtotalXaf: number;
  taxRateBps?: number;
  taxXaf: number;
  totalXaf: number;
  paidXaf: number;
  balanceXaf: number;
  issuedBy: string;
}

export interface TableBill {
  id: string;
  restaurantId: string;
  tableId: string;
  tableLabel: string;
  tableSessionId: string;
  status: 'open' | 'settled' | 'closed_exception';
  orderIds: string[];
  subtotalXaf: number;
  taxXaf: number;
  totalXaf: number;
  paidXaf: number;
  refundedXaf: number;
  balanceXaf: number;
  invoiceId?: string;
  updatedAt: string;
}

export interface CashClosing {
  id: string;
  restaurantId: string;
  periodDate: string;
  expectedCashXaf: number;
  countedCashXaf: number;
  varianceXaf: number;
  expectedMobileMoneyXaf: number;
  refundsXaf: number;
  mobileRefs: string[];
  note: string;
  closedBy: string;
  closedAt: string;
}

export interface AuditLog {
  id: string;
  restaurantId: string; // 'platform' for platform-level events
  actor: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  oldValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
  ipAddress?: string;
  createdAt: string;
}

export interface GuestSessionToken {
  token: string;
  participantId: string;
  participantName: string;
  restaurantId: string;
  tableId: string;
  tableSessionId: string;
  createdAt: string;
  expiresAt: string;
}

export interface StaffSessionToken {
  token: string;
  staffId: string;
  createdAt: string;
  expiresAt: string;
}

export interface AppDatabase {
  organizations: Organization[];
  restaurants: Restaurant[];
  staff: StaffMember[];
  zones: DiningZone[];
  tables: RestaurantTable[];
  qrCodes: QRCodeRecord[];
  sessions: TableSession[];
  stations: KitchenStation[];
  categories: MenuCategory[];
  menuItems: MenuItem[];
  sharedCarts: SharedCart[];
  orders: Order[];
  tickets: KitchenTicket[];
  waiterRequests: WaiterRequest[];
  ingredients: Ingredient[];
  inventoryMovements: InventoryMovement[];
  stockReservations: StockReservation[];
  bills: TableBill[];
  payments: Payment[];
  refunds: Refund[];
  invoices: Invoice[];
  cashClosings: CashClosing[];
  auditLogs: AuditLog[];
  waiterAssignments: WaiterAssignment[];
  notifications: AppNotification[];
  guestTokens: GuestSessionToken[];
  staffTokens: StaffSessionToken[];
  orderSeqByRestaurant: Record<string, number>;
}
