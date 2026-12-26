-- Migration 008 — Fonctions helper SECURITY DEFINER & Politiques RLS complètes
-- Référence : Cahier des charges §32 & Modèle de Données Complet v1.0 (§10)
-- Principe : search_path figé, EXECUTE restreint, isolation stricte par restaurant_id

CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.platform_admins
    WHERE user_id = auth.uid() AND is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.has_restaurant_access(p_restaurant_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.is_platform_admin()
    OR EXISTS (
      SELECT 1 FROM public.restaurant_memberships
      WHERE restaurant_id = p_restaurant_id
        AND user_id = auth.uid()
        AND is_active = true
    )
    OR EXISTS (
      SELECT 1 FROM public.restaurants r
      JOIN public.organization_memberships om ON om.organization_id = r.organization_id
      WHERE r.id = p_restaurant_id
        AND om.user_id = auth.uid()
        AND om.role = 'owner'
    );
$$;

CREATE OR REPLACE FUNCTION public.has_restaurant_permission(p_restaurant_id UUID, p_permission TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.is_platform_admin()
    OR EXISTS (
      SELECT 1 FROM public.restaurant_memberships
      WHERE restaurant_id = p_restaurant_id
        AND user_id = auth.uid()
        AND is_active = true
        AND (role = 'admin' OR permissions ? p_permission)
    );
$$;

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

REVOKE ALL ON FUNCTION public.is_platform_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_restaurant_member(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.has_restaurant_access(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.has_restaurant_permission(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_restaurant_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_restaurant_access(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_restaurant_permission(UUID, TEXT) TO authenticated;

-- Profils : lecture de son propre profil ou Super Admin
DROP POLICY IF EXISTS profiles_select ON public.profiles;
CREATE POLICY profiles_select ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_platform_admin());

-- Restaurants : membre rattaché, propriétaire d'organisation ou Super Admin
DROP POLICY IF EXISTS restaurants_select ON public.restaurants;
CREATE POLICY restaurants_select ON public.restaurants
  FOR SELECT TO authenticated
  USING (public.has_restaurant_access(id));

DROP POLICY IF EXISTS restaurants_update_admin ON public.restaurants;
CREATE POLICY restaurants_update_admin ON public.restaurants
  FOR UPDATE TO authenticated
  USING (public.is_platform_admin() OR public.has_restaurant_permission(id, 'settings.manage'));

-- Macro logique appliquée à chaque table opérationnelle scopée par restaurant_id
DROP POLICY IF EXISTS settings_tenant ON public.restaurant_settings;
CREATE POLICY settings_tenant ON public.restaurant_settings
  FOR ALL TO authenticated
  USING (public.has_restaurant_access(restaurant_id))
  WITH CHECK (public.has_restaurant_permission(restaurant_id, 'settings.manage'));

DROP POLICY IF EXISTS zones_tenant ON public.dining_zones;
CREATE POLICY zones_tenant ON public.dining_zones
  FOR ALL TO authenticated
  USING (public.has_restaurant_access(restaurant_id))
  WITH CHECK (public.has_restaurant_permission(restaurant_id, 'tables.write'));

DROP POLICY IF EXISTS tables_tenant ON public.restaurant_tables;
CREATE POLICY tables_tenant ON public.restaurant_tables
  FOR ALL TO authenticated
  USING (public.has_restaurant_access(restaurant_id))
  WITH CHECK (public.has_restaurant_permission(restaurant_id, 'tables.write'));

DROP POLICY IF EXISTS qr_tenant ON public.qr_codes;
CREATE POLICY qr_tenant ON public.qr_codes
  FOR ALL TO authenticated
  USING (public.has_restaurant_access(restaurant_id))
  WITH CHECK (public.has_restaurant_permission(restaurant_id, 'qr.manage'));

DROP POLICY IF EXISTS sessions_tenant ON public.table_sessions;
CREATE POLICY sessions_tenant ON public.table_sessions
  FOR ALL TO authenticated
  USING (public.has_restaurant_access(restaurant_id))
  WITH CHECK (public.has_restaurant_access(restaurant_id));

DROP POLICY IF EXISTS assignments_tenant ON public.waiter_assignments;
CREATE POLICY assignments_tenant ON public.waiter_assignments
  FOR ALL TO authenticated
  USING (public.has_restaurant_access(restaurant_id))
  WITH CHECK (public.has_restaurant_permission(restaurant_id, 'staff.manage'));

DROP POLICY IF EXISTS stations_tenant ON public.kitchen_stations;
CREATE POLICY stations_tenant ON public.kitchen_stations
  FOR ALL TO authenticated
  USING (public.has_restaurant_access(restaurant_id))
  WITH CHECK (public.has_restaurant_permission(restaurant_id, 'settings.manage'));

DROP POLICY IF EXISTS categories_tenant ON public.menu_categories;
CREATE POLICY categories_tenant ON public.menu_categories
  FOR ALL TO authenticated
  USING (public.has_restaurant_access(restaurant_id))
  WITH CHECK (public.has_restaurant_permission(restaurant_id, 'menu.write'));

DROP POLICY IF EXISTS items_tenant ON public.menu_items;
CREATE POLICY items_tenant ON public.menu_items
  FOR ALL TO authenticated
  USING (public.has_restaurant_access(restaurant_id))
  WITH CHECK (public.has_restaurant_permission(restaurant_id, 'menu.write'));

DROP POLICY IF EXISTS orders_tenant ON public.orders;
CREATE POLICY orders_tenant ON public.orders
  FOR ALL TO authenticated
  USING (public.has_restaurant_access(restaurant_id))
  WITH CHECK (public.has_restaurant_access(restaurant_id));

DROP POLICY IF EXISTS tickets_tenant ON public.kitchen_tickets;
CREATE POLICY tickets_tenant ON public.kitchen_tickets
  FOR ALL TO authenticated
  USING (public.has_restaurant_access(restaurant_id))
  WITH CHECK (public.has_restaurant_permission(restaurant_id, 'kitchen.manage'));

DROP POLICY IF EXISTS ingredients_tenant ON public.ingredients;
CREATE POLICY ingredients_tenant ON public.ingredients
  FOR ALL TO authenticated
  USING (public.has_restaurant_access(restaurant_id))
  WITH CHECK (public.has_restaurant_permission(restaurant_id, 'stock.adjust'));

DROP POLICY IF EXISTS balances_tenant ON public.inventory_balances;
CREATE POLICY balances_tenant ON public.inventory_balances
  FOR ALL TO authenticated
  USING (public.has_restaurant_access(restaurant_id))
  WITH CHECK (public.has_restaurant_permission(restaurant_id, 'stock.adjust'));

DROP POLICY IF EXISTS bills_tenant ON public.table_bills;
CREATE POLICY bills_tenant ON public.table_bills
  FOR SELECT TO authenticated
  USING (public.has_restaurant_permission(restaurant_id, 'bills.read'));

DROP POLICY IF EXISTS invoices_tenant ON public.invoices;
CREATE POLICY invoices_tenant ON public.invoices
  FOR SELECT TO authenticated
  USING (public.has_restaurant_permission(restaurant_id, 'bills.read'));

DROP POLICY IF EXISTS payments_select ON public.payments;
CREATE POLICY payments_select ON public.payments
  FOR SELECT TO authenticated
  USING (public.has_restaurant_permission(restaurant_id, 'bills.read'));

DROP POLICY IF EXISTS payments_insert ON public.payments;
CREATE POLICY payments_insert ON public.payments
  FOR INSERT TO authenticated
  WITH CHECK (public.has_restaurant_permission(restaurant_id, 'payments.create'));

DROP POLICY IF EXISTS refunds_select ON public.refunds;
CREATE POLICY refunds_select ON public.refunds
  FOR SELECT TO authenticated
  USING (public.has_restaurant_permission(restaurant_id, 'bills.read'));

DROP POLICY IF EXISTS refunds_insert ON public.refunds;
CREATE POLICY refunds_insert ON public.refunds
  FOR INSERT TO authenticated
  WITH CHECK (public.has_restaurant_permission(restaurant_id, 'payments.refund'));

DROP POLICY IF EXISTS closings_tenant ON public.cash_closings;
CREATE POLICY closings_tenant ON public.cash_closings
  FOR ALL TO authenticated
  USING (public.has_restaurant_permission(restaurant_id, 'bills.read'))
  WITH CHECK (public.has_restaurant_permission(restaurant_id, 'cash.close'));

DROP POLICY IF EXISTS audit_select ON public.audit_logs;
CREATE POLICY audit_select ON public.audit_logs
  FOR SELECT TO authenticated
  USING (
    (restaurant_id IS NULL AND public.is_platform_admin())
    OR (restaurant_id IS NOT NULL AND public.has_restaurant_permission(restaurant_id, 'audit.read'))
  );

DROP POLICY IF EXISTS client_requests_tenant ON public.client_requests;
CREATE POLICY client_requests_tenant ON public.client_requests
  FOR ALL TO authenticated
  USING (public.has_restaurant_access(restaurant_id))
  WITH CHECK (public.has_restaurant_access(restaurant_id));

DROP POLICY IF EXISTS notifications_tenant ON public.notifications;
CREATE POLICY notifications_tenant ON public.notifications
  FOR ALL TO authenticated
  USING (public.has_restaurant_access(restaurant_id))
  WITH CHECK (public.has_restaurant_access(restaurant_id));

-- Note : Les mutations sensibles (soumission de commande + réservation atomique de stock,
-- paiement + contrôle de solde, émission de facture / avoir) sont exécutées par
-- fonctions serveur transactionnelles (service_role uniquement côté backend).
