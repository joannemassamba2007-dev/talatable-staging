# Architecture Technique — TalaTable (V2)

Références : *Cahier des charges v1.0* (24/12/2026), *Modèle de Données Complet v1.0* (25/12/2026) et *Document Stratégique de Refonte V2* (24/12/2026).

## 1. Principes directeurs

- **Cloud-first multi-restaurant** : chaque donnée opérationnelle est strictement rattachée à un `restaurant_id`.
- **Source de vérité serveur** : le navigateur ne calcule jamais un montant faisant autorité. Prix, options, disponibilités, taxes configurées (`tax_rate_bps`), soldes et permissions sont systématiquement revalidés côté backend.
- **Montants entiers `XAF`** : aucun flottant pour la finance (`1500 XAF = 1500`).
- **Instantanés figés** : toute ligne de commande (`order_items`) et toute facture (`invoices`) fige nom, prix unitaire, options et instructions au moment de l'émission.
- **Idempotence & atomicité** : toute soumission de commande utilise une clé `idempotencyKey` unique et s'exécute dans une transaction sérialisée (`withTransaction`) réservant les stocks et créant tickets + addition centrale ensemble.
- **Notifications persistées** : le flux temps réel (SSE `/api/events`) accélère l'affichage mais ne remplace jamais la table `notifications` en base.

## 2. Flux opérationnel unifié

```
QR aléatoire révocable
  → Restaurant actif & Table autorisée
  → Session de table + Jeton invité temporaire (sans compte obligatoire)
  → Panier individuel OU Table Connect (panier partagé avec auteurs)
  → OU Saisie manuelle par le Serveur (/orders/staff)
  → Moteur central de commande (revalidation prix/options/stock + idempotence)
  → Mode validation auto ou manuel
  → Tickets cuisine routés par station (Grill, Cuisine chaude, Bar, Desserts)
  → Service & demandes clients (eau, couverts, addition, aide)
  → Addition centrale UNIQUE par session (table_bills)
  → Paiements multiples (Espèces / Mobile Money manuel déclaré → vérifié / rejeté)
  → Facture immuable / Avoir (credit_note) / Remboursement lié
  → Clôture de caisse avec justification obligatoire en cas d'écart
```

## 3. Séparation des couches

- `src/shared/types.ts` — Contrat métier partagé frontend/backend.
- `src/shared/domain.ts` — Règles pures testées (`node:test`) : machines à états, calcul XAF entier, `computeTaxXaf`, `planStockReservation`, `validateNewPayment`, `computeRestaurantReadiness`, `createSlidingWindowLimiter`.
- `src/server/` — Persistance atomique (`store.ts`), données de démonstration (`seed.ts`), authentification bcrypt (`auth.ts`).
- `server.ts` — API REST Express + limitation de débit + RBAC + isolation multi-tenant + SSE scopé.
- `supabase/migrations/001` à `009` — Schéma PostgreSQL complet avec RLS activé dès la création.
- `src/components/guest/` — Parcours mobile client & Table Connect.
- `src/components/staff/` — Espace Serveur (+ saisie POS), Écran Cuisine KDS (groupé par station), Caisse, Admin (+ assistant de configuration 8 points & heures de pointe) et Super Admin (+ tests négatifs de sécurité).

## 4. Mode local hybride (préparation uniquement)

Conformément à la décision V2 (§27), le lancement est **cloud-first**. Le mode hors-ligne complet n'est **pas** promis en MVP. La préparation architecturale repose sur :
- identifiants uniques d'événements et clés d'idempotence ;
- persistance des notifications pour reprise après reconnexion ;
- bannière de déconnexion/rechargement côté KDS.
