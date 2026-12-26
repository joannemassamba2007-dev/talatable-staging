-- Migration 007 — Audit structuré, demandes clients et notifications persistées
-- Référence : Modèle de Données Complet v1.0 (§9 & §10)

-- 9.1 Journal d'audit immuable (aucun secret stocké dans old_values / new_values)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES public.restaurants(id) ON DELETE RESTRICT, -- NULL pour actions plateforme
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details TEXT,
  old_values JSONB,
  new_values JSONB,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 9.2 Demandes clients (serveur, eau, couverts, addition, aide)
CREATE TABLE IF NOT EXISTS public.client_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  table_id UUID NOT NULL REFERENCES public.restaurant_tables(id) ON DELETE RESTRICT,
  session_id UUID NOT NULL REFERENCES public.table_sessions(id) ON DELETE RESTRICT,
  request_type TEXT NOT NULL CHECK (request_type IN ('waiter', 'water', 'cutlery', 'spice_sauce', 'bill', 'help')),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'taken', 'done', 'impossible')),
  assigned_to UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  outcome_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 9.3 Notifications persistées en base (Realtime accélère l'UI sans remplacer la persistance)
CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  session_id UUID REFERENCES public.table_sessions(id) ON DELETE SET NULL,
  category TEXT NOT NULL CHECK (category IN ('order', 'kitchen', 'request', 'stock', 'payment', 'closing', 'system')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  read_by UUID[] NOT NULL DEFAULT '{}'::uuid[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_rest ON public.audit_logs(restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_client_requests_rest_status ON public.client_requests(restaurant_id, status);
CREATE INDEX IF NOT EXISTS idx_notifications_rest_created ON public.notifications(restaurant_id, created_at DESC);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
