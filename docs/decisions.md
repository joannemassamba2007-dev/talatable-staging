# Décisions Produit & Décisions Ouvertes — TalaTable (V2)

Référence : *Document Stratégique de Refonte V2* (§03, §31, §32, §40 & §42).

## 1. Décisions confirmées (actives dans le code)

- **Devise de lancement** : `XAF`, stockée strictement en entier (`INTEGER`).
- **Client invité sans compte obligatoire** : jeton temporaire limité à la session de table.
- **Table Connect** : panier individuel et panier partagé coexistent, respectent `allowSharedCart`, distinguent l'auteur de chaque ligne et alimentent la même addition centrale.
- **Addition centrale unique par session** : les commandes client QR, Table Connect et serveur (`/orders/staff`) convergent vers la même `table_bill`.
- **Mode de validation configurable** : `auto` ou `manual` par restaurant.
- **Paiements MVP** : espèces et Mobile Money **manuel** avec états distincts explicites : **Déclaré (à vérifier)**, **Vérifié**, **Rejeté**. Aucune confirmation automatique opérateur simulée.
- **Stocks deux niveaux** : produits finis et ingrédients/recettes avec réservation transactionnelle anti-survente.
- **QR codes sécurisés** : jetons aléatoires longs, révocables et remplaçables ; jamais de numéro de table prévisible.
- **Anti-invention fiscale/commerciale** : `taxRateBps = 0` par défaut ; aucun abonnement, aucune commission et aucun frais caché inventé.
- **Améliorations V2+ intégrées** : re-commande rapide « +1 tournée » depuis le suivi de session, micro-demande typée `spice_sauce` (Piment / Sauce), upsell discret (boisson/accompagnement), vue Cuisine **Passe / Expédition** agrégeant les tickets par commande avec codes d'urgence couleur+texte limités aux tickets actifs, répartition **indicative** par participant Table Connect en caisse (addition centrale unique préservée), durée moyenne de session (`avgSessionDurationMin`) en pilotage, durcissement SQL (`010_v2_plus_hardening.sql`), RPC transactionnelle de commande/stock durcie (`011_create_order_rpc.sql`), recalcul automatique de `table_bills` + RPC `validate_or_refuse_order` (`012_recompute_bill_and_validate_order_rpc.sql`) et suite automatisée Gate Pilote (7/7).

## 2. Éléments abandonnés / exclus (à ne pas réintroduire)

- Compte client obligatoire pour commander à table.
- QR code fondé sur un simple identifiant de table prévisible.
- Additions séparées entre commandes client et commandes serveur.
- Promesse d'un mode hors-ligne complet en MVP.
- Marketplace publique, livraison avancée, fidélité complexe ou facturation SaaS imposée avant décision.

## 3. Décisions encore ouvertes (explicitement non tranchées)

| Sujet | Statut | Action attendue avant commercialisation |
|---|---|---|
| Modèle économique (abonnement, frais, commission) | **Ouvert** | Valider la tarification commerciale avant toute activation. |
| Fiscalité & mentions obligatoires (Congo) | **Ouvert** | Vérifier taux (`taxRateBps`) et mentions légales auprès d'un conseil fiscal local. |
| Numérotation des factures | **Ouvert** | Choisir entre séquence continue annuelle ou mensuelle/par établissement. |
| Moment exact de consommation stock | **Paramétrable** | Actuellement configurable (`accepted` / `in_preparation` / `served`) ; à figer après pilote. |
| Politique de partage d'addition entre convives | **Ouvert** | Actuellement paiements multiples sur l'addition centrale ; répartition par article reportée après pilote. |
| Intégrations API Mobile Money (MTN / Airtel) | **Reporté** | Vérifier disponibilité API locale et conditions contractuelles. |
| Politique de pourboire et langues additionnelles | **Ouvert** | À valider après observation terrain du pilote. |
| Serveur local hybride | **Reporté** | À étudier après mesure de la fiabilité Wi-Fi/4G sur le restaurant pilote. |
