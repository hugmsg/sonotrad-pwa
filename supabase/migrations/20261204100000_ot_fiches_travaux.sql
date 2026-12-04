-- 2026-12-04 (demande de Hugo) : texte « Travaux » (Planning col. G) modifié depuis Production pour un ou plusieurs matériels
-- (action masterfile `planning_travaux`). Le commentaire des fiches OT en cours suit : brouillon, à valider, validée.
-- Fiches envoyées (déjà parties chez LOXAM) et annulées : inchangées. Une fiche validée garde ses documents tels quels
-- jusqu'à « Refaire les documents » : la fonction renvoie leurs n° d'OT pour que la PWA le rappelle.

CREATE OR REPLACE FUNCTION public.ot_fiches_travaux(p_codes text[], p_texte text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_n        integer;
  v_validees jsonb;
BEGIN
  WITH maj AS (
    UPDATE ot_fiches
       SET commentaire = btrim(coalesce(p_texte, '')), modifie_le = now()
     WHERE upper(btrim(code_planning)) IN (SELECT upper(btrim(c)) FROM unnest(p_codes) c)
       AND statut IN ('brouillon', 'a_valider', 'validee')
       AND coalesce(commentaire, '') IS DISTINCT FROM btrim(coalesce(p_texte, ''))
    RETURNING statut, numero_ot, code_planning, documents
  )
  SELECT count(*),
         coalesce(jsonb_agg(jsonb_build_object('code', code_planning, 'numero_ot', numero_ot))
                  FILTER (WHERE statut = 'validee' AND documents IS NOT NULL), '[]'::jsonb)
    INTO v_n, v_validees
    FROM maj;
  RETURN jsonb_build_object('ok', true, 'fiches', v_n, 'validees', v_validees);
END;
$function$;

REVOKE ALL ON FUNCTION public.ot_fiches_travaux(text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ot_fiches_travaux(text[], text) TO service_role;
