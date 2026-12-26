-- Migration 002 — Configuration salle, QR codes, sessions et affectations
-- Référence : Modèle de Données Complet v1.0 (§4 & §10)

-- 4.1 Paramètres restaurant (tax_rate_bps = 0 par défaut, aucune taxe inventée)
CREATE TABLE IF NOT EXISTS public.restaurant_settings (
  restaurant_id UUID PRIMARY KEY REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  order_validation_mode TEXT NOT NULL DEFAULT 'auto' CHECK (order_validation_mode IN ('automatic', 'manual')),
  session_open_mode TEXT NOT NULL DEFAULT 'auto_on_order' CHECK (session_open_mode IN ('auto_on_order', 'waiter_only')),
  allow_shared_cart BOOLEAN NOT NULL DEFAULT true,
  default_currency TEXT NOT NULL DEFAULT 'XAF' CHECK (default_currency = 'XAF'),
  tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps >= 0 AND tax_rate_bps <= 5000),
  invoice_prefix TEXT NOT NULL DEFAULT 'FAC',
  invoice_next_number INTEGER NOT NULL DEFAULT 1 CHECK (invoice_next_number >= 1),
  settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4.2 Zones de salle
CREATE TABLE IF NOT EXISTS public.dining_zones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true
);

-- 4.3 Tables physiques (jamais supprimées en cascade)
CREATE TABLE IF NOT EXISTS public.restaurant_tables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  zone_id UUID REFERENCES public.dining_zones(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  capacity INTEGER NOT NULL DEFAULT 4 CHECK (capacity > 0),
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'occupied', 'cleaning', 'blocked', 'disabled')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4.4 QR codes (jeton aléatoire non devinable >= 24-32 chars, révocable)
CREATE TABLE IF NOT EXISTS public.qr_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  table_id UUID NOT NULL REFERENCES public.restaurant_tables(id) ON DELETE RESTRICT,
  token TEXT NOT NULL UNIQUE CHECK (char_length(token) >= 16),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'replaced')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  replaced_by UUID REFERENCES public.qr_codes(id) ON DELETE SET NULL,
  revoke_reason TEXT
);

-- 4.5 Sessions de table (période d'occupation distincte de la table physique)
CREATE TABLE IF NOT EXISTS public.table_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  table_id UUID NOT NULL REFERENCES public.restaurant_tables(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settling', 'closed', 'cancelled')),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  opened_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  closed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  guest_count INTEGER CHECK (guest_count IS NULL OR guest_count > 0),
  close_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4.6 Affectations serveurs par date et service
CREATE TABLE IF NOT EXISTS public.waiter_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  table_id UUID NOT NULL REFERENCES public.restaurant_tables(id) ON DELETE RESTRICT,
  service_date DATE NOT NULL DEFAULT CURRENT_DATE,
  service_label TEXT NOT NULL CHECK (char_length(service_label) >= 2),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  assigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_dining_zones_rest ON public.dining_zones(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_tables_rest ON public.restaurant_tables(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_qr_codes_token ON public.qr_codes(token);
CREATE INDEX IF NOT EXISTS idx_qr_codes_rest ON public.qr_codes(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_table_sessions_rest_status ON public.table_sessions(restaurant_id, status);
CREATE INDEX IF NOT EXISTS idx_waiter_assignments_lookup ON public.waiter_assignments(restaurant_id, service_date, service_label);

ALTER TABLE public.restaurant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dining_zones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.table_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.waiter_assignments ENABLE ROW LEVEL SECURITY;
