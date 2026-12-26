-- Migration 010 — Durcissement V2+ (garde-fous montants, statuts Mobile Money manuels, idempotence scopée, demandes typées, helper RLS)
-- Idempotente : peut être exécutée sur une base neuve après 001..009 ou sur une base pilote existante.
-- Références : Document Stratégique V2.0 (24/12/2026) & Modèle de Données Complet v1.0 (25/12/2026).

-- 1. Garde-fous montants & cohérence addition centrale (XAF exclusivement en INTEGER)
-- Note métier : paid_xaf reflète le total net encaissé (hors paiements rejetés / après écritures de remboursement liées).
ALTER TABLE public.table_bills
  DROP CONSTRAINT IF EXISTS chk_bill_amounts_non_neg,
  DROP CONSTRAINT IF EXISTS chk_bill_balance_match;

ALTER TABLE public.table_bills
  ADD CONSTRAINT chk_bill_amounts_non_neg
    CHECK (subtotal_xaf >= 0 AND tax_xaf >= 0 AND total_xaf >= 0 AND paid_xaf >= 0),
  ADD CONSTRAINT chk_bill_balance_match
    CHECK (balance_xaf = total_xaf - paid_xaf);

-- 2. Statuts explicites des paiements & Mobile Money manuel (jamais présentés comme vérifiés par API)
-- Normalisation douce d'anciennes valeurs éventuelles avant durcissement du CHECK.
UPDATE public.payments SET status = 'declared' WHERE status = 'pending';
UPDATE public.payments SET status = 'verified' WHERE status = 'confirmed';

ALTER TABLE public.payments
  DROP CONSTRAINT IF EXISTS payments_method_check,
  DROP CONSTRAINT IF EXISTS payments_status_check,
  DROP CONSTRAINT IF EXISTS chk_payment_method,
  DROP CONSTRAINT IF EXISTS chk_payment_status;

ALTER TABLE public.payments
  ALTER COLUMN status SET DEFAULT 'declared',
  ADD CONSTRAINT chk_payment_method
    CHECK (method IN ('cash', 'mobile_money')),
  ADD CONSTRAINT chk_payment_status
    CHECK (status IN ('declared', 'verified', 'rejected', 'failed', 'refunded'));

-- 3. Index partiels d'idempotence scopés par restaurant (protection double-clic / reprise réseau)
CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_idempotency
  ON public.orders (restaurant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_idempotency
  ON public.payments (restaurant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 4. Demandes serveur typées V2+ (ajout explicite de 'spice_sauce' pour Piment / Sauce)
ALTER TABLE public.client_requests
  DROP CONSTRAINT IF EXISTS client_requests_request_type_check;

ALTER TABLE public.client_requests
  ADD CONSTRAINT client_requests_request_type_check
    CHECK (request_type IN ('waiter', 'water', 'cutlery', 'spice_sauce', 'bill', 'help'));

-- 5. Helper RLS strict is_restaurant_member (search_path figé, EXECUTE restreint à authenticated)
CREATE OR REPLACE FUNCTION public.is_restaurant_member(p_restaurant_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.restaurant_memberships rm
    WHERE rm.restaurant_id = p_restaurant_id
      AND rm.user_id = auth.uid()
      AND rm.is_active = true
  );
$$;

REVOKE ALL ON FUNCTION public.is_restaurant_member(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_restaurant_member(UUID) TO authenticated;
