-- Migration 005 — Stocks deux niveaux (produits finis & ingrédients), recettes et réservations atomiques
-- Référence : Modèle de Données Complet v1.0 (§7 & §10)

CREATE TABLE IF NOT EXISTS public.inventory_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT true
);

-- 7.1 Ingrédients
CREATE TABLE IF NOT EXISTS public.ingredients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('kg', 'g', 'L', 'ml', 'piece', 'paquet')),
  low_threshold NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (low_threshold >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7.2 Recettes
CREATE TABLE IF NOT EXISTS public.recipes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  menu_item_id UUID NOT NULL UNIQUE REFERENCES public.menu_items(id) ON DELETE RESTRICT,
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.recipe_ingredients (
  recipe_id UUID NOT NULL REFERENCES public.recipes(id) ON DELETE CASCADE,
  ingredient_id UUID NOT NULL REFERENCES public.ingredients(id) ON DELETE RESTRICT,
  quantity NUMERIC(14,4) NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL CHECK (unit IN ('kg', 'g', 'L', 'ml', 'piece', 'paquet')),
  PRIMARY KEY (recipe_id, ingredient_id)
);

-- 7.3 Soldes de stock (physique / réservé / disponible généré)
CREATE TABLE IF NOT EXISTS public.inventory_balances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  location_id UUID REFERENCES public.inventory_locations(id) ON DELETE SET NULL,
  ingredient_id UUID REFERENCES public.ingredients(id) ON DELETE RESTRICT,
  menu_item_id UUID REFERENCES public.menu_items(id) ON DELETE RESTRICT,
  quantity_on_hand NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  quantity_reserved NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (quantity_reserved >= 0),
  quantity_available NUMERIC(14,4) GENERATED ALWAYS AS (quantity_on_hand - quantity_reserved) STORED,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((ingredient_id IS NOT NULL) <> (menu_item_id IS NOT NULL)),
  CHECK (quantity_reserved <= quantity_on_hand)
);

CREATE TABLE IF NOT EXISTS public.stock_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  ingredient_id UUID REFERENCES public.ingredients(id) ON DELETE RESTRICT,
  menu_item_id UUID REFERENCES public.menu_items(id) ON DELETE RESTRICT,
  quantity NUMERIC(14,4) NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'consumed', 'released')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

-- 7.4 Mouvements d'inventaire (journal append-only idempotent)
CREATE TABLE IF NOT EXISTS public.inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  ingredient_id UUID REFERENCES public.ingredients(id) ON DELETE RESTRICT,
  menu_item_id UUID REFERENCES public.menu_items(id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN ('purchase', 'entry', 'consumption', 'loss', 'breakage', 'adjustment', 'inventory', 'reservation', 'release')),
  quantity NUMERIC(14,4) NOT NULL,
  unit TEXT NOT NULL,
  reference_type TEXT NOT NULL,
  reference_id UUID,
  idempotency_key TEXT NOT NULL UNIQUE,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_inv_balances_rest ON public.inventory_balances(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_inv_movements_rest ON public.inventory_movements(restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_res_order ON public.stock_reservations(order_id);

ALTER TABLE public.inventory_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ingredients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recipes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recipe_ingredients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
