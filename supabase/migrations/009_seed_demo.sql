-- Migration 009 — Données de démonstration (2 organisations, 3 restaurants, allergènes de base)
-- À exécuter UNIQUEMENT sur un environnement de développement ou de test (jamais en production).

INSERT INTO public.allergens (code, label) VALUES
  ('arachide', 'Arachide'),
  ('poisson', 'Poisson'),
  ('crustaces', 'Crustacés'),
  ('gluten', 'Gluten'),
  ('lactose', 'Lactose'),
  ('oeuf', 'Œuf'),
  ('soja', 'Soja'),
  ('sesame', 'Sésame')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.organizations (id, name, slug, status) VALUES
  ('10000000-0000-4000-8000-000000000001', 'Groupe Brazza Hospitalité', 'groupe-brazza', 'active'),
  ('10000000-0000-4000-8000-000000000002', 'Collection Océan Kouilou', 'ocean-kouilou', 'active')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.restaurants (id, organization_id, name, slug, city, address, phone, currency, status) VALUES
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Le Brazza Grill', 'le-brazza-grill', 'Brazzaville', 'Avenue Amilcar Cabral, Centre-ville', '+242 06 510 22 10', 'XAF', 'active'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'Terrazza Poto-Poto', 'terrazza-poto-poto', 'Brazzaville', 'Rue Mbochi, Poto-Poto', '+242 06 520 88 45', 'XAF', 'active'),
  ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', 'Saveurs de Pointe-Noire', 'saveurs-pointe-noire', 'Pointe-Noire', 'Boulevard du Général de Gaulle, Côte Sauvage', '+242 05 712 40 09', 'XAF', 'pending')
ON CONFLICT (organization_id, slug) DO NOTHING;

-- tax_rate_bps = 0 par défaut (aucune taxe inventée avant validation fiscale locale)
INSERT INTO public.restaurant_settings (restaurant_id, order_validation_mode, session_open_mode, allow_shared_cart, default_currency, tax_rate_bps, invoice_prefix, invoice_next_number) VALUES
  ('20000000-0000-4000-8000-000000000001', 'auto', 'auto_on_order', true, 'XAF', 0, 'BRZ', 2),
  ('20000000-0000-4000-8000-000000000002', 'manual', 'auto_on_order', true, 'XAF', 0, 'TRZ', 1),
  ('20000000-0000-4000-8000-000000000003', 'auto', 'waiter_only', false, 'XAF', 0, 'SPN', 1)
ON CONFLICT (restaurant_id) DO NOTHING;
