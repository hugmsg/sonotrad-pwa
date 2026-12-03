-- 2026-12-03 (décision de Hugo) : colle de sol 106 (pot de 20 kg) — la consommation dépend du poseur ; quand un pot
-- est vide, l'atelier le met dans l'OT du module en cours : il sort 1 pot du stock à la validation.
-- ot_references.coef_stock 106 : 0,5 → 1 (avant : ½ pot sorti par ligne / forfait).

UPDATE public.ot_references SET coef_stock = 1 WHERE ref = '106';
