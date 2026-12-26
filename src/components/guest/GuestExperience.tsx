import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  Coffee,
  Copy,
  Droplets,
  Flame,
  Fish,
  HelpCircle,
  Minus,
  Plus,
  ReceiptText,
  RotateCcw,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  Users,
  Utensils,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { formatXAF, getMobileMoneyStatusLabel } from '../../shared/domain';
import type {
  CartItemInput,
  MenuItem,
  WaiterRequestType,
} from '../../shared/types';
import type { GuestMenuPayload, GuestStatePayload } from '../../utils/api';
import {
  DishImage,
  OrderStatusLabel,
  RequestStatusLabel,
} from '../ui/Primitives';
import { ConnectedBottomDock, type GuestTab } from './ConnectedBottomDock';
import { DishDetailSheet } from './DishDetailSheet';

const HERO_BANNER_IMG = '/src/assets/images/hero_grill_platter_1798107586206.jpg';

const REQUEST_OPTIONS: {
  type: WaiterRequestType;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}[] = [
  { type: 'waiter', label: 'Appeler un serveur', Icon: Bell },
  { type: 'water', label: 'Demander de l’eau', Icon: Droplets },
  { type: 'cutlery', label: 'Couverts & serviettes', Icon: Utensils },
  { type: 'spice_sauce', label: 'Piment / Sauce', Icon: Flame },
  { type: 'bill', label: 'Demander l’addition', Icon: ReceiptText },
  { type: 'help', label: 'Autre aide', Icon: HelpCircle },
];

export interface LocalCartLine {
  uid: string;
  input: CartItemInput;
  itemName: string;
  imageUrl?: string;
  unitPriceXaf: number;
  optionsTotalXaf: number;
  optionLabels: string[];
}

interface GuestExperienceProps {
  menu: GuestMenuPayload;
  state: GuestStatePayload;
  participantName: string;
  localCart: LocalCartLine[];
  submitting: boolean;
  onAddLocalCart: (input: CartItemInput, item: MenuItem) => void;
  onUpdateLocalQty: (uid: string, delta: number) => void;
  onRemoveLocalLine: (uid: string) => void;
  onSubmitIndividualOrder: () => Promise<void>;
  onQuickOrder: (input: CartItemInput) => Promise<void>;
  onCreateRequest: (type: WaiterRequestType, note?: string) => Promise<void>;
  onEnsureSharedCart: () => Promise<void>;
  onJoinSharedCart: (code: string, name: string) => Promise<void>;
  onAddSharedItem: (input: CartItemInput) => Promise<void>;
  onRemoveSharedItem: (lineId: string) => Promise<void>;
  onSubmitSharedCart: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

function CategoryIcon({ iconKey }: { iconKey: string }) {
  switch (iconKey) {
    case 'flame':
      return <Flame className="h-4 w-4" aria-hidden="true" />;
    case 'fish':
      return <Fish className="h-4 w-4" aria-hidden="true" />;
    case 'cup':
      return <Coffee className="h-4 w-4" aria-hidden="true" />;
    default:
      return <UtensilsCrossed className="h-4 w-4" aria-hidden="true" />;
  }
}

export function GuestExperience({
  menu,
  state,
  participantName,
  localCart,
  submitting,
  onAddLocalCart,
  onUpdateLocalQty,
  onRemoveLocalLine,
  onSubmitIndividualOrder,
  onQuickOrder,
  onCreateRequest,
  onEnsureSharedCart,
  onJoinSharedCart,
  onAddSharedItem,
  onRemoveSharedItem,
  onSubmitSharedCart,
  onNotify,
}: GuestExperienceProps) {
  const [activeTab, setActiveTab] = useState<GuestTab>('menu');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [showFilters, setShowFilters] = useState(false);
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [onlyFast, setOnlyFast] = useState(false);
  const [noAllergens, setNoAllergens] = useState(false);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('talatable_favorites') || '[]');
    } catch {
      return [];
    }
  });
  const [detailItem, setDetailItem] = useState<(MenuItem & { availablePortions: number | null }) | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [callDrawerOpen, setCallDrawerOpen] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joinNameInput, setJoinNameInput] = useState(participantName);
  const [requestNote, setRequestNote] = useState('');

  const toggleFavorite = (id: string) => {
    setFavorites((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem('talatable_favorites', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menu.items.filter((item) => {
      if (selectedCategoryId !== 'all' && item.categoryId !== selectedCategoryId) return false;
      if (onlyAvailable && item.availability !== 'available') return false;
      if (onlyFast && item.prepTimeMax > 15) return false;
      if (noAllergens && item.allergens.length > 0) return false;
      if (onlyFavorites && !favorites.includes(item.id)) return false;
      if (q) {
        const hay = `${item.name} ${item.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [menu.items, selectedCategoryId, searchQuery, onlyAvailable, onlyFast, noAllergens, onlyFavorites, favorites]);

  const featuredItems = useMemo(
    () => menu.items.filter((m) => m.featured && m.availability === 'available').slice(0, 4),
    [menu.items]
  );

  const heroDish = useMemo(
    () => menu.items.find((m) => m.id === 'item-plateau') ?? featuredItems[0] ?? menu.items[0],
    [menu.items, featuredItems]
  );

  const localTotalEstimate = useMemo(
    () => localCart.reduce((s, l) => s + (l.unitPriceXaf + l.optionsTotalXaf) * l.input.quantity, 0),
    [localCart]
  );

  const localQtyCount = useMemo(
    () => localCart.reduce((s, l) => s + l.input.quantity, 0),
    [localCart]
  );

  const sharedQtyCount = useMemo(
    () => state.sharedCart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0,
    [state.sharedCart]
  );

  const activeOrdersCount = useMemo(
    () => state.orders.filter((o) => !['served', 'refused', 'cancelled'].includes(o.status)).length,
    [state.orders]
  );

  const pairedForDetail = useMemo(() => {
    if (!detailItem) return [];
    const byId = detailItem.pairedItemIds
      .map((id) => menu.items.find((m) => m.id === id))
      .filter(Boolean) as (MenuItem & { availablePortions: number | null })[];
    if (byId.length > 0) return byId;
    return menu.items.filter((m) => m.id !== detailItem.id && m.availability === 'available').slice(0, 3);
  }, [detailItem, menu.items]);

  const upsellSuggestions = useMemo(() => {
    if (localCart.length === 0) return [];
    const inCartIds = new Set(localCart.map((l) => l.input.itemId));
    const categoryNames = new Map(menu.categories.map((c) => [c.id, c.name]));
    const pairedIds = new Set<string>();
    for (const line of localCart) {
      const item = menu.items.find((m) => m.id === line.input.itemId);
      if (item?.pairedItemIds) {
        for (const pid of item.pairedItemIds) pairedIds.add(pid);
      }
    }
    const candidates = menu.items.filter(
      (m) =>
        m.availability === 'available' &&
        !inCartIds.has(m.id) &&
        !m.optionGroups.some((g) => g.required)
    );
    const prioritized = [
      ...candidates.filter((m) => pairedIds.has(m.id)),
      ...candidates.filter(
        (m) =>
          !pairedIds.has(m.id) &&
          /boisson|accompagn|jus|drink|side|dessert/i.test(categoryNames.get(m.categoryId) ?? '')
      ),
    ];
    return prioritized.slice(0, 2);
  }, [localCart, menu.items, menu.categories]);

  const handleReorder = (order: GuestStatePayload['orders'][number]) => {
    let addedCount = 0;
    const missingNames: string[] = [];
    for (const line of order.items) {
      const item = menu.items.find((m) => m.id === line.itemId);
      if (!item || item.availability !== 'available') {
        missingNames.push(line.name);
        continue;
      }
      onAddLocalCart(
        {
          itemId: item.id,
          quantity: line.quantity,
          selectedOptionIds: line.selectedOptions.map((o) => ({
            groupId: o.groupId,
            optionId: o.optionId,
          })),
          note: line.note,
          participantName: line.participantName || participantName || undefined,
        },
        item
      );
      addedCount += line.quantity;
    }
    if (addedCount > 0) {
      onNotify(
        missingNames.length > 0 ? 'info' : 'success',
        missingNames.length > 0
          ? `${addedCount} article(s) ajouté(s) au panier. Indisponible(s) : ${missingNames.join(', ')}.`
          : `+1 tournée : ${addedCount} article(s) ajouté(s) au panier.`
      );
      setCartOpen(true);
    } else {
      onNotify(
        'error',
        missingNames.length > 0
          ? `Aucun article disponible (${missingNames.join(', ')}).`
          : 'Aucun article à recommander.'
      );
    }
  };

  const handleQuickAdd = (item: MenuItem & { availablePortions: number | null }) => {
    if (item.availability !== 'available') {
      onNotify('error', `"${item.name}" est actuellement épuisé.`);
      return;
    }
    // If item has required option groups, open Detail Sheet so guest selects cleanly
    if (item.optionGroups.some((g) => g.required)) {
      setDetailItem(item);
      return;
    }
    onAddLocalCart(
      { itemId: item.id, quantity: 1, selectedOptionIds: [] },
      item
    );
  };

  const copyJoinCode = () => {
    if (!state.sharedCart?.joinCode) return;
    navigator.clipboard?.writeText(state.sharedCart.joinCode).catch(() => {});
    onNotify('info', `Code ${state.sharedCart.joinCode} copié.`);
  };

  return (
    <div className="min-h-screen bg-[#F6F6F6] pb-28 lg:pb-12">
      {/* Compact Sticky QR Restaurant & Table Header — matches Screen 1 clean density */}
      <header className="sticky top-0 z-30 border-b border-[#ECECEC] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          {/* Restaurant & Table Context (replaces delivery address per Annex p.53!) */}
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#111111] text-white">
              <UtensilsCrossed className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-bold text-[#111111] sm:text-base">
                {menu.restaurant.name}
              </p>
              <p className="truncate text-xs text-[#6B6B6B]">
                Table {menu.table.label} · {menu.table.zoneName}
                {menu.restaurant.activeServiceLabel && menu.restaurant.activeServiceLabel !== 'Hors service'
                  ? ` · ${menu.restaurant.activeServiceLabel}`
                  : ''}
              </p>
            </div>
          </div>

          {/* Desktop Navigation Tabs (single-line) */}
          <nav
            aria-label="Sections de table"
            className="hidden items-center gap-1 rounded-full bg-[#F4F4F5] p-1 lg:flex"
          >
            {(
              [
                { id: 'menu', label: 'Carte' },
                { id: 'shared', label: sharedQtyCount > 0 ? `Table Connect (${sharedQtyCount})` : 'Table Connect' },
                { id: 'tracking', label: activeOrdersCount > 0 ? `Suivi (${activeOrdersCount})` : 'Suivi' },
                { id: 'bill', label: 'Addition' },
              ] as { id: GuestTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-full px-4 py-2 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'bg-[#111111] text-white shadow-sm'
                    : 'text-[#52525B] hover:text-[#111111]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {/* Right Quick Actions: Call Waiter + Cart */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setCallDrawerOpen(true)}
              aria-label="Appeler le serveur"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-[#F5F5F5] text-[#111111] transition-colors hover:bg-[#EBEBEB]"
            >
              <Bell className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              aria-label={`Ouvrir le panier (${localQtyCount} articles)`}
              className="relative flex h-11 items-center gap-2 rounded-full bg-[#F25F18] px-3.5 text-sm font-semibold text-white shadow-md shadow-[#F25F18]/25 transition-transform hover:bg-[#DA500E] active:scale-95"
            >
              <ShoppingBag className="h-4.5 w-4.5" aria-hidden="true" />
              <span className="font-mono tabular-nums">{localQtyCount}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="mx-auto max-w-7xl px-4 pt-5 sm:px-6 lg:px-8">
        {state.sessionStatus !== 'open' && (
          <div className="mb-5 rounded-2xl bg-[#FFFBEB] px-4 py-3 text-sm font-medium text-[#B45309]">
            La session de la table {menu.table.label} est actuellement clôturée. Merci de solliciter le personnel pour ouvrir une nouvelle session.
          </div>
        )}

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_360px]">
          {/* LEFT MAIN COLUMN */}
          <div className="min-w-0">
            {activeTab === 'menu' && (
              <div className="space-y-6">
                {/* Editorial Dual-Tone Greeting — Direct tribute to Screen 1 */}
                <div>
                  <h1 className="font-display text-3xl font-extrabold tracking-tight text-[#111111] sm:text-4xl [text-wrap:balance]">
                    Envie de quoi{' '}
                    <span className="font-medium text-[#8E8E93]">aujourd’hui ?</span>
                  </h1>
                  <p className="mt-1.5 text-sm text-[#6B6B6B]">
                    {menu.restaurant.tagline}
                    {menu.restaurant.validationMode === 'manual'
                      ? ' · Validation par le serveur'
                      : ' · Transmission directe en cuisine'}
                  </p>
                </div>

                {/* Search Bar + Dark Circular Filter Button */}
                <div className="flex items-center gap-3">
                  <div className="relative flex-1">
                    <Search
                      className="pointer-events-none absolute left-4 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-[#9A9A9A]"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Rechercher un plat, une grillade, une boisson…"
                      aria-label="Rechercher sur la carte"
                      className="h-12 w-full rounded-full border border-[#EBEBEB] bg-white pl-11 pr-4 text-sm text-[#111111] placeholder:text-[#9A9A9A] shadow-[0_2px_10px_rgba(0,0,0,0.03)] focus:border-[#111111] focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowFilters((s) => !s)}
                    aria-label="Afficher les filtres"
                    aria-expanded={showFilters}
                    className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-colors ${
                      showFilters || onlyAvailable || onlyFast || noAllergens || onlyFavorites
                        ? 'bg-[#F25F18] text-white'
                        : 'bg-[#111111] text-white hover:bg-[#27272A]'
                    }`}
                  >
                    <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
                  </button>
                </div>

                {/* Collapsible Filter Controls */}
                {showFilters && (
                  <div className="flex flex-wrap gap-2 rounded-2xl bg-white p-3 shadow-sm">
                    {[
                      { label: 'Disponibles uniquement', active: onlyAvailable, toggle: () => setOnlyAvailable((v) => !v) },
                      { label: 'Rapides (≤ 15 min)', active: onlyFast, toggle: () => setOnlyFast((v) => !v) },
                      { label: 'Sans allergènes déclarés', active: noAllergens, toggle: () => setNoAllergens((v) => !v) },
                      { label: `Favoris (${favorites.length})`, active: onlyFavorites, toggle: () => setOnlyFavorites((v) => !v) },
                    ].map((f) => (
                      <button
                        key={f.label}
                        type="button"
                        onClick={f.toggle}
                        className={`rounded-full px-3.5 py-2 text-xs font-semibold transition-colors ${
                          f.active
                            ? 'bg-[#111111] text-white'
                            : 'bg-[#F5F5F5] text-[#52525B] hover:bg-[#EBEBEB]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                )}

                {/* Horizontal Category Selector Chips — Vivid Orange Active State */}
                <section aria-label="Catégories">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-base font-bold text-[#111111]">
                      Catégories
                    </h2>
                    {selectedCategoryId !== 'all' && (
                      <button
                        type="button"
                        onClick={() => setSelectedCategoryId('all')}
                        className="text-xs font-semibold text-[#F25F18] hover:underline"
                      >
                        Tout afficher
                      </button>
                    )}
                  </div>
                  <div className="no-scrollbar mt-3 flex gap-2.5 overflow-x-auto pb-1">
                    <button
                      type="button"
                      onClick={() => setSelectedCategoryId('all')}
                      className={`flex min-h-[46px] shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-all whitespace-nowrap ${
                        selectedCategoryId === 'all'
                          ? 'bg-[#F25F18] text-white shadow-md shadow-[#F25F18]/25'
                          : 'bg-white text-[#111111] shadow-[0_2px_8px_rgba(0,0,0,0.04)] hover:bg-[#FAFAFA]'
                      }`}
                    >
                      <UtensilsCrossed className="h-4 w-4" aria-hidden="true" />
                      <span>Tout</span>
                    </button>
                    {menu.categories.map((cat) => {
                      const active = selectedCategoryId === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setSelectedCategoryId(cat.id)}
                          className={`flex min-h-[46px] shrink-0 items-center gap-2 rounded-full pl-1.5 pr-4 text-sm font-semibold transition-all whitespace-nowrap ${
                            active
                              ? 'bg-[#F25F18] text-white shadow-md shadow-[#F25F18]/25'
                              : 'bg-white text-[#111111] shadow-[0_2px_8px_rgba(0,0,0,0.04)] hover:bg-[#FAFAFA]'
                          }`}
                        >
                          {cat.thumbnailUrl ? (
                            <DishImage
                              src={cat.thumbnailUrl}
                              alt=""
                              className="h-8 w-8 rounded-full object-cover"
                            />
                          ) : (
                            <span
                              className={`flex h-8 w-8 items-center justify-center rounded-full ${
                                active ? 'bg-white/20 text-white' : 'bg-[#F5F5F5] text-[#111111]'
                              }`}
                            >
                              <CategoryIcon iconKey={cat.iconKey} />
                            </span>
                          )}
                          <span>{cat.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Atmospheric Signature Banner — Screen 2 tribute adapted to QR Restaurant */}
                {heroDish && selectedCategoryId === 'all' && !searchQuery && (
                  <button
                    type="button"
                    onClick={() => setDetailItem(heroDish)}
                    className="group relative block h-48 w-full overflow-hidden rounded-[28px] bg-[#111111] text-left shadow-lg shadow-black/10 sm:h-56"
                  >
                    <DishImage
                      src={HERO_BANNER_IMG}
                      alt={heroDish.name}
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <div className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/70 to-black/20" />
                    <div className="absolute inset-0 flex flex-col justify-between p-5 sm:p-7">
                      <div>
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white backdrop-blur-sm">
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {heroDish.prepTimeMin}-{heroDish.prepTimeMax} min
                          </span>
                        </span>
                        <h2 className="mt-2.5 max-w-sm font-display text-2xl font-extrabold leading-tight text-white sm:text-3xl">
                          {heroDish.name}
                        </h2>
                        <p className="mt-1 max-w-md text-xs text-white/90 sm:text-sm line-clamp-2">
                          {heroDish.description}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono rounded-full bg-[#F25F18] px-4 py-1.5 text-sm font-bold tabular-nums text-white">
                          {formatXAF(heroDish.priceXaf)}
                        </span>
                        <span className="text-xs font-semibold text-white underline-offset-4 group-hover:underline">
                          Personnaliser &amp; commander
                        </span>
                      </div>
                    </div>
                  </button>
                )}

                {/* Featured & Full Menu Grid — Rounded white cards + top dark prep time chip + orange add button */}
                <section aria-label="Plats à la carte">
                  <div className="flex items-baseline justify-between">
                    <h2 className="font-display text-lg font-bold text-[#111111]">
                      {selectedCategoryId === 'all'
                        ? 'Sélection de la maison'
                        : menu.categories.find((c) => c.id === selectedCategoryId)?.name ?? 'Carte'}
                    </h2>
                    <span className="text-xs text-[#6B6B6B] tabular-nums">
                      {filteredItems.length} plat{filteredItems.length > 1 ? 's' : ''}
                    </span>
                  </div>

                  {filteredItems.length === 0 ? (
                    <div className="mt-4 rounded-[24px] bg-white p-10 text-center">
                      <p className="text-sm font-semibold text-[#111111]">
                        Aucun plat ne correspond à votre recherche.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setSelectedCategoryId('all');
                          setOnlyAvailable(false);
                          setOnlyFast(false);
                          setNoAllergens(false);
                          setOnlyFavorites(false);
                        }}
                        className="mt-4 rounded-full bg-[#111111] px-5 py-2.5 text-xs font-semibold text-white"
                      >
                        Réinitialiser les filtres
                      </button>
                    </div>
                  ) : (
                    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {filteredItems.map((item) => {
                        const soldOut = item.availability !== 'available';
                        return (
                          <article
                            key={item.id}
                            className={`group flex flex-col justify-between rounded-[26px] bg-white p-4 shadow-[0_6px_24px_rgba(0,0,0,0.04)] transition-transform duration-200 hover:-translate-y-0.5 ${
                              soldOut ? 'opacity-70' : ''
                            }`}
                          >
                            {/* Top Row: Prep time chip + stock note */}
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#111111] px-2.5 py-1 text-[11px] font-semibold text-white tabular-nums">
                                <Clock className="h-3 w-3" aria-hidden="true" />
                                <span>
                                  {item.prepTimeMin}-{item.prepTimeMax} min
                                </span>
                              </span>
                              {soldOut ? (
                                <span className="text-xs font-semibold text-[#B91C1C]">
                                  Épuisé
                                </span>
                              ) : item.availablePortions !== null && item.availablePortions <= 3 ? (
                                <span className="text-xs font-semibold text-[#B45309] tabular-nums">
                                  {item.availablePortions} restant{item.availablePortions > 1 ? 's' : ''}
                                </span>
                              ) : item.allergens.length > 0 ? (
                                <span className="truncate text-[11px] text-[#8E8E93]">
                                  {item.allergens.join(' · ')}
                                </span>
                              ) : null}
                            </div>

                            {/* Body: Title/Description Left, Rounded Culinary Photo Right (Screen 1 card DNA!) */}
                            <div className="mt-3 flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => setDetailItem(item)}
                                className="min-w-0 flex-1 text-left"
                              >
                                <h3 className="font-display text-base font-bold leading-snug text-[#111111] group-hover:text-[#F25F18] transition-colors">
                                  {item.name}
                                </h3>
                                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#6B6B6B]">
                                  {item.description}
                                </p>
                              </button>
                              <button
                                type="button"
                                onClick={() => setDetailItem(item)}
                                aria-label={`Voir ${item.name}`}
                                className="h-24 w-24 shrink-0 overflow-hidden rounded-2xl bg-[#F8F8F8]"
                              >
                                <DishImage
                                  src={item.imageUrl}
                                  alt={item.name}
                                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                                />
                              </button>
                            </div>

                            {/* Footer: Integer XAF Price + Vivid Orange Add Button */}
                            <div className="mt-4 flex items-center justify-between border-t border-[#F4F4F5] pt-3">
                              <div>
                                <p className="font-mono text-base font-extrabold tabular-nums text-[#111111]">
                                  {formatXAF(item.priceXaf)}
                                </p>
                                {item.optionGroups.some((g) => g.required) && (
                                  <p className="text-[11px] text-[#8E8E93]">
                                    Options au choix
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                disabled={soldOut}
                                onClick={() => handleQuickAdd(item)}
                                aria-label={`Ajouter ${item.name} au panier`}
                                className="flex h-11 w-11 items-center justify-center rounded-full bg-[#F25F18] text-white shadow-md shadow-[#F25F18]/25 transition-all hover:bg-[#DA500E] active:scale-95 disabled:cursor-not-allowed disabled:bg-[#E4E4E7] disabled:text-[#A1A1AA] disabled:shadow-none"
                              >
                                <Plus className="h-5 w-5" />
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                  <p className="mt-5 text-center text-[11px] text-[#8E8E93]">
                    Allergènes renseignés à titre indicatif ; absence de contamination croisée non garantie.
                  </p>
                </section>
              </div>
            )}

            {/* SHARED CART TAB — Table Connect (V2 §10-11) */}
            {activeTab === 'shared' && (
              <section className="space-y-5">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h1 className="font-display text-2xl font-extrabold text-[#111111]">
                      Table Connect · Panier partagé
                    </h1>
                    <p className="mt-1 text-sm text-[#6B6B6B]">
                      Plusieurs convives à la table {menu.table.label} contribuent ensemble sans compte obligatoire. Chaque ligne conserve son auteur.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 rounded-2xl bg-white px-3 py-2 shadow-sm">
                    <label htmlFor="guest-pseudo" className="text-[11px] font-semibold text-[#6B6B6B] whitespace-nowrap">
                      Votre pseudo
                    </label>
                    <input
                      id="guest-pseudo"
                      type="text"
                      value={joinNameInput}
                      onChange={(e) => setJoinNameInput(e.target.value)}
                      maxLength={32}
                      placeholder="Prénom"
                      className="w-28 bg-transparent text-xs font-semibold text-[#111111] focus:outline-none"
                    />
                  </div>
                </div>

                {!menu.restaurant.allowSharedCart ? (
                  <div className="rounded-[24px] bg-white p-8 text-center shadow-sm">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F4F4F5] text-[#6B6B6B]">
                      <Users className="h-6 w-6" aria-hidden="true" />
                    </div>
                    <h2 className="mt-4 font-display text-lg font-bold text-[#111111]">
                      Panier partagé désactivé
                    </h2>
                    <p className="mx-auto mt-1.5 max-w-md text-sm text-[#6B6B6B]">
                      Cet établissement utilise uniquement la commande individuelle. Toutes les commandes validées de votre table rejoignent tout de même la même addition centrale.
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('menu')}
                      className="mt-5 rounded-full bg-[#111111] px-6 py-2.5 text-xs font-semibold text-white"
                    >
                      Retour à la carte
                    </button>
                  </div>
                ) : !state.sharedCart ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="rounded-[24px] bg-white p-6 shadow-sm">
                      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF1EB] text-[#F25F18]">
                        <Users className="h-6 w-6" aria-hidden="true" />
                      </div>
                      <h2 className="mt-4 font-display text-lg font-bold text-[#111111]">
                        Ouvrir un panier commun
                      </h2>
                      <p className="mt-1.5 text-sm text-[#6B6B6B]">
                        Générez un code temporaire limité à cette session de table et partagez-le avec vos proches.
                      </p>
                      <button
                        type="button"
                        onClick={onEnsureSharedCart}
                        className="mt-5 w-full rounded-full bg-[#111111] py-3 text-sm font-semibold text-white hover:bg-[#27272A]"
                      >
                        Créer le panier partagé
                      </button>
                    </div>

                    <div className="rounded-[24px] bg-white p-6 shadow-sm">
                      <h2 className="font-display text-lg font-bold text-[#111111]">
                        Rejoindre avec un code
                      </h2>
                      <p className="mt-1.5 text-sm text-[#6B6B6B]">
                        Saisissez le code affiché sur le téléphone d’un autre convive de votre table.
                      </p>
                      <div className="mt-4 space-y-2.5">
                        <input
                          type="text"
                          value={joinNameInput}
                          onChange={(e) => setJoinNameInput(e.target.value)}
                          placeholder="Votre prénom"
                          className="w-full rounded-2xl border border-[#EBEBEB] bg-[#FAFAFA] px-4 py-2.5 text-sm focus:border-[#111111] focus:outline-none"
                        />
                        <input
                          type="text"
                          value={joinCodeInput}
                          onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                          placeholder="CODE (6 caractères)"
                          maxLength={6}
                          className="font-mono w-full rounded-2xl border border-[#EBEBEB] bg-[#FAFAFA] px-4 py-2.5 text-sm uppercase tracking-widest focus:border-[#111111] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => onJoinSharedCart(joinCodeInput, joinNameInput)}
                          disabled={joinCodeInput.trim().length < 4}
                          className="w-full rounded-full bg-[#F25F18] py-3 text-sm font-semibold text-white disabled:opacity-45"
                        >
                          Rejoindre la table
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-[26px] bg-white p-5 shadow-sm sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#F0F0F0] pb-4">
                      <div>
                        <p className="text-xs font-medium text-[#6B6B6B]">
                          Code à partager à la table {menu.table.label}
                        </p>
                        <div className="mt-1 flex items-center gap-2">
                          <span className="font-mono text-2xl font-bold tracking-widest text-[#111111]">
                            {state.sharedCart.joinCode}
                          </span>
                          <button
                            type="button"
                            onClick={copyJoinCode}
                            aria-label="Copier le code du panier partagé"
                            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F5F5F5] text-[#111111] hover:bg-[#EBEBEB]"
                          >
                            <Copy className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                      <div className="text-right text-xs text-[#6B6B6B]">
                        <p className="font-semibold text-[#111111]">
                          {state.sharedCart.participants.map((p) => p.name).join(', ')}
                        </p>
                        <p className="tabular-nums">
                          Version {state.sharedCart.version} · Synchronisé
                        </p>
                      </div>
                    </div>

                    {state.sharedCart.items.length === 0 ? (
                      <div className="py-10 text-center">
                        <p className="text-sm font-semibold text-[#111111]">
                          Le panier commun est vide.
                        </p>
                        <p className="mt-1 text-xs text-[#6B6B6B]">
                          Ouvrez un plat dans la carte et choisissez l’option « Partagé ».
                        </p>
                        <button
                          type="button"
                          onClick={() => setActiveTab('menu')}
                          className="mt-4 rounded-full bg-[#111111] px-5 py-2.5 text-xs font-semibold text-white"
                        >
                          Retour à la carte
                        </button>
                      </div>
                    ) : (
                      <div className="mt-4 space-y-3">
                        {state.sharedCart.items.map((line) => {
                          const item = menu.items.find((m) => m.id === line.itemId);
                          return (
                            <div
                              key={line.lineId}
                              className="flex items-center justify-between gap-3 rounded-2xl bg-[#FAFAFA] p-3"
                            >
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-[#111111]">
                                  {line.quantity}× {item?.name ?? 'Article'}
                                </p>
                                <p className="text-xs text-[#6B6B6B]">
                                  Auteur : <span className="font-semibold text-[#111111]">{line.participantName}</span>
                                  {line.note ? ` · ${line.note}` : ''}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => onRemoveSharedItem(line.lineId)}
                                aria-label="Retirer du panier partagé"
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#6B6B6B] hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          );
                        })}

                        <p className="pt-2 text-xs text-[#6B6B6B]">
                          L’envoi fige ces articles et les ajoute à l’addition centrale de la table. Le serveur recalcule le montant exact.
                        </p>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={onSubmitSharedCart}
                          className="mt-2 w-full rounded-full bg-[#111111] py-3.5 text-sm font-semibold text-white shadow-lg shadow-black/10 disabled:opacity-50"
                        >
                          {submitting ? 'Envoi en cours…' : 'Envoyer le panier partagé'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* ORDER TRACKING & WAITER REQUESTS TAB (§15, §19, §21) */}
            {activeTab === 'tracking' && (
              <section className="space-y-6">
                <div>
                  <h1 className="font-display text-2xl font-extrabold text-[#111111]">
                    Suivi de vos commandes
                  </h1>
                  <p className="mt-1 text-sm text-[#6B6B6B]">
                    Statuts en direct pour la table {menu.table.label} uniquement.
                  </p>
                </div>

                {state.orders.length === 0 ? (
                  <div className="rounded-[24px] bg-white p-10 text-center">
                    <p className="text-sm font-semibold text-[#111111]">
                      Aucune commande envoyée pour cette session.
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('menu')}
                      className="mt-4 rounded-full bg-[#F25F18] px-5 py-2.5 text-xs font-semibold text-white"
                    >
                      Découvrir la carte
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {state.orders.map((order) => (
                      <article
                        key={order.id}
                        className="rounded-[24px] bg-white p-5 shadow-sm"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F2F2F2] pb-3">
                          <div>
                            <p className="font-mono text-sm font-bold text-[#111111]">
                              {order.orderNumber}
                            </p>
                            <p className="text-xs text-[#6B6B6B]">
                              {order.source === 'staff'
                                ? order.createdByStaffName
                                  ? `Saisie serveur · ${order.createdByStaffName}`
                                  : 'Saisie serveur'
                                : order.source === 'shared'
                                ? 'Table Connect (partagé)'
                                : 'Commande individuelle'}{' '}
                              ·{' '}
                              {new Date(order.createdAt).toLocaleTimeString('fr-FR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </p>
                          </div>
                          <OrderStatusLabel status={order.status} />
                        </div>

                        <ul className="mt-3 space-y-2 text-sm">
                          {order.items.map((line) => (
                            <li
                              key={line.id}
                              className="flex items-start justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-[#111111]">
                                  {line.quantity}× {line.name}
                                </p>
                                {line.selectedOptions.length > 0 && (
                                  <p className="text-xs text-[#6B6B6B]">
                                    {line.selectedOptions.map((o) => o.optionLabel).join(' · ')}
                                  </p>
                                )}
                                {line.note && (
                                  <p className="text-xs italic text-[#6B6B6B]">« {line.note} »</p>
                                )}
                                {line.allergens && line.allergens.length > 0 && (
                                  <p className="mt-1 inline-flex items-center gap-1 rounded-md bg-[#FEF2F2] px-1.5 py-0.5 text-[10px] font-semibold text-[#B91C1C]">
                                    <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                                    <span>Allergènes : {line.allergens.join(', ')}</span>
                                  </p>
                                )}
                              </div>
                              <span className="font-mono shrink-0 text-xs font-semibold tabular-nums text-[#111111]">
                                {formatXAF(line.lineTotalXaf)}
                              </span>
                            </li>
                          ))}
                        </ul>

                        {order.refusalReason && (
                          <div className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">
                            Motif : {order.refusalReason}
                          </div>
                        )}

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F2F2] pt-3">
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-[#6B6B6B]">Total confirmé serveur</span>
                            <span className="font-mono text-sm font-bold tabular-nums text-[#111111]">
                              {formatXAF(order.totalXaf)}
                            </span>
                          </div>
                          {order.status !== 'refused' && order.status !== 'cancelled' && state.sessionStatus === 'open' && (
                            <button
                              type="button"
                              onClick={() => handleReorder(order)}
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full bg-[#FFF1EB] px-3 text-xs font-semibold text-[#C2410C] transition-colors hover:bg-[#F25F18] hover:text-white whitespace-nowrap"
                            >
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>+1 tournée</span>
                            </button>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}

                {/* Active Waiter Requests */}
                <div className="rounded-[24px] bg-white p-5 shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-base font-bold text-[#111111]">
                      Demandes au service
                    </h2>
                    <button
                      type="button"
                      onClick={() => setCallDrawerOpen(true)}
                      className="text-xs font-semibold text-[#F25F18] hover:underline"
                    >
                      Nouvelle demande
                    </button>
                  </div>
                  {state.requests.length === 0 ? (
                    <p className="mt-2 text-xs text-[#6B6B6B]">
                      Besoin d’eau, de couverts ou d’un serveur ? Touchez la cloche en haut.
                    </p>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {state.requests.map((r) => (
                        <div
                          key={r.id}
                          className="flex items-center justify-between gap-3 rounded-xl bg-[#FAFAFA] px-3 py-2.5 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-[#111111]">
                              {REQUEST_OPTIONS.find((o) => o.type === r.type)?.label ?? r.type}
                            </p>
                            {r.note && <p className="text-[#6B6B6B]">{r.note}</p>}
                          </div>
                          <RequestStatusLabel status={r.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* CENTRAL TABLE BILL TAB (§22) */}
            {activeTab === 'bill' && (
              <section className="space-y-5">
                <div>
                  <h1 className="font-display text-2xl font-extrabold text-[#111111]">
                    Addition centrale · Table {menu.table.label}
                  </h1>
                  <p className="mt-1 text-sm text-[#6B6B6B]">
                    Regroupe l’ensemble des commandes validées de votre session (individuelles et partagées).
                  </p>
                </div>

                <div className="rounded-[26px] bg-white p-6 shadow-sm">
                  <div className="grid grid-cols-3 gap-4 border-b border-[#F0F0F0] pb-5">
                    <div>
                      <p className="text-xs text-[#6B6B6B]">Total validé</p>
                      <p className="font-mono mt-1 text-lg font-extrabold tabular-nums text-[#111111]">
                        {formatXAF(state.bill.totalXaf)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-[#6B6B6B]">Déjà réglé</p>
                      <p className="font-mono mt-1 text-lg font-extrabold tabular-nums text-[#15803D]">
                        {formatXAF(state.bill.netPaidXaf)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-[#6B6B6B]">Reste à payer</p>
                      <p className="font-mono mt-1 text-lg font-extrabold tabular-nums text-[#F25F18]">
                        {formatXAF(state.bill.balanceXaf)}
                      </p>
                    </div>
                  </div>

                  {state.bill.taxXaf > 0 && (
                    <div className="mt-4 space-y-1.5 border-b border-[#F0F0F0] pb-4 text-xs">
                      <div className="flex items-center justify-between text-[#6B6B6B]">
                        <span>Sous-total HT</span>
                        <span className="font-mono font-semibold tabular-nums text-[#111111]">
                          {formatXAF(state.bill.subtotalXaf)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[#6B6B6B]">
                        <span>Taxes ({(menu.restaurant.taxRateBps / 100).toFixed(2)}%)</span>
                        <span className="font-mono font-semibold tabular-nums text-[#111111]">
                          {formatXAF(state.bill.taxXaf)}
                        </span>
                      </div>
                    </div>
                  )}

                  {state.bill.payments.length > 0 && (
                    <div className="mt-4">
                      <h2 className="text-xs font-semibold text-[#6B6B6B]">
                        Paiements enregistrés
                      </h2>
                      <div className="mt-2 space-y-2">
                        {state.bill.payments.map((p) => (
                          <div
                            key={p.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FAFAFA] px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <span className="font-medium text-[#111111]">
                                {p.method === 'cash' ? 'Espèces' : `${p.operator} · ${p.reference}`}
                              </span>
                              {p.method === 'mobile_money' && (
                                <span
                                  className={`ml-2 text-[11px] font-semibold ${
                                    p.verificationStatus === 'verified'
                                      ? 'text-[#15803D]'
                                      : p.verificationStatus === 'rejected'
                                      ? 'text-[#B91C1C]'
                                      : 'text-[#B45309]'
                                  }`}
                                >
                                  {getMobileMoneyStatusLabel(p.verificationStatus)}
                                </span>
                              )}
                            </div>
                            <span className="font-mono font-bold tabular-nums">
                              {formatXAF(p.amountXaf)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {state.bill.invoice && (
                    <div className="mt-4 flex items-center gap-2 rounded-xl bg-[#ECFDF5] px-3 py-2.5 text-xs font-semibold text-[#15803D]">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>Facture émise : {state.bill.invoice.invoiceNumber}</span>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={state.bill.balanceXaf <= 0 && state.bill.totalXaf === 0}
                    onClick={() => onCreateRequest('bill', 'Prêt à régler l’addition')}
                    className="mt-6 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full bg-[#111111] px-5 text-sm font-semibold text-white shadow-lg shadow-black/10 hover:bg-[#27272A] disabled:opacity-45"
                  >
                    <ReceiptText className="h-4 w-4" aria-hidden="true" />
                    <span>Demander l’addition au serveur</span>
                  </button>
                  <p className="mt-2 text-center text-[11px] text-[#8E8E93]">
                    Paiements acceptés en caisse : Espèces, MTN MoMo et Airtel Money.
                  </p>
                </div>
              </section>
            )}
          </div>

          {/* RIGHT STICKY CART SUMMARY PANEL ON DESKTOP (>=1024px) */}
          <aside className="hidden lg:block">
            <div className="sticky top-24 rounded-[28px] bg-white p-5 shadow-[0_8px_30px_rgba(0,0,0,0.04)]">
              <div className="flex items-center justify-between border-b border-[#F0F0F0] pb-3.5">
                <h2 className="font-display text-base font-bold text-[#111111]">
                  Mon panier
                </h2>
                <span className="font-mono text-xs font-semibold text-[#6B6B6B] tabular-nums">
                  Table {menu.table.label}
                </span>
              </div>

              {localCart.length === 0 ? (
                <div className="py-10 text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#F5F5F5] text-[#9A9A9A]">
                    <ShoppingBag className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-[#111111]">
                    Votre panier est vide
                  </p>
                  <p className="mt-1 text-xs text-[#6B6B6B]">
                    Ajoutez vos plats préférés pour envoyer votre commande en un clic.
                  </p>
                </div>
              ) : (
                <>
                  <div className="mt-3 max-h-80 space-y-3 overflow-y-auto pr-1">
                    {localCart.map((line) => (
                      <div key={line.uid} className="flex items-start gap-3">
                        <DishImage
                          src={line.imageUrl}
                          alt={line.itemName}
                          className="h-14 w-14 shrink-0 rounded-xl object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-[#111111]">
                            {line.itemName}
                          </p>
                          {line.optionLabels.length > 0 && (
                            <p className="truncate text-[11px] text-[#6B6B6B]">
                              {line.optionLabels.join(' · ')}
                            </p>
                          )}
                          <div className="mt-1.5 flex items-center justify-between">
                            <span className="font-mono text-xs font-bold tabular-nums text-[#F25F18]">
                              {formatXAF((line.unitPriceXaf + line.optionsTotalXaf) * line.input.quantity)}
                            </span>
                            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#F5F5F5] p-0.5">
                              <button
                                type="button"
                                aria-label={`Retirer 1 ${line.itemName}`}
                                onClick={() => onUpdateLocalQty(line.uid, -1)}
                                className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-[#111111]"
                              >
                                <Minus className="h-3 w-3" />
                              </button>
                              <span className="font-mono w-5 text-center text-xs font-bold tabular-nums">
                                {line.input.quantity}
                              </span>
                              <button
                                type="button"
                                aria-label={`Ajouter 1 ${line.itemName}`}
                                onClick={() => onUpdateLocalQty(line.uid, 1)}
                                className="flex h-6 w-6 items-center justify-center rounded-full bg-[#111111] text-white"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {upsellSuggestions.length > 0 && (
                    <div className="mt-4 rounded-2xl bg-[#FAFAFA] p-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B6B6B]">
                        Compléter avec (facultatif)
                      </p>
                      <div className="mt-2 space-y-2">
                        {upsellSuggestions.map((s) => (
                          <div key={s.id} className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <DishImage
                                src={s.imageUrl}
                                alt={s.name}
                                className="h-9 w-9 shrink-0 rounded-lg object-cover"
                              />
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold text-[#111111]">
                                  {s.name}
                                </p>
                                <p className="font-mono text-[11px] font-bold tabular-nums text-[#F25F18]">
                                  {formatXAF(s.priceXaf)}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              aria-label={`Ajouter ${s.name} au panier`}
                              onClick={() => handleQuickAdd(s)}
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#111111] text-white hover:bg-[#F25F18]"
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-4 border-t border-[#F0F0F0] pt-4">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-[#6B6B6B]">Total estimé</span>
                      <span className="font-mono text-base font-extrabold tabular-nums text-[#111111]">
                        {formatXAF(localTotalEstimate)}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-[#8E8E93]">
                      Le montant final est recalculé côté serveur à la validation.
                    </p>
                    <button
                      type="button"
                      disabled={submitting || state.sessionStatus !== 'open'}
                      onClick={onSubmitIndividualOrder}
                      className="mt-4 flex min-h-[48px] w-full items-center justify-center rounded-full bg-[#111111] px-4 text-sm font-semibold text-white shadow-lg shadow-black/15 hover:bg-[#27272A] disabled:opacity-45"
                    >
                      {submitting ? 'Transmission…' : 'Envoyer la commande'}
                    </button>
                  </div>
                </>
              )}

              {/* Compact Bill Snapshot below cart */}
              {state.bill.totalXaf > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('bill')}
                  className="mt-5 flex w-full items-center justify-between rounded-2xl bg-[#FAFAFA] px-4 py-3 text-left text-xs transition-colors hover:bg-[#F2F2F2]"
                >
                  <div>
                    <p className="font-semibold text-[#111111]">Addition ouverte</p>
                    <p className="text-[#6B6B6B]">Reste à régler</p>
                  </div>
                  <span className="font-mono text-sm font-bold tabular-nums text-[#F25F18]">
                    {formatXAF(state.bill.balanceXaf)}
                  </span>
                </button>
              )}
            </div>
          </aside>
        </div>
      </main>

      {/* Iconic Mobile Connected Matte-Black Dock */}
      <ConnectedBottomDock
        activeTab={activeTab}
        onSelect={setActiveTab}
        sharedCount={sharedQtyCount}
        trackingCount={activeOrdersCount}
      />

      {/* Dish Detail Sheet (Screen 3 tribute) */}
      {detailItem && (
        <DishDetailSheet
          item={detailItem}
          stations={menu.stations}
          pairedItems={pairedForDetail}
          hasSharedCart={Boolean(state.sharedCart) && menu.restaurant.allowSharedCart}
          isFavorite={favorites.includes(detailItem.id)}
          onToggleFavorite={toggleFavorite}
          onClose={() => setDetailItem(null)}
          onSelectPaired={(next) => setDetailItem(next)}
          onAddToCart={(input, mode) => {
            if (mode === 'shared') {
              onAddSharedItem(input);
            } else {
              onAddLocalCart(input, detailItem);
            }
          }}
          onQuickOrder={(input) => onQuickOrder(input)}
        />
      )}

      {/* Mobile Cart Drawer */}
      {cartOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 md:items-center md:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Panier individuel"
          onClick={() => setCartOpen(false)}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-md flex-col rounded-t-[30px] bg-white p-5 shadow-2xl md:rounded-[30px]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#F0F0F0] pb-3">
              <h2 className="font-display text-lg font-bold text-[#111111]">
                Mon panier · Table {menu.table.label}
              </h2>
              <button
                type="button"
                aria-label="Fermer le panier"
                onClick={() => setCartOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F5F5F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto py-4">
              {localCart.length === 0 ? (
                <p className="py-8 text-center text-sm text-[#6B6B6B]">
                  Votre panier est vide.
                </p>
              ) : (
                localCart.map((line) => (
                  <div
                    key={line.uid}
                    className="flex items-center justify-between gap-3 rounded-2xl bg-[#FAFAFA] p-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#111111]">
                        {line.itemName}
                      </p>
                      {line.optionLabels.length > 0 && (
                        <p className="truncate text-xs text-[#6B6B6B]">
                          {line.optionLabels.join(' · ')}
                        </p>
                      )}
                      <p className="font-mono mt-0.5 text-xs font-bold tabular-nums text-[#F25F18]">
                        {formatXAF((line.unitPriceXaf + line.optionsTotalXaf) * line.input.quantity)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onUpdateLocalQty(line.uid, -1)}
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-white shadow-sm"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="font-mono w-5 text-center text-xs font-bold">
                        {line.input.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => onUpdateLocalQty(line.uid, 1)}
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-[#111111] text-white"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Supprimer ${line.itemName}`}
                        onClick={() => onRemoveLocalLine(line.uid)}
                        className="ml-1 text-[#8E8E93] hover:text-[#B91C1C]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
              {upsellSuggestions.length > 0 && (
                <div className="rounded-2xl bg-[#FAFAFA] p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B6B6B]">
                    Compléter avec (facultatif)
                  </p>
                  <div className="mt-2 space-y-2">
                    {upsellSuggestions.map((s) => (
                      <div key={s.id} className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <DishImage
                            src={s.imageUrl}
                            alt={s.name}
                            className="h-9 w-9 shrink-0 rounded-lg object-cover"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-[#111111]">
                              {s.name}
                            </p>
                            <p className="font-mono text-[11px] font-bold tabular-nums text-[#F25F18]">
                              {formatXAF(s.priceXaf)}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`Ajouter ${s.name} au panier`}
                          onClick={() => handleQuickAdd(s)}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#111111] text-white hover:bg-[#F25F18]"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            {localCart.length > 0 && (
              <div className="border-t border-[#F0F0F0] pt-4">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-[#6B6B6B]">Total estimé</span>
                  <span className="font-mono text-base font-extrabold tabular-nums">
                    {formatXAF(localTotalEstimate)}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-[#8E8E93]">
                  Recalculé côté serveur lors de la confirmation.
                </p>
                <button
                  type="button"
                  disabled={submitting || state.sessionStatus !== 'open'}
                  onClick={async () => {
                    await onSubmitIndividualOrder();
                    setCartOpen(false);
                    setActiveTab('tracking');
                  }}
                  className="mt-3 w-full rounded-full bg-[#111111] py-3.5 text-sm font-semibold text-white"
                >
                  {submitting ? 'Envoi…' : 'Confirmer & envoyer'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Call Waiter / Client Requests Drawer (§21) */}
      {callDrawerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 md:items-center md:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Demandes au serveur"
          onClick={() => setCallDrawerOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-t-[30px] bg-white p-5 shadow-2xl md:rounded-[30px]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#F0F0F0] pb-3">
              <h2 className="font-display text-lg font-bold text-[#111111]">
                Besoin d’assistance ? · Table {menu.table.label}
              </h2>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setCallDrawerOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F5F5F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-2">
              <input
                type="text"
                value={requestNote}
                onChange={(e) => setRequestNote(e.target.value)}
                placeholder="Précision facultative (ex. eau gazeuse, 2 verres)…"
                maxLength={180}
                className="w-full rounded-2xl border border-[#EBEBEB] bg-[#FAFAFA] px-4 py-2.5 text-sm focus:border-[#111111] focus:outline-none"
              />
              {REQUEST_OPTIONS.map(({ type, label, Icon }) => (
                <button
                  key={type}
                  type="button"
                  onClick={async () => {
                    await onCreateRequest(type, requestNote.trim() || undefined);
                    setRequestNote('');
                    setCallDrawerOpen(false);
                  }}
                  className="flex min-h-[50px] w-full items-center gap-3 rounded-2xl bg-[#FAFAFA] px-4 text-left text-sm font-semibold text-[#111111] transition-colors hover:bg-[#FFF1EB] hover:text-[#F25F18]"
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
