-- Stock Pidem (2026-12-21, demande de Hugo : « on a oublié le n° de BL sur une sortie ; et si on se trompe de
-- quantité, on ne peut rien corriger depuis l'historique »).
-- stock_modifier_operation : modifie une opération enregistrée (mêmes mouvements, même date, même type) :
--   - note de l'opération (n° de BL, destination…) : la même pour tous ses mouvements ;
--   - quantité de chaque ligne, ou ligne retirée (au moins une ligne doit rester : sinon « Annuler l'opération »).
-- L'état d'avant est gardé dans stock_mouvements_supprimes ({…, "modification": true}, par = qui).
-- La LV liée à l'opération suit (stock_lv_liens.op_key : la clé de l'opération contient la note).
-- Les poses (note « [Pose CODE] … ») se corrigent depuis la fenêtre 🔧 du module : refusées ici.

CREATE OR REPLACE FUNCTION public.stock_modifier_operation(p_ids bigint[], p_note text, p_lignes jsonb, p_par text,
                                                           p_cle_avant text DEFAULT NULL, p_cle_apres text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_n     integer := coalesce(array_length(p_ids, 1), 0);
  v_type  text;
  v_note  text := btrim(coalesce(p_note, ''));
  v_l     jsonb;
  v_id    bigint;
  v_qte   numeric;
  v_reste integer;
BEGIN
  IF v_n = 0 THEN RETURN jsonb_build_object('ok', false, 'message', 'Aucun mouvement à modifier'); END IF;
  PERFORM 1 FROM stock_mouvements WHERE id = ANY (p_ids) FOR UPDATE;
  IF (SELECT count(*) FROM stock_mouvements WHERE id = ANY (p_ids)) <> (SELECT count(DISTINCT x) FROM unnest(p_ids) x) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Opération déjà annulée ou modifiée : rechargez l''historique');
  END IF;
  IF (SELECT count(DISTINCT type) FROM stock_mouvements WHERE id = ANY (p_ids)) <> 1 THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Mouvements de types différents');
  END IF;
  SELECT type INTO v_type FROM stock_mouvements WHERE id = ANY (p_ids) LIMIT 1;
  IF EXISTS (SELECT 1 FROM stock_mouvements WHERE id = ANY (p_ids) AND note ~ '^\[Pose ') OR v_note ~ '^\[Pose ' THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Une pose se corrige depuis la fenêtre 🔧 du module');
  END IF;

  -- Contrôle des lignes : chaque id de l'opération une fois, quantité valable ou « retirer »
  IF jsonb_typeof(p_lignes) <> 'array' THEN RETURN jsonb_build_object('ok', false, 'message', 'Lignes manquantes'); END IF;
  FOR v_l IN SELECT * FROM jsonb_array_elements(p_lignes) LOOP
    v_id := (v_l->>'id')::bigint;
    IF NOT (v_id = ANY (p_ids)) THEN RETURN jsonb_build_object('ok', false, 'message', 'Ligne hors de l''opération'); END IF;
    IF coalesce((v_l->>'retirer')::boolean, false) THEN CONTINUE; END IF;
    v_qte := _stock_nombre(v_l->'qty');
    IF v_qte IS NULL OR (v_type <> 'inventaire' AND v_qte <= 0) OR v_qte < 0 THEN
      RETURN jsonb_build_object('ok', false, 'message', 'Quantité invalide (' || coalesce(v_l->>'qty', 'vide') || ')');
    END IF;
  END LOOP;
  SELECT count(*) INTO v_reste FROM unnest(p_ids) x
   WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_lignes) l
                      WHERE (l->>'id')::bigint = x AND coalesce((l->>'retirer')::boolean, false));
  IF v_reste = 0 THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Toutes les lignes retirées : utilisez « Annuler l''opération »');
  END IF;

  -- État d'avant gardé
  INSERT INTO stock_mouvements_supprimes (mouvement, supprime_par)
  SELECT to_jsonb(m) || jsonb_build_object('modification', true), btrim(coalesce(p_par, ''))
    FROM stock_mouvements m WHERE m.id = ANY (p_ids) ORDER BY m.id;

  -- Lignes retirées, quantités, note
  DELETE FROM stock_mouvements m
   USING jsonb_array_elements(p_lignes) l
   WHERE m.id = (l->>'id')::bigint AND coalesce((l->>'retirer')::boolean, false) AND m.id = ANY (p_ids);
  UPDATE stock_mouvements m SET quantite = _stock_nombre(l->'qty')
    FROM jsonb_array_elements(p_lignes) l
   WHERE m.id = (l->>'id')::bigint AND NOT coalesce((l->>'retirer')::boolean, false) AND m.id = ANY (p_ids)
     AND l ? 'qty';
  UPDATE stock_mouvements SET note = v_note WHERE id = ANY (p_ids);

  -- La LV liée suit la nouvelle clé de l'opération
  IF coalesce(p_cle_avant, '') <> '' AND coalesce(p_cle_apres, '') <> '' AND p_cle_avant <> p_cle_apres THEN
    UPDATE stock_lv_liens SET op_key = p_cle_apres
     WHERE op_key = p_cle_avant AND NOT EXISTS (SELECT 1 FROM stock_lv_liens WHERE op_key = p_cle_apres);
  END IF;

  RETURN jsonb_build_object('ok', true,
    'mouvements', (SELECT coalesce(jsonb_agg(_stock_mouvement_json(m) ORDER BY m.id), '[]'::jsonb)
                     FROM stock_mouvements m WHERE m.id = ANY (p_ids)));
END;
$function$;

REVOKE ALL ON FUNCTION public.stock_modifier_operation(bigint[], text, jsonb, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stock_modifier_operation(bigint[], text, jsonb, text, text, text) TO service_role;
