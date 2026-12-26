# Matrice des Permissions — TalaTable (V2)

Principe du **moindre privilège** : un rôle fournit un profil de départ ; les permissions granulaires sont systématiquement vérifiées côté serveur (et par les politiques RLS en migration `008_rls_policies.sql`).

| Permission | Super Admin | Propriétaire | Admin rest. | Gérant | Serveur | Cuisine | Caissier |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `platform.manage` | ✅ | — | — | — | — | — | — |
| `orders.read` | ✅ (audit) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `orders.create` (POS table) | — | — | — | — | ✅ | — | — |
| `orders.validate` | — | ✅ | ✅ | ✅ | ✅ | — | — |
| `orders.cancel` | — | ✅ | ✅ | ✅ | — | — | — |
| `kitchen.read` | — | ✅ | ✅ | ✅ | — | ✅ | — |
| `kitchen.manage` | — | — | ✅ | — | — | ✅ | — |
| `menu.read` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| `menu.write` | — | ✅ | ✅ | ✅ | — | — | — |
| `menu.price` | — | ✅ | ✅ | — | — | — | — |
| `tables.read` | ✅ | ✅ | ✅ | ✅ | ✅ | — | ✅ |
| `tables.write` | — | ✅ | ✅ | ✅ | — | — | — |
| `qr.manage` | — | ✅ | ✅ | ✅ | — | — | — |
| `requests.manage` | — | ✅ | ✅ | ✅ | ✅ | — | — |
| `stock.read` | ✅ | ✅ | ✅ | ✅ | — | — | — |
| `stock.adjust` | — | ✅ | ✅ | ✅ | — | — | — |
| `bills.read` | ✅ (audit) | ✅ | ✅ | ✅ | ✅ | — | ✅ |
| `payments.create` | — | ✅ | ✅ | ✅ | — | — | ✅ |
| `payments.refund` (et avoirs) | — | ✅ | ✅ | — | — | — | ✅ |
| `cash.close` | — | ✅ | ✅ | — | — | — | ✅ |
| `reports.read` | ✅ | ✅ | ✅ | ✅ | — | — | ✅ |
| `reports.export` | — | ✅ | ✅ | ✅ | — | — | — |
| `staff.manage` (et affectations) | — | ✅ | ✅ | — | — | — | — |
| `settings.manage` | — | ✅ | ✅ | — | — | — | — |
| `audit.read` | ✅ | ✅ | ✅ | ✅ | — | — | — |

## Isolation multi-tenant
- **Client invité** : limité par jeton temporaire à une unique `tableSessionId` (jamais aux sessions précédentes ou suivantes, ni à une autre table).
- **Employé** : limité aux `restaurantIds` explicitement rattachés à son compte. Toute tentative d'accès à un autre établissement est refusée côté serveur (HTTP `403`).
- **Super Admin** : supervision globale des restaurants ; chaque activation, suspension ou consultation sensible est journalisée.
