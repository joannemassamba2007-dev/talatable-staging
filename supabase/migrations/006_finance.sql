-- Migration 006 — Finance (additions centrales, factures immuables, avoirs, paiements, remboursements, clôtures)
-- Référence : Modèle de Données Complet v1.0 (§8 & §10) — XAF stockés exclusivement en INTEGER

-- 8.1 Addition centrale par session de table (1 addition UNIQUE par session)
CREATE TABLE IF NOT EXISTS public.table_bills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  session_id UUID NOT NULL UNIQUE REFERENCES public.table_sessions(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settling', 'paid', 'closed')),
  subtotal_xaf INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_xaf >= 0),
  tax_xaf INTEGER NOT NULL DEFAULT 0 CHECK (tax_xaf >= 0),
  total_xaf INTEGER NOT NULL DEFAULT 0 CHECK (total_xaf >= 0),
  paid_xaf INTEGER NOT NULL DEFAULT 0 CHECK (paid_xaf >= 0),
  balance_xaf INTEGER NOT NULL DEFAULT 0 CHECK (balance_xaf >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  CONSTRAINT chk_bill_amounts_non_neg
    CHECK (subtotal_xaf >= 0 AND tax_xaf >= 0 AND total_xaf >= 0 AND paid_xaf >= 0),
  CONSTRAINT chk_bill_balance_match
    CHECK (balance_xaf = total_xaf - paid_xaf)
);

CREATE TABLE IF NOT EXISTS public.bill_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  bill_id UUID NOT NULL REFERENCES public.table_bills(id) ON DELETE RESTRICT,
  order_item_id UUID REFERENCES public.order_items(id) ON DELETE SET NULL,
  label_snapshot TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_xaf INTEGER NOT NULL CHECK (unit_price_xaf >= 0),
  line_total_xaf INTEGER NOT NULL CHECK (line_total_xaf >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8.2 Factures immuables et avoirs (credit_note lié à la facture d'origine)
CREATE TABLE IF NOT EXISTS public.invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  bill_id UUID NOT NULL REFERENCES public.table_bills(id) ON DELETE RESTRICT,
  original_invoice_id UUID REFERENCES public.invoices(id) ON DELETE RESTRICT,
  invoice_number TEXT NOT NULL UNIQUE,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  issued_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  content_snapshot JSONB NOT NULL,
  pdf_url TEXT,
  status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'cancelled', 'credit_note'))
);

-- 8.3 Paiements multiples (aucun dépassement de solde, référence MM unique par restaurant)
CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  bill_id UUID NOT NULL REFERENCES public.table_bills(id) ON DELETE RESTRICT,
  method TEXT NOT NULL CHECK (method IN ('cash', 'mobile_money')),
  amount_xaf INTEGER NOT NULL CHECK (amount_xaf > 0),
  provider TEXT,
  reference TEXT,
  status TEXT NOT NULL DEFAULT 'declared' CHECK (status IN ('declared', 'verified', 'rejected', 'failed', 'refunded')),
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  idempotency_key TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_mm_ref_unique
  ON public.payments (restaurant_id, UPPER(reference))
  WHERE method = 'mobile_money' AND reference IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_idempotency
  ON public.payments (restaurant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.payment_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
  bill_line_id UUID REFERENCES public.bill_lines(id) ON DELETE RESTRICT,
  amount_xaf INTEGER NOT NULL CHECK (amount_xaf > 0)
);

-- Remboursements append-only (ne jamais supprimer un paiement)
CREATE TABLE IF NOT EXISTS public.refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  bill_id UUID NOT NULL REFERENCES public.table_bills(id) ON DELETE RESTRICT,
  original_payment_id UUID NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
  amount_xaf INTEGER NOT NULL CHECK (amount_xaf > 0),
  reason TEXT NOT NULL,
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8.4 Clôtures de caisse historisées
CREATE TABLE IF NOT EXISTS public.cash_closings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  period_date DATE NOT NULL,
  expected_cash_xaf INTEGER NOT NULL,
  counted_cash_xaf INTEGER NOT NULL CHECK (counted_cash_xaf >= 0),
  variance_xaf INTEGER NOT NULL,
  expected_mobile_money_xaf INTEGER NOT NULL DEFAULT 0,
  refunds_xaf INTEGER NOT NULL DEFAULT 0,
  mobile_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  note TEXT NOT NULL DEFAULT '',
  closed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_table_bills_rest_status ON public.table_bills(restaurant_id, status);
CREATE INDEX IF NOT EXISTS idx_invoices_rest ON public.invoices(restaurant_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_bill ON public.payments(bill_id);

ALTER TABLE public.table_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bill_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_closings ENABLE ROW LEVEL SECURITY;
