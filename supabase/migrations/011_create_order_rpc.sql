-- Migration 011 — RPC transactionnelle durcie de création de commande & réservation de stock
-- Références : Document Stratégique V2.0 (24/12/2026), Modèle de Données Complet v1.0 (25/12/2026),
--              Cahier des charges (§13, §14, §16, §18, §22, §26, §32, §36).
--
-- Corrections majeures apportées par rapport au brouillon initial :
--   1. Table `public.inventory_movements` (pluriel, alignée sur 005_stock.sql) + `menu_item_id`.
--   2. Colonnes NOT NULL `orders.validation_mode`, `orders.subtotal_xaf`, `orders.total_xaf` renseignées.
--   3. `order_items.instructions` forcée en NOT NULL (`''` par défaut, jamais NULL).
--   4. Aucune confiance accordée au client pour les prix d'options (`options_extra_xaf` ignoré) :
--      validation stricte de `selected_option_ids` contre `options` / `option_groups` / `item_option_groups`
--      (tenant, plat, `is_active`, déduplication, `is_required` / `min_choices` / `max_choices`),
--      calcul serveur et snapshot figé `options_snapshot`.
--   5. Concurrence : verrou consultatif transactionnel (`pg_advisory_xact_lock`) sur `(restaurant_id, idempotency_key)`
--      et ordre canonique de verrouillage des lignes stock par `menu_item_id` (anti-deadlock).
--   6. Idempotence scopée par restaurant : suppression de l'ancienne contrainte UNIQUE globale
--      `orders_idempotency_key_key` (004) au profit de `uq_orders_idempotency (restaurant_id, idempotency_key)`.
--   7. Traçabilité complète : `stock_reservations`, `order_status_history`, clôture de `carts` si `p_cart_id` fourni,
--      routage `kitchen_tickets` / `kitchen_ticket_items` et `bill_lines` quand `status = 'accepted'`.
--   8. Recalcul atomique de l'addition centrale `table_bills` (commandes facturables uniquement, hors
--      `pending_validation` / `submitted` / `rejected` / `cancelled`, TVA entière `tax_rate_bps`,
--      paiements non rejetés et remboursements liés, invariant `balance_xaf = total_xaf - paid_xaf`).
--   9. Sécurité `SECURITY DEFINER` : `SET search_path = public`, `REVOKE ALL FROM PUBLIC`,
--      `GRANT EXECUTE TO service_role` uniquement (appelée exclusivement côté serveur / Edge Function).
--  10. Note : la réservation de stock implémentée ici couvre le Niveau 1 (produits finis via
--      `inventory_balances.menu_item_id`). Le Niveau 2 (ingrédients/recettes avec conversion d'unités)
--      relève d'une migration dédiée une fois les règles de conversion validées.

-- Aligne la valeur par défaut de order_validation_mode (002: 'auto' hors CHECK) sur 'automatic'
ALTER TABLE public.restaurant_settings
  ALTER COLUMN order_validation_mode SET DEFAULT 'automatic';

-- Remplace la contrainte UNIQUE globale héritée de 004 par l'index unique scopé par restaurant (010)
ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_idempotency_key_key;

-- Supprime l'éventuelle surcharge 7 arguments pour éviter toute ambiguïté d'appel RPC
DROP FUNCTION IF EXISTS public.create_order_with_stock_reservation(
  uuid, uuid, uuid, text, text, text, jsonb
);

CREATE OR REPLACE FUNCTION public.create_order_with_stock_reservation(
  p_restaurant_id uuid,
  p_session_id uuid,
  p_cart_id uuid,
  p_guest_token text,
  p_idempotency_key text,
  p_notes text DEFAULT NULL,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_source text DEFAULT NULL,
  p_created_by_staff_id uuid DEFAULT NULL
)
RETURNS TABLE (
  order_id uuid,
  order_number text,
  status text,
  subtotal_xaf integer,
  idempotent_replay boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_idempotency_key text;
  v_guest_token text;
  v_notes text;
  v_source text;
  v_restaurant_status text;
  v_existing_order public.orders%ROWTYPE;
  v_session public.table_sessions%ROWTYPE;
  v_cart public.carts%ROWTYPE;
  v_settings public.restaurant_settings%ROWTYPE;
  v_bill public.table_bills%ROWTYPE;
  v_order_id uuid;
  v_order_number text;
  v_validation_mode text;
  v_status text;
  v_tax_rate_bps integer := 0;
  v_subtotal bigint := 0;
  v_line_idx integer := 0;
  v_item jsonb;
  v_menu_item_id uuid;
  v_menu_item public.menu_items%ROWTYPE;
  v_qty integer;
  v_raw_option_ids jsonb;
  v_selected_option_ids uuid[];
  v_valid_option_count integer;
  v_group record;
  v_effective_min integer;
  v_options_total bigint;
  v_options_snapshot jsonb;
  v_line_total bigint;
  v_instructions text;
  v_participant_name text;
  v_order_item_id uuid;
  v_balance public.inventory_balances%ROWTYPE;
  v_station_rec record;
  v_ticket_id uuid;
  v_bill_subtotal bigint := 0;
  v_bill_tax bigint := 0;
  v_bill_total bigint := 0;
  v_raw_paid bigint := 0;
  v_refunded bigint := 0;
  v_net_paid bigint := 0;
  v_bill_status text;
  v_max_xaf constant bigint := 2147483647;
BEGIN
  -- 1. Validation stricte des paramètres d'entrée
  IF p_restaurant_id IS NULL THEN
    RAISE EXCEPTION 'restaurant_id_required';
  END IF;

  IF p_session_id IS NULL THEN
    RAISE EXCEPTION 'session_id_required';
  END IF;

  v_idempotency_key := trim(COALESCE(p_idempotency_key, ''));
  IF length(v_idempotency_key) = 0 OR length(v_idempotency_key) > 200 THEN
    RAISE EXCEPTION 'idempotency_key_invalid';
  END IF;

  IF p_source IS NOT NULL AND p_source NOT IN ('individual', 'shared', 'staff') THEN
    RAISE EXCEPTION 'invalid_order_source';
  END IF;

  v_guest_token := NULLIF(left(trim(COALESCE(p_guest_token, '')), 200), '');
  v_notes := NULLIF(left(trim(COALESCE(p_notes, '')), 1000), '');

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'order_items_required';
  END IF;

  -- 2. Sérialisation transactionnelle des doubles clics / appels simultanés
  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_restaurant_id::text || ':' || v_idempotency_key, 0)
  );

  -- 3. Idempotence stricte scopée par restaurant
  SELECT *
  INTO v_existing_order
  FROM public.orders o
  WHERE o.restaurant_id = p_restaurant_id
    AND o.idempotency_key = v_idempotency_key;

  IF FOUND THEN
    RETURN QUERY
    SELECT
      v_existing_order.id,
      v_existing_order.order_number,
      v_existing_order.status,
      v_existing_order.subtotal_xaf,
      true;
    RETURN;
  END IF;

  -- 4. Vérification du restaurant (actif) et de l'éventuel auteur staff
  SELECT r.status
  INTO v_restaurant_status
  FROM public.restaurants r
  WHERE r.id = p_restaurant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'restaurant_not_found';
  END IF;

  IF v_restaurant_status <> 'active' THEN
    RAISE EXCEPTION 'restaurant_not_active';
  END IF;

  IF p_created_by_staff_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.restaurant_memberships rm
      WHERE rm.restaurant_id = p_restaurant_id
        AND rm.user_id = p_created_by_staff_id
        AND rm.is_active = true
    ) THEN
      RAISE EXCEPTION 'staff_not_authorized_for_restaurant';
    END IF;
  END IF;

  -- 5. Vérification & verrouillage de la session de table
  SELECT *
  INTO v_session
  FROM public.table_sessions ts
  WHERE ts.id = p_session_id
    AND ts.restaurant_id = p_restaurant_id
  FOR UPDATE;

  IF NOT FOUND OR v_session.status <> 'open' THEN
    RAISE EXCEPTION 'session_not_open';
  END IF;

  -- 6. Vérification du panier éventuel (appartenance restaurant + session + ouvert)
  IF p_cart_id IS NOT NULL THEN
    SELECT *
    INTO v_cart
    FROM public.carts c
    WHERE c.id = p_cart_id
      AND c.restaurant_id = p_restaurant_id
      AND c.session_id = p_session_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'cart_not_found';
    END IF;

    IF v_cart.status <> 'open' THEN
      RAISE EXCEPTION 'cart_not_open';
    END IF;

    v_source := COALESCE(p_source, v_cart.type);
  ELSE
    v_source := COALESCE(p_source, 'individual');
  END IF;

  -- 7. Paramètres restaurant (mode de validation + tax_rate_bps, 0 par défaut)
  SELECT *
  INTO v_settings
  FROM public.restaurant_settings rs
  WHERE rs.restaurant_id = p_restaurant_id;

  v_validation_mode := CASE
    WHEN v_settings.order_validation_mode = 'automatic' THEN 'automatic'
    ELSE 'manual'
  END;

  v_status := CASE
    WHEN v_validation_mode = 'automatic' THEN 'accepted'
    ELSE 'pending_validation'
  END;

  v_tax_rate_bps := COALESCE(v_settings.tax_rate_bps, 0);

  -- 8. Création de l'en-tête de commande (montants initiaux à 0, mis à jour après calcul serveur)
  v_order_id := gen_random_uuid();
  v_order_number :=
    'ORD-' || to_char(now() AT TIME ZONE 'UTC', 'YYMMDD') || '-' || upper(substr(v_order_id::text, 1, 8));

  INSERT INTO public.orders (
    id,
    restaurant_id,
    session_id,
    cart_id,
    order_number,
    source,
    status,
    validation_mode,
    guest_token,
    created_by_staff_id,
    idempotency_key,
    subtotal_xaf,
    total_xaf,
    notes,
    accepted_at
  ) VALUES (
    v_order_id,
    p_restaurant_id,
    p_session_id,
    p_cart_id,
    v_order_number,
    v_source,
    v_status,
    v_validation_mode,
    v_guest_token,
    p_created_by_staff_id,
    v_idempotency_key,
    0,
    0,
    v_notes,
    CASE WHEN v_status = 'accepted' THEN now() ELSE NULL END
  );

  -- 9. Validation des lignes, recalcul serveur des options & réservation atomique de stock
  --    Tri déterministe par menu_item_id pour prévenir les deadlocks sur commandes concurrentes.
  FOR v_item IN
    SELECT elem.value
    FROM jsonb_array_elements(p_items) AS elem(value)
    ORDER BY COALESCE(elem.value->>'menu_item_id', '')
  LOOP
    v_line_idx := v_line_idx + 1;

    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'invalid_order_item_payload';
    END IF;

    IF NULLIF(trim(COALESCE(v_item->>'menu_item_id', '')), '') IS NULL THEN
      RAISE EXCEPTION 'menu_item_id_required';
    END IF;

    v_menu_item_id := (trim(v_item->>'menu_item_id'))::uuid;

    IF (v_item->>'quantity') IS NULL
       OR (v_item->>'quantity') !~ '^[0-9]+$'
       OR length(v_item->>'quantity') > 3 THEN
      RAISE EXCEPTION 'invalid_quantity_for_item: %', v_menu_item_id;
    END IF;

    v_qty := (v_item->>'quantity')::integer;
    IF v_qty < 1 OR v_qty > 50 THEN
      RAISE EXCEPTION 'quantity_out_of_range: %', v_menu_item_id;
    END IF;

    SELECT *
    INTO v_menu_item
    FROM public.menu_items mi
    WHERE mi.id = v_menu_item_id
      AND mi.restaurant_id = p_restaurant_id;

    IF NOT FOUND OR v_menu_item.is_active IS NOT TRUE OR v_menu_item.availability <> 'available' THEN
      RAISE EXCEPTION 'menu_item_unavailable: %', v_menu_item_id;
    END IF;

    -- 9a. Validation stricte des options (aucun montant client tel que options_extra_xaf n'est lu)
    v_raw_option_ids := v_item->'selected_option_ids';
    IF v_raw_option_ids IS NULL OR jsonb_typeof(v_raw_option_ids) = 'null' THEN
      v_selected_option_ids := '{}'::uuid[];
    ELSIF jsonb_typeof(v_raw_option_ids) = 'array' THEN
      SELECT COALESCE(array_agg(DISTINCT (trim(opt_elem))::uuid), '{}'::uuid[])
      INTO v_selected_option_ids
      FROM jsonb_array_elements_text(v_raw_option_ids) AS opt_elem;
    ELSE
      RAISE EXCEPTION 'invalid_selected_options_for_item: %', v_menu_item_id;
    END IF;

    IF COALESCE(array_length(v_selected_option_ids, 1), 0) > 0 THEN
      SELECT COUNT(*)::integer
      INTO v_valid_option_count
      FROM public.options o
      JOIN public.option_groups og ON og.id = o.group_id
      JOIN public.item_option_groups iog ON iog.option_group_id = og.id
      WHERE o.id = ANY(v_selected_option_ids)
        AND o.is_active = true
        AND og.restaurant_id = p_restaurant_id
        AND iog.menu_item_id = v_menu_item.id;

      IF v_valid_option_count <> array_length(v_selected_option_ids, 1) THEN
        RAISE EXCEPTION 'invalid_option_for_item: %', v_menu_item.id;
      END IF;
    END IF;

    -- Vérification des règles is_required / min_choices / max_choices de chaque groupe lié au plat
    FOR v_group IN
      SELECT
        og.id,
        og.name,
        og.is_required,
        og.min_choices,
        og.max_choices,
        COUNT(o.id)::integer AS chosen_count
      FROM public.item_option_groups iog
      JOIN public.option_groups og ON og.id = iog.option_group_id
      LEFT JOIN public.options o
        ON o.group_id = og.id
       AND o.id = ANY(v_selected_option_ids)
       AND o.is_active = true
      WHERE iog.menu_item_id = v_menu_item.id
        AND og.restaurant_id = p_restaurant_id
      GROUP BY og.id, og.name, og.is_required, og.min_choices, og.max_choices
    LOOP
      v_effective_min := CASE
        WHEN v_group.is_required AND v_group.min_choices < 1 THEN 1
        ELSE v_group.min_choices
      END;

      IF v_group.chosen_count < v_effective_min THEN
        RAISE EXCEPTION 'option_group_min_not_met: %', v_group.name;
      END IF;

      IF v_group.chosen_count > v_group.max_choices THEN
        RAISE EXCEPTION 'option_group_max_exceeded: %', v_group.name;
      END IF;
    END LOOP;

    -- Calcul serveur des suppléments & snapshot figé des options
    SELECT
      COALESCE(SUM(o.price_extra_xaf::bigint), 0),
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'option_id', o.id,
            'group_id', og.id,
            'group_name', og.name,
            'name', o.name,
            'price_extra_xaf', o.price_extra_xaf
          )
          ORDER BY iog.sort_order, og.name, o.sort_order, o.name
        ),
        '[]'::jsonb
      )
    INTO v_options_total, v_options_snapshot
    FROM public.options o
    JOIN public.option_groups og ON og.id = o.group_id
    JOIN public.item_option_groups iog ON iog.option_group_id = og.id
    WHERE o.id = ANY(v_selected_option_ids)
      AND o.is_active = true
      AND og.restaurant_id = p_restaurant_id
      AND iog.menu_item_id = v_menu_item.id;

    -- 9b. Réservation atomique de stock Niveau 1 (produits finis) si le plat est suivi en stock
    SELECT *
    INTO v_balance
    FROM public.inventory_balances ib
    WHERE ib.restaurant_id = p_restaurant_id
      AND ib.menu_item_id = v_menu_item.id
    ORDER BY (ib.location_id IS NULL), ib.id
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      IF (v_balance.quantity_on_hand - v_balance.quantity_reserved) < v_qty THEN
        RAISE EXCEPTION 'insufficient_stock: %', v_menu_item.name;
      END IF;

      UPDATE public.inventory_balances
      SET
        quantity_reserved = quantity_reserved + v_qty,
        updated_at = now()
      WHERE id = v_balance.id;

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
        v_menu_item.id,
        'reservation',
        v_qty,
        'piece',
        'order',
        v_order_id,
        p_restaurant_id::text || ':' || v_idempotency_key || ':line:' || v_line_idx || ':item:' || v_menu_item.id::text,
        'Réservation commande ' || v_order_number,
        p_created_by_staff_id
      );

      INSERT INTO public.stock_reservations (
        restaurant_id,
        order_id,
        menu_item_id,
        quantity,
        unit,
        status
      ) VALUES (
        p_restaurant_id,
        v_order_id,
        v_menu_item.id,
        v_qty,
        'piece',
        'reserved'
      );
    END IF;

    -- 9c. Calcul entier XAF de la ligne (aligné sur src/shared/domain.ts :
    --     unit_price_xaf = prix de base du plat, line_total_xaf = (base + options) * quantité)
    v_line_total := (v_menu_item.price_xaf::bigint + v_options_total) * v_qty::bigint;
    IF v_line_total < 0 OR v_line_total > v_max_xaf THEN
      RAISE EXCEPTION 'line_total_overflow: %', v_menu_item.id;
    END IF;

    v_subtotal := v_subtotal + v_line_total;
    IF v_subtotal > v_max_xaf THEN
      RAISE EXCEPTION 'order_subtotal_overflow';
    END IF;

    v_instructions := COALESCE(left(trim(COALESCE(v_item->>'instructions', '')), 500), '');
    v_participant_name := NULLIF(left(trim(COALESCE(v_item->>'participant_name', '')), 80), '');

    INSERT INTO public.order_items (
      order_id,
      menu_item_id,
      name_snapshot,
      unit_price_xaf,
      quantity,
      options_snapshot,
      instructions,
      participant_name,
      line_total_xaf,
      status
    ) VALUES (
      v_order_id,
      v_menu_item.id,
      v_menu_item.name,
      v_menu_item.price_xaf,
      v_qty,
      v_options_snapshot,
      v_instructions,
      v_participant_name,
      v_line_total::integer,
      'active'
    )
    RETURNING id INTO v_order_item_id;
  END LOOP;

  -- 10. Mise à jour finale des totaux entiers XAF de la commande
  UPDATE public.orders
  SET
    subtotal_xaf = v_subtotal::integer,
    total_xaf = v_subtotal::integer
  WHERE id = v_order_id;

  -- 11. Historique initial des statuts
  INSERT INTO public.order_status_history (
    restaurant_id,
    order_id,
    from_status,
    to_status,
    actor,
    reason
  ) VALUES (
    p_restaurant_id,
    v_order_id,
    NULL,
    v_status,
    COALESCE(p_created_by_staff_id::text, v_guest_token, 'guest'),
    CASE
      WHEN v_status = 'accepted' THEN 'Validation automatique à la soumission'
      ELSE 'En attente de validation serveur'
    END
  );

  -- 12. Clôture du panier source si fourni
  IF p_cart_id IS NOT NULL THEN
    UPDATE public.carts
    SET
      status = 'submitted',
      idempotency_key = v_idempotency_key,
      submitted_at = now(),
      version = version + 1
    WHERE id = p_cart_id
      AND restaurant_id = p_restaurant_id
      AND session_id = p_session_id;
  END IF;

  -- 13. Si validation automatique : routage des tickets cuisine par station active
  IF v_status = 'accepted' THEN
    FOR v_station_rec IN
      SELECT DISTINCT mi.kitchen_station_id AS station_id
      FROM public.order_items oi
      JOIN public.menu_items mi ON mi.id = oi.menu_item_id
      JOIN public.kitchen_stations ks
        ON ks.id = mi.kitchen_station_id
       AND ks.restaurant_id = p_restaurant_id
       AND ks.is_active = true
      WHERE oi.order_id = v_order_id
        AND mi.kitchen_station_id IS NOT NULL
      ORDER BY mi.kitchen_station_id
    LOOP
      INSERT INTO public.kitchen_tickets (
        restaurant_id,
        order_id,
        station_id,
        status,
        priority
      ) VALUES (
        p_restaurant_id,
        v_order_id,
        v_station_rec.station_id,
        'accepted',
        0
      )
      RETURNING id INTO v_ticket_id;

      INSERT INTO public.kitchen_ticket_items (ticket_id, order_item_id)
      SELECT v_ticket_id, oi.id
      FROM public.order_items oi
      JOIN public.menu_items mi ON mi.id = oi.menu_item_id
      WHERE oi.order_id = v_order_id
        AND mi.kitchen_station_id = v_station_rec.station_id;
    END LOOP;
  END IF;

  -- 14. Addition centrale unique par session (table_bills) : création + recalcul atomique
  --     Les commandes en pending_validation ne gonflent pas le montant facturable tant qu'elles ne sont pas acceptées.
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

  -- Ajout des lignes facturables de la commande si déjà acceptée
  IF v_status = 'accepted' THEN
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
      v_bill.id,
      oi.id,
      oi.name_snapshot,
      oi.quantity,
      (oi.line_total_xaf / oi.quantity)::integer,
      oi.line_total_xaf
    FROM public.order_items oi
    WHERE oi.order_id = v_order_id;
  END IF;

  -- Recalcul entier XAF strict (taxe arrondie au demi-franc supérieur sans flottant)
  SELECT COALESCE(SUM(o.subtotal_xaf::bigint), 0)
  INTO v_bill_subtotal
  FROM public.orders o
  WHERE o.restaurant_id = p_restaurant_id
    AND o.session_id = p_session_id
    AND o.status NOT IN ('rejected', 'cancelled', 'pending_validation', 'submitted');

  v_bill_tax := ((v_bill_subtotal * v_tax_rate_bps::bigint) + 5000) / 10000;
  v_bill_total := v_bill_subtotal + v_bill_tax;

  IF v_bill_total > v_max_xaf THEN
    RAISE EXCEPTION 'bill_total_overflow';
  END IF;

  -- Total encaissé net : exclut les paiements rejetés/échoués, déduit la table refunds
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
    v_order_id,
    v_order_number,
    v_status,
    v_subtotal::integer,
    false;
END;
$$;

-- Restriction stricte des privilèges d'exécution (backend / service_role uniquement)
REVOKE ALL ON FUNCTION public.create_order_with_stock_reservation(
  uuid, uuid, uuid, text, text, text, jsonb, text, uuid
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.create_order_with_stock_reservation(
  uuid, uuid, uuid, text, text, text, jsonb, text, uuid
) TO service_role;
