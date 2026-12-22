-- Statistiques (22/12, Hugo : « pas de travaux, pas d'OT, donc pas de facture ») : TOUT « Pas d'OT » sort des
-- « terminés », quel que soit le motif (STOCK CRM, départ sans travaux… en plus de vente / ferraillage / épave).
CREATE OR REPLACE FUNCTION public._stats_vente_destruction(p_motif text, p_detail text, p_chantier text, p_travaux text, p_ot boolean)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(p_motif, '') <> ''
      OR ch ~ '(RITCHIE|\mRBSA\M|\mBCBJ\M|\mDRCB\M)'
      OR (NOT coalesce(p_ot, false) AND (tr LIKE '%VENTE%' OR ch ~ '^0?102\M'))
  FROM (SELECT upper(coalesce(p_chantier, '')) AS ch, upper(coalesce(p_travaux, '')) AS tr) x;
$function$;
