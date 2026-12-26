-- Migration 004 — Paniers (Table Connect), commandes et tickets cuisine
-- Référence : Modèle de Données Complet v1.0 (§6 & §10)

-- 6.1 Paniers individuels et partagés (optimistic locking via version)
CREATE TABLE IF NOT EXISTS public.carts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  session_id UUID NOT NULL REFERENCES public.table_sessions(id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN ('individual', 'shared')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'submitted', 'abandoned')),
  version INTEGER NOT NULL DEFAULT 1,
  join_code TEXT,
  created_by_token TEXT NOT NULL,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.cart_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id UUID NOT NULL REFERENCES public.carts(id) ON DELETE CASCADE,
  participant_token TEXT NOT NULL,
  display_name TEXT NOT NULL,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (cart_id, participant_token)
);

CREATE TABLE IF NOT EXISTS public.cart_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id UUID NOT NULL REFERENCES public.carts(id) ON DELETE CASCADE,
  participant_id UUID REFERENCES public.cart_participants(id) ON DELETE SET NULL,
  menu_item_id UUID NOT NULL REFERENCES public.menu_items(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0 AND quantity <= 50),
  selected_options JSONB NOT NULL DEFAULT '[]'::jsonb,
  instructions TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6.2 Commandes et instantanés (snapshots immuables des prix/options)
CREATE TABLE IF NOT EXISTS public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  session_id UUID NOT NULL REFERENCES public.table_sessions(id) ON DELETE RESTRICT,
  cart_id UUID REFERENCES public.carts(id) ON DELETE SET NULL,
  order_number TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'individual' CHECK (source IN ('individual', 'shared', 'staff')),
  status TEXT NOT NULL CHECK (status IN ('submitted', 'pending_validation', 'accepted', 'preparing', 'partially_ready', 'ready', 'in_service', 'served', 'rejected', 'cancelled')),
  validation_mode TEXT NOT NULL CHECK (validation_mode IN ('automatic', 'manual')),
  guest_token TEXT,
  created_by_staff_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  subtotal_xaf INTEGER NOT NULL CHECK (subtotal_xaf >= 0),
  total_xaf INTEGER NOT NULL CHECK (total_xaf >= 0),
  notes TEXT,
  refusal_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  accepted_at TIMESTAMPTZ,
  served_at TIMESTAMPTZ,
  UNIQUE (restaurant_id, order_number)
);

CREATE TABLE IF NOT EXISTS public.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  menu_item_id UUID REFERENCES public.menu_items(id) ON DELETE SET NULL,
  name_snapshot TEXT NOT NULL,
  unit_price_xaf INTEGER NOT NULL CHECK (unit_price_xaf >= 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  options_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  instructions TEXT NOT NULL DEFAULT '',
  participant_name TEXT,
  line_total_xaf INTEGER NOT NULL CHECK (line_total_xaf >= 0),
  status TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS public.order_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor TEXT NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6.3 Tickets cuisine routés par station
CREATE TABLE IF NOT EXISTS public.kitchen_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  station_id UUID NOT NULL REFERENCES public.kitchen_stations(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'preparing', 'ready', 'served', 'cancelled')),
  priority INTEGER NOT NULL DEFAULT 0,
  due_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ready_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.kitchen_ticket_items (
  ticket_id UUID NOT NULL REFERENCES public.kitchen_tickets(id) ON DELETE CASCADE,
  order_item_id UUID NOT NULL REFERENCES public.order_items(id) ON DELETE RESTRICT,
  PRIMARY KEY (ticket_id, order_item_id)
);

CREATE INDEX IF NOT EXISTS idx_orders_rest_status ON public.orders(restaurant_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_session ON public.orders(session_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_idempotency
  ON public.orders (restaurant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tickets_rest_station ON public.kitchen_tickets(restaurant_id, station_id, status);

ALTER TABLE public.carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cart_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kitchen_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kitchen_ticket_items ENABLE ROW LEVEL SECURITY;
