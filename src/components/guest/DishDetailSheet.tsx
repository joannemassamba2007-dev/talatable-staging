import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ChefHat,
  Clock,
  Flame,
  Heart,
  Minus,
  Plus,
  ShoppingBag,
} from 'lucide-react';
import { formatXAF, validateAndResolveOptions } from '../../shared/domain';
import type { CartItemInput, KitchenStation, MenuItem } from '../../shared/types';
import { DishImage } from '../ui/Primitives';

interface DishDetailSheetProps {
  item: MenuItem & { availablePortions: number | null };
  stations: KitchenStation[];
  pairedItems: (MenuItem & { availablePortions: number | null })[];
  onClose: () => void;
  onSelectPaired: (item: MenuItem & { availablePortions: number | null }) => void;
  onAddToCart: (input: CartItemInput, mode: 'individual' | 'shared') => void;
  onQuickOrder: (input: CartItemInput) => void;
  hasSharedCart: boolean;
  isFavorite: boolean;
  onToggleFavorite: (id: string) => void;
}

export function DishDetailSheet({
  item,
  stations,
  pairedItems,
  onClose,
  onSelectPaired,
  onAddToCart,
  onQuickOrder,
  hasSharedCart,
  isFavorite,
  onToggleFavorite,
}: DishDetailSheetProps) {
  // Pre-select first available option for single-choice required groups for effortless ordering
  const [selected, setSelected] = useState<{ groupId: string; optionId: string }[]>(() => {
    const initial: { groupId: string; optionId: string }[] = [];
    for (const g of item.optionGroups) {
      if (g.required && g.maxSelect === 1) {
        const first = g.options.find((o) => o.available);
        if (first) initial.push({ groupId: g.id, optionId: first.id });
      }
    }
    return initial;
  });
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [targetCart, setTargetCart] = useState<'individual' | 'shared'>('individual');

  const stationName = useMemo(
    () => stations.find((s) => s.id === item.stationId)?.name ?? 'Cuisine',
    [stations, item.stationId]
  );

  const toggleOption = (groupId: string, optionId: string, maxSelect: number) => {
    setErrorMsg(null);
    setSelected((prev) => {
      const exists = prev.some((s) => s.groupId === groupId && s.optionId === optionId);
      if (exists) {
        return prev.filter((s) => !(s.groupId === groupId && s.optionId === optionId));
      }
      if (maxSelect === 1) {
        return [...prev.filter((s) => s.groupId !== groupId), { groupId, optionId }];
      }
      const inGroup = prev.filter((s) => s.groupId === groupId);
      if (maxSelect > 0 && inGroup.length >= maxSelect) {
        return prev;
      }
      return [...prev, { groupId, optionId }];
    });
  };

  const pricing = useMemo(() => {
    try {
      const res = validateAndResolveOptions(item, selected);
      return {
        valid: true,
        optionsTotal: res.optionsTotalXaf,
        unitTotal: item.priceXaf + res.optionsTotalXaf,
        total: (item.priceXaf + res.optionsTotalXaf) * quantity,
      };
    } catch {
      const extra = selected.reduce((sum, s) => {
        const grp = item.optionGroups.find((g) => g.id === s.groupId);
        const opt = grp?.options.find((o) => o.id === s.optionId);
        return sum + (opt?.priceDeltaXaf ?? 0);
      }, 0);
      return {
        valid: false,
        optionsTotal: extra,
        unitTotal: item.priceXaf + extra,
        total: (item.priceXaf + extra) * quantity,
      };
    }
  }, [item, selected, quantity]);

  const buildInput = (): CartItemInput | null => {
    if (item.availability !== 'available') {
      setErrorMsg('Cet article est actuellement épuisé.');
      return null;
    }
    try {
      validateAndResolveOptions(item, selected);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Vérifiez vos choix d’options.');
      return null;
    }
    return {
      itemId: item.id,
      quantity,
      selectedOptionIds: selected,
      note: note.trim(),
    };
  };

  const handleAdd = () => {
    const input = buildInput();
    if (!input) return;
    onAddToCart(input, targetCart);
    onClose();
  };

  const handleOrderNow = () => {
    const input = buildInput();
    if (!input) return;
    onQuickOrder(input);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px] md:items-center md:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Détail du plat ${item.name}`}
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[94vh] w-full max-w-xl flex-col overflow-hidden rounded-t-[32px] bg-white shadow-2xl md:rounded-[32px]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Luminous Dish Image Header — direct tribute to Screen 3 */}
        <div className="relative h-64 shrink-0 bg-[#F8F8F8] sm:h-72">
          <DishImage
            src={item.imageUrl}
            alt={item.name}
            className="h-full w-full object-cover"
          />
          <div className="pointer-events-none absolute inset-x-0 top-0 flex h-24 bg-gradient-to-b from-black/25 to-transparent" />
          <div className="absolute inset-x-4 top-4 flex items-center justify-between">
            <button
              type="button"
              onClick={onClose}
              aria-label="Retour à la carte"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#111111] shadow-md transition-transform hover:scale-105 active:scale-95"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => onToggleFavorite(item.id)}
              aria-label={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#111111] shadow-md transition-transform hover:scale-105 active:scale-95"
            >
              <Heart
                className={`h-5 w-5 ${isFavorite ? 'fill-[#F25F18] text-[#F25F18]' : ''}`}
              />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 pb-32 pt-5 sm:px-6">
          {/* Title & Vivid Orange Price */}
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 className="font-display text-2xl font-bold tracking-tight text-[#111111]">
                {item.name}
              </h2>
              {item.availability !== 'available' ? (
                <p className="mt-1 text-xs font-semibold text-[#B91C1C]">
                  Actuellement épuisé
                </p>
              ) : item.availablePortions !== null && item.availablePortions <= 3 ? (
                <p className="mt-1 text-xs font-semibold text-[#B45309]">
                  Plus que {item.availablePortions} portion{item.availablePortions > 1 ? 's' : ''} disponible{item.availablePortions > 1 ? 's' : ''}
                </p>
              ) : null}
            </div>
            <p className="font-mono shrink-0 text-xl font-bold tabular-nums text-[#F25F18]">
              {formatXAF(item.priceXaf)}
            </p>
          </div>

          {/* 3-Column Info Strip matching Screen 3 */}
          <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-y border-[#F0F0F0] py-3 text-xs font-medium text-[#52525B]">
            <span className="inline-flex items-center gap-1.5">
              <ChefHat className="h-4 w-4 text-[#111111]" aria-hidden="true" />
              <span>{stationName}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-4 w-4 text-[#111111]" aria-hidden="true" />
              <span className="tabular-nums">
                {item.prepTimeMin}-{item.prepTimeMax} min
              </span>
            </span>
            {item.calories ? (
              <span className="inline-flex items-center gap-1.5">
                <Flame className="h-4 w-4 text-[#111111]" aria-hidden="true" />
                <span className="tabular-nums">{item.calories} kcal</span>
              </span>
            ) : null}
          </div>

          {/* Description */}
          <div className="mt-4">
            <h3 className="text-sm font-bold text-[#111111]">Description</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[#6B6B6B]">
              {item.description}
            </p>
            {item.allergens.length > 0 && (
              <p className="mt-2.5 flex items-center gap-1.5 text-xs font-medium text-[#B45309]">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Allergènes déclarés : {item.allergens.join(', ')} (traces possibles)
                </span>
              </p>
            )}
          </div>

          {/* Option Groups — Matte Black Active Chip selector from Screen 3 */}
          {item.optionGroups.length > 0 && (
            <div className="mt-6 space-y-5">
              {item.optionGroups.map((group) => {
                const chosenInGroup = selected.filter((s) => s.groupId === group.id);
                return (
                  <div key={group.id}>
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-sm font-bold text-[#111111]">
                        {group.name}
                      </h3>
                      <span className="text-xs text-[#6B6B6B]">
                        {group.required ? 'Obligatoire' : 'Optionnel'}
                        {group.maxSelect > 1 ? ` · max ${group.maxSelect}` : ''}
                      </span>
                    </div>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {group.options.map((opt) => {
                        const active = chosenInGroup.some((c) => c.optionId === opt.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={!opt.available}
                            onClick={() => toggleOption(group.id, opt.id, group.maxSelect)}
                            className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-all whitespace-nowrap ${
                              !opt.available
                                ? 'cursor-not-allowed bg-[#F4F4F5] text-[#A1A1AA] line-through'
                                : active
                                ? 'bg-[#111111] text-white shadow-sm'
                                : 'bg-[#F5F5F5] text-[#27272A] hover:bg-[#EBEBEB]'
                            }`}
                          >
                            <span>{opt.label}</span>
                            {opt.priceDeltaXaf > 0 && (
                              <span
                                className={`font-mono tabular-nums ${
                                  active ? 'text-[#FDBA8C]' : 'text-[#6B6B6B]'
                                }`}
                              >
                                +{formatXAF(opt.priceDeltaXaf)}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Special Kitchen Instruction (§14) */}
          <div className="mt-6">
            <label
              htmlFor="dish-note"
              className="block text-sm font-bold text-[#111111]"
            >
              Instructions particulières
            </label>
            <input
              id="dish-note"
              type="text"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ex. sauce à part, sans oignon…"
              className="mt-2 w-full rounded-2xl border border-[#EBEBEB] bg-[#FAFAFA] px-4 py-3 text-sm text-[#111111] placeholder:text-[#9A9A9A] focus:border-[#111111] focus:bg-white focus:outline-none"
            />
            <p className="mt-1.5 text-[11px] text-[#8E8E93]">
              Les demandes spéciales dépendent de la capacité de la cuisine ({note.length}/200).
            </p>
          </div>

          {/* Quantity & Target Cart */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
            <div className="inline-flex items-center gap-3 rounded-full bg-[#F5F5F5] p-1">
              <button
                type="button"
                aria-label="Diminuer la quantité"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#111111] shadow-sm active:scale-95"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="font-mono w-7 text-center text-sm font-bold tabular-nums">
                {quantity}
              </span>
              <button
                type="button"
                aria-label="Augmenter la quantité"
                onClick={() => setQuantity((q) => Math.min(20, q + 1))}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[#111111] text-white shadow-sm active:scale-95"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>

            {hasSharedCart && (
              <div className="inline-flex rounded-full bg-[#F5F5F5] p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setTargetCart('individual')}
                  className={`rounded-full px-3.5 py-2 transition-colors ${
                    targetCart === 'individual'
                      ? 'bg-[#111111] text-white'
                      : 'text-[#52525B]'
                  }`}
                >
                  Mon panier
                </button>
                <button
                  type="button"
                  onClick={() => setTargetCart('shared')}
                  className={`rounded-full px-3.5 py-2 transition-colors ${
                    targetCart === 'shared'
                      ? 'bg-[#F25F18] text-white'
                      : 'text-[#52525B]'
                  }`}
                >
                  Partagé
                </button>
              </div>
            )}
          </div>

          {/* "Often order with" carousel matching Screen 3 */}
          {pairedItems.length > 0 && (
            <div className="mt-7">
              <h3 className="text-sm font-bold text-[#111111]">
                Souvent commandé avec
              </h3>
              <div className="no-scrollbar mt-3 flex gap-3 overflow-x-auto pb-1">
                {pairedItems.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelectPaired(p)}
                    className="w-28 shrink-0 rounded-2xl bg-[#FAFAFA] p-2 text-left transition-transform hover:scale-[1.02] active:scale-[0.98]"
                  >
                    <DishImage
                      src={p.imageUrl}
                      alt={p.name}
                      className="h-20 w-full rounded-xl object-cover"
                    />
                    <p className="mt-2 truncate text-xs font-semibold text-[#111111]">
                      {p.name}
                    </p>
                    <p className="font-mono text-[11px] font-semibold tabular-nums text-[#F25F18]">
                      {formatXAF(p.priceXaf)}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="mt-5 rounded-2xl bg-[#FEF2F2] px-4 py-3 text-xs font-semibold text-[#B91C1C]">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Pinned Dual Action Bar — Exact White + Solid Black layout from Screen 3 */}
        <div className="absolute inset-x-0 bottom-0 border-t border-[#F0F0F0] bg-white/95 px-5 py-4 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleAdd}
              disabled={item.availability !== 'available'}
              className="flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-full border border-[#E5E5E5] bg-white px-4 text-sm font-semibold text-[#111111] transition-colors hover:bg-[#F5F5F5] disabled:opacity-45"
            >
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
              <span className="whitespace-nowrap">Ajouter au panier</span>
            </button>
            <button
              type="button"
              onClick={handleOrderNow}
              disabled={item.availability !== 'available'}
              className="flex min-h-[50px] flex-1 items-center justify-center gap-1.5 rounded-full bg-[#111111] px-4 text-sm font-semibold text-white shadow-lg shadow-black/15 transition-transform hover:bg-[#222222] active:scale-[0.98] disabled:opacity-45"
            >
              <span className="whitespace-nowrap">Commander</span>
              <span className="font-mono text-xs tabular-nums text-[#FDBA8C]">
                {formatXAF(pricing.total)}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
