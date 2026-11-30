-- Ordres d'expédition : « Mettre à jour l'ordre enregistré avec ce PDF » (2026-11-30).
-- Quand LOXAM renvoie un ordre au même n° (annule et remplace, renvoi), la nouvelle version est reportée sur l'ordre
-- existant (sans l'annuler : la LV déjà faite n'est pas touchée). expedition_modifier accepte donc aussi le PDF.
CREATE OR REPLACE FUNCTION public.expedition_modifier(p_id bigint, p jsonb, p_par text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_avant expeditions_loxam;
  v_row   expeditions_loxam;
  v_mods  jsonb := public._expedition_modules(p->'modules');
BEGIN
  SELECT * INTO v_avant FROM expeditions_loxam WHERE id = p_id AND statut <> 'annulee' FOR UPDATE;
  IF v_avant.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'message', 'Commande introuvable ou annulée'); END IF;
  IF jsonb_array_length(v_mods) = 0 THEN RETURN jsonb_build_object('ok', false, 'message', 'Aucun module'); END IF;
  UPDATE expeditions_loxam
     SET agence = nullif(btrim(p->>'agence'), ''),
         destination = nullif(btrim(p->>'destination'), ''),
         adresse = nullif(btrim(p->>'adresse'), ''),
         a_partir_du = nullif(p->>'a_partir_du', '')::date,
         date_commande = coalesce(nullif(p->>'date_commande', '')::date, date_commande),
         bt = nullif(btrim(p->>'bt'), ''),
         modules = v_mods,
         pdf = CASE WHEN jsonb_typeof(p->'pdf') = 'object' AND p->'pdf' ? 'id' THEN p->'pdf' ELSE pdf END,
         source = CASE WHEN jsonb_typeof(p->'pdf') = 'object' AND nullif(btrim(p->>'source'), '') IS NOT NULL THEN btrim(p->>'source') ELSE source END,
         modifie_par = nullif(btrim(p_par), ''), modifie_le = now()
   WHERE id = p_id
  RETURNING * INTO v_row;
  RETURN jsonb_build_object('ok', true, 'avant', to_jsonb(v_avant), 'expedition', to_jsonb(v_row));
END;
$function$;

REVOKE ALL ON FUNCTION public.expedition_modifier(bigint, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expedition_modifier(bigint, jsonb, text) TO service_role;
