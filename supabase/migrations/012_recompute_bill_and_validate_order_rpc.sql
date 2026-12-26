-- Migration 012 — Recalcul serveur systématique de table_bills & RPC validate_or_refuse_order
-- Références : Document Stratégique V2.0 (24/12/2026), Modèle de Données Complet v1.0 (25/12/2026),
--              Cahier des charges (§18, §19, §22, §24, §26, §32, §36).
-- Objectif :
--   1. Centraliser le recalcul entier XAF de `public.table_bills` (`subtotal_xaf`, `tax_xaf`,
--      `total_xaf`, `paid_xaf`, `balance_xaf`, `status`) dans `public.recompute_table_bill`.
--   2. Déclencher automatiquement ce recalcul à chaque changement de statut de commande
--      (validation manuelle, refus, annulation) via le trigger `trg_orders_recompute_bill`.
--   3. Fournir la RPC transactionnelle `public.validate_or_refuse_order` (acceptation / refus)
--      avec contrôle de rôle/permission, écriture `bill_lines`, routage `kitchen_tickets`,
--      libération atomique de stock sur refus, historique et `audit_logs`.

-- 1. Helper transactionnel de recalcul de l'addition centrale (INTEGER XAF strict)
CREATE OR REPLACE FUNCTION public.recompute_table_bill(
  p_restaurant_id uuid,
  p_session_id uuid
)
RETURNS TABLE (
  bill_id uuid,
  subtotal_xaf integer,
  tax_xaf integer,
  total_xaf integer,
  paid_xaf integer,
  balance_xaf integer,
  status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bill public.table_bills%ROWTYPE;
  v_tax_rate_bps integer := 0;
  v_bill_subtotal bigint := 0;
  v_bill_tax bigint := 0;
  v_bill_total bigint := 0;
  v_raw_paid bigint := 0;
  v_refunded bigint := 0;
  v_net_paid bigint := 0;
  v_bill_status text;
  v_max_xaf constant bigint := 2147483647;
BEGIN
  IF p_restaurant_id IS NULL OR p_session_id IS NULL THEN
    RAISE EXCEPTION 'restaurant_and_session_required';
  END IF;

  INSERT INTO public.table_bills (
    restaurant_id,
    session_id,
    status,
    subtotal_xaf,
    tax_xaf,
    total_xaf,
    paid_xaf,
    balance_xaf
  ) VALUES (
    p_restaurant_id,
    p_session_id,
    'open',
    0,
    0,
    0,
    0,
    0
  )
  ON CONFLICT (session_id) DO NOTHING;

  SELECT *
  INTO v_bill
  FROM public.table_bills tb
  WHERE tb.session_id = p_session_id
    AND tb.restaurant_id = p_restaurant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'bill_tenant_mismatch';
  END IF;

  IF v_bill.status = 'closed' THEN
    RAISE EXCEPTION 'bill_already_closed';
  END IF;

  SELECT COALESCE(rs.tax_rate_bps, 0)
  INTO v_tax_rate_bps
  FROM public.restaurant_settings rs
  WHERE rs.restaurant_id = p_restaurant_id;

  -- Seules les commandes validées / en cours / servies entrent dans l'addition centrale
  SELECT COALESCE(SUM(o.subtotal_xaf::bigint), 0)
  INTO v_bill_subtotal
  FROM public.orders o
  WHERE o.restaurant_id = p_restaurant_id
    AND o.session_id = p_session_id
    AND o.status NOT IN ('rejected', 'cancelled', 'pending_validation', 'submitted');

  -- Taxe en points de base (arrondi demi-franc supérieur purement entier, 0 par défaut)
  v_bill_tax := ((v_bill_subtotal * COALESCE(v_tax_rate_bps, 0)::bigint) + 5000) / 10000;
  v_bill_total := v_bill_subtotal + v_bill_tax;

  IF v_bill_total > v_max_xaf THEN
    RAISE EXCEPTION 'bill_total_overflow';
  END IF;

  -- Total net encaissé : exclut rejected/failed et déduit les remboursements liés (table refunds)
  SELECT COALESCE(SUM(p.amount_xaf::bigint), 0)
  INTO v_raw_paid
  FROM public.payments p
  WHERE p.restaurant_id = p_restaurant_id
    AND p.bill_id = v_bill.id
    AND p.status NOT IN ('rejected', 'failed');

  SELECT COALESCE(SUM(rf.amount_xaf::bigint), 0)
  INTO v_refunded
  FROM public.refunds rf
  WHERE rf.restaurant_id = p_restaurant_id
    AND rf.bill_id = v_bill.id;

  v_net_paid := GREATEST(0, v_raw_paid - v_refunded);

  IF v_net_paid > v_bill_total THEN
    RAISE EXCEPTION 'bill_overpaid_state_detected';
  END IF;

  v_bill_status := CASE
    WHEN v_bill_total = 0 THEN 'open'
    WHEN v_net_paid >= v_bill_total THEN 'paid'
    WHEN v_net_paid > 0 THEN 'settling'
    ELSE 'open'
  END;

  UPDATE public.table_bills
  SET
    subtotal_xaf = v_bill_subtotal::integer,
    tax_xaf = v_bill_tax::integer,
    total_xaf = v_bill_total::integer,
    paid_xaf = v_net_paid::integer,
    balance_xaf = (v_bill_total - v_net_paid)::integer,
    status = v_bill_status
  WHERE id = v_bill.id;

  RETURN QUERY
  SELECT
    v_bill.id,
    v_bill_subtotal::integer,
    v_bill_tax::integer,
    v_bill_total::integer,
    v_net_paid::integer,
    (v_bill_total - v_net_paid)::integer,
    v_bill_status;
END;
$$;

-- 2. Trigger garantissant le recalcul automatique de table_bills à chaque transition de commande
--    (validation manuelle -> accepted, refus -> rejected, annulation -> cancelled, etc.)
CREATE OR REPLACE FUNCTION public.trg_fn_orders_recompute_bill()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (OLD.status IS DISTINCT FROM NEW.status)
     OR (OLD.subtotal_xaf IS DISTINCT FROM NEW.subtotal_xaf) THEN
    PERFORM public.recompute_table_bill(NEW.restaurant_id, NEW.session_id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_recompute_bill ON public.orders;
CREATE TRIGGER trg_orders_recompute_bill
  AFTER UPDATE OF status, subtotal_xaf ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_orders_recompute_bill();

-- 3. RPC transactionnelle de validation ou de refus manuel d'une commande
CREATE OR REPLACE FUNCTION public.validate_or_refuse_order(
  p_restaurant_id uuid,
  p_order_id uuid,
  p_actor_id uuid,
  p_decision text,
  p_reason text DEFAULT NULL
)
RETURNS TABLE (
  order_id uuid,
  order_status text,
  bill_subtotal_xaf integer,
  bill_tax_xaf integer,
  bill_total_xaf integer,
  bill_balance_xaf integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reason text;
  v_membership public.restaurant_memberships%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_prev_status text;
  v_new_status text;
  v_bill_rec record;
  v_station_rec record;
  v_ticket_id uuid;
  v_res record;
  v_balance public.inventory_balances%ROWTYPE;
BEGIN
  IF p_restaurant_id IS NULL OR p_order_id IS NULL OR p_actor_id IS NULL THEN
    RAISE EXCEPTION 'required_params_missing';
  END IF;

  IF p_decision NOT IN ('accept', 'refuse') THEN
    RAISE EXCEPTION 'invalid_decision';
  END IF;

  v_reason := NULLIF(left(trim(COALESCE(p_reason, '')), 500), '');
  IF p_decision = 'refuse' AND v_reason IS NULL THEN
    RAISE EXCEPTION 'refusal_reason_required';
  END IF;

  -- Vérification du rôle / permission de l'acteur dans le restaurant cible
  SELECT *
  INTO v_membership
  FROM public.restaurant_memberships rm
  WHERE rm.restaurant_id = p_restaurant_id
    AND rm.user_id = p_actor_id
    AND rm.is_active = true;

  IF NOT FOUND OR NOT (
    v_membership.role IN ('admin', 'manager', 'waiter')
    OR v_membership.permissions ? 'orders.validate'
  ) THEN
    RAISE EXCEPTION 'actor_not_authorized_to_validate';
  END IF;

  -- Verrouillage de la commande (isolation stricte restaurant_id)
  SELECT *
  INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
    AND o.restaurant_id = p_restaurant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found';
  END IF;

  v_prev_status := v_order.status;

  IF v_prev_status NOT IN ('pending_validation', 'submitted') THEN
    RAISE EXCEPTION 'invalid_order_transition: % -> %', v_prev_status, p_decision;
  END IF;

  IF p_decision = 'accept' THEN
    v_new_status := 'accepted';

    UPDATE public.orders
    SET
      status = v_new_status,
      accepted_at = COALESCE(accepted_at, now())
    WHERE id = v_order.id;

    -- Recalcul atomique de table_bills (également sécurisé par trigger)
    SELECT * INTO v_bill_rec
    FROM public.recompute_table_bill(p_restaurant_id, v_order.session_id);

    -- Insertion idempotente des lignes facturables de la commande acceptée
    INSERT INTO public.bill_lines (
      restaurant_id,
      bill_id,
      order_item_id,
      label_snapshot,
      quantity,
      unit_price_xaf,
      line_total_xaf
    )
    SELECT
      p_restaurant_id,
      v_bill_rec.bill_id,
      oi.id,
      oi.name_snapshot,
      oi.quantity,
      (oi.line_total_xaf / oi.quantity)::integer,
      oi.line_total_xaf
    FROM public.order_items oi
    WHERE oi.order_id = v_order.id
      AND NOT EXISTS (
        SELECT 1 FROM public.bill_lines bl WHERE bl.order_item_id = oi.id
      );

    -- Routage des tickets cuisine par station active (sans doublon)
    FOR v_station_rec IN
      SELECT DISTINCT mi.kitchen_station_id AS station_id
      FROM public.order_items oi
      JOIN public.menu_items mi ON mi.id = oi.menu_item_id
      JOIN public.kitchen_stations ks
        ON ks.id = mi.kitchen_station_id
       AND ks.restaurant_id = p_restaurant_id
       AND ks.is_active = true
      WHERE oi.order_id = v_order.id
        AND mi.kitchen_station_id IS NOT NULL
      ORDER BY mi.kitchen_station_id
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM public.kitchen_tickets kt
        WHERE kt.order_id = v_order.id
          AND kt.station_id = v_station_rec.station_id
      ) THEN
        INSERT INTO public.kitchen_tickets (
          restaurant_id, order_id, station_id, status, priority
        ) VALUES (
          p_restaurant_id, v_order.id, v_station_rec.station_id, 'accepted', 0
        )
        RETURNING id INTO v_ticket_id;

        INSERT INTO public.kitchen_ticket_items (ticket_id, order_item_id)
        SELECT v_ticket_id, oi.id
        FROM public.order_items oi
        JOIN public.menu_items mi ON mi.id = oi.menu_item_id
        WHERE oi.order_id = v_order.id
          AND mi.kitchen_station_id = v_station_rec.station_id;
      END IF;
    END LOOP;
  ELSE
    v_new_status := 'rejected';

    -- Libération atomique des réservations de stock (anti-deadlock par menu_item_id)
    FOR v_res IN
      SELECT sr.*
      FROM public.stock_reservations sr
      WHERE sr.restaurant_id = p_restaurant_id
        AND sr.order_id = v_order.id
        AND sr.status = 'reserved'
      ORDER BY sr.menu_item_id NULLS LAST, sr.id
      FOR UPDATE
    LOOP
      IF v_res.menu_item_id IS NOT NULL THEN
        SELECT *
        INTO v_balance
        FROM public.inventory_balances ib
        WHERE ib.restaurant_id = p_restaurant_id
          AND ib.menu_item_id = v_res.menu_item_id
        ORDER BY (ib.location_id IS NULL), ib.id
        LIMIT 1
        FOR UPDATE;

        IF FOUND THEN
          UPDATE public.inventory_balances
          SET
            quantity_reserved = GREATEST(0, quantity_reserved - v_res.quantity),
            updated_at = now()
          WHERE id = v_balance.id;
        END IF;

        INSERT INTO public.inventory_movements (
          restaurant_id,
          menu_item_id,
          type,
          quantity,
          unit,
          reference_type,
          reference_id,
          idempotency_key,
          notes,
          created_by
        ) VALUES (
          p_restaurant_id,
          v_res.menu_item_id,
          'release',
          v_res.quantity,
          v_res.unit,
          'order',
          v_order.id,
          p_restaurant_id::text || ':release:order:' || v_order.id::text || ':res:' || v_res.id::text,
          'Libération stock suite au refus de ' || v_order.order_number,
          p_actor_id
        )
        ON CONFLICT (idempotency_key) DO NOTHING;
      END IF;

      UPDATE public.stock_reservations
      SET
        status = 'released',
        resolved_at = now()
      WHERE id = v_res.id;
    END LOOP;

    UPDATE public.orders
    SET
      status = v_new_status,
      refusal_reason = v_reason
    WHERE id = v_order.id;

    SELECT * INTO v_bill_rec
    FROM public.recompute_table_bill(p_restaurant_id, v_order.session_id);
  END IF;

  INSERT INTO public.order_status_history (
    restaurant_id,
    order_id,
    from_status,
    to_status,
    actor,
    reason
  ) VALUES (
    p_restaurant_id,
    v_order.id,
    v_prev_status,
    v_new_status,
    p_actor_id::text,
    COALESCE(v_reason, 'Validation manuelle de commande')
  );

  INSERT INTO public.audit_logs (
    restaurant_id,
    actor_id,
    actor_role,
    action,
    entity_type,
    entity_id,
    details,
    old_values,
    new_values
  ) VALUES (
    p_restaurant_id,
    p_actor_id,
    v_membership.role,
    CASE WHEN p_decision = 'accept' THEN 'order.accept' ELSE 'order.refuse' END,
    'order',
    v_order.id::text,
    COALESCE(v_reason, 'Validation manuelle'),
    jsonb_build_object('status', v_prev_status),
    jsonb_build_object('status', v_new_status, 'bill_total_xaf', v_bill_rec.total_xaf)
  );

  RETURN QUERY
  SELECT
    v_order.id,
    v_new_status,
    v_bill_rec.subtotal_xaf,
    v_bill_rec.tax_xaf,
    v_bill_rec.total_xaf,
    v_bill_rec.balance_xaf;
END;
$$;

-- Restriction stricte des privilèges d'exécution (backend / service_role uniquement)
REVOKE ALL ON FUNCTION public.recompute_table_bill(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.trg_fn_orders_recompute_bill() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_or_refuse_order(uuid, uuid, uuid, text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.recompute_table_bill(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.validate_or_refuse_order(uuid, uuid, uuid, text, text) TO service_role;
