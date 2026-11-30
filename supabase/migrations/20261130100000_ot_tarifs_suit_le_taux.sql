-- Tarifs des fiches d'opérations : « Au temps » fusionne dans « Suit le taux » (mode base) — décision de Hugo du 2026-11-30.
-- On saisit le PRIX au taux actuel ; il suit les changements de taux (base à 35 €/h gardée en coulisse) ;
-- le temps de pose reste pour information (comparaison €/h réel), il n'entre plus dans le calcul.
-- Aucun prix ne change : pour toutes les réf. au temps, mo_base = ceil(temps × 35 ÷ 60) (vérifié le 30/11),
-- et la formule du mode base (mo_base × taux ÷ 35, arrondie au 0,50 sup.) donne exactement la même MO, aujourd'hui
-- comme aux prochaines hausses. Le mode 'temps' reste accepté par la base (anciennes photos, sécurité) mais n'est plus proposé.

-- 1. Photo de la grille avant le changement (Tarifs › Historique).
SELECT _ot_photo_tarifs('Hugo (migration)', 'Avant la fusion « Au temps » → « Suit le taux » (aucun prix ne change)');

-- 2. Les réf. au temps passent en « Suit le taux », temps et base gardés.
UPDATE ot_references SET mode = 'base', modifie_le = now() WHERE mode = 'temps';

-- 3. Contrôle : aucune MO ne doit bouger, sinon tout est annulé.
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM ot_references
   WHERE mode = 'base' AND mo IS DISTINCT FROM
         _ot_mo_calculee('base', temps_min, mo_base, _ot_parametre('taux_horaire'), _ot_parametre('taux_base'));
  IF n > 0 THEN RAISE EXCEPTION 'Fusion annulée : % réf. changeraient de prix', n; END IF;
END $$;

-- 4. ot_tarif_modifier : pour une réf. « Suit le taux », on peut envoyer le PRIX (mo) au taux actuel,
--    la base en est déduite exactement (comme les forfaits). Le reste est inchangé.
CREATE OR REPLACE FUNCTION public.ot_tarif_modifier(p_type text, p_cle text, p_valeurs jsonb, p_par text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cle   text := btrim(coalesce(p_cle, ''));
  v       jsonb := coalesce(p_valeurs, '{}'::jsonb);
  v_avant jsonb;
  v_apres jsonb;
  v_n     integer := 0;
  v_photo bigint;
BEGIN
  IF v_cle = '' THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Clé manquante');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(v) e
              WHERE e.key IN ('mo', 'mo_base', 'temps_min', 'prix_piece', 'mo_plafond', 'valeur')
                AND (jsonb_typeof(e.value) NOT IN ('number', 'null')
                     OR (jsonb_typeof(e.value) = 'number' AND (e.value #>> '{}')::numeric < 0))) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Montant invalide');
  END IF;
  IF v ? 'mode' AND jsonb_typeof(v->'mode') <> 'null'
     AND v->>'mode' NOT IN ('temps', 'base', 'heure', 'minute', 'impose') THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Mode inconnu');
  END IF;

  IF p_type = 'reference' THEN
    SELECT to_jsonb(r) INTO v_avant FROM ot_references r WHERE r.ref = v_cle;
    INSERT INTO ot_references (ref, description)
    VALUES (v_cle, coalesce(v->>'description', (SELECT description FROM stock_articles WHERE ref = v_cle), ''))
    ON CONFLICT (ref) DO NOTHING;
    UPDATE ot_references SET
      description = CASE WHEN v ? 'description' THEN btrim(coalesce(v->>'description', '')) ELSE description END,
      categorie   = CASE WHEN v ? 'categorie' THEN btrim(coalesce(v->>'categorie', '')) ELSE categorie END,
      unite       = CASE WHEN v ? 'unite' THEN coalesce(nullif(btrim(v->>'unite'), ''), 'unité') ELSE unite END,
      mode        = CASE WHEN v ? 'mode' THEN v->>'mode' ELSE mode END,
      temps_min   = CASE WHEN v ? 'temps_min' THEN (v->>'temps_min')::numeric ELSE temps_min END,
      -- « Suit le taux » : prix saisi au taux actuel → base déduite (2026-11-30)
      mo_base     = CASE WHEN v ? 'mo_base' THEN (v->>'mo_base')::numeric
                         WHEN v ? 'mo' AND (CASE WHEN v ? 'mode' THEN v->>'mode' ELSE mode END) = 'base'
                           THEN (v->>'mo')::numeric * _ot_parametre('taux_base') / _ot_parametre('taux_horaire')
                         ELSE mo_base END,
      mo          = CASE WHEN v ? 'mo' THEN (v->>'mo')::numeric ELSE mo END,
      prix_piece  = CASE WHEN v ? 'prix_piece' THEN (v->>'prix_piece')::numeric ELSE prix_piece END,
      mo_plafond  = CASE WHEN v ? 'mo_plafond' THEN (v->>'mo_plafond')::numeric ELSE mo_plafond END,
      modifie_le  = now()
     WHERE ref = v_cle;
    -- Cohérence du mode choisi : ce qu'il faut pour calculer, sinon refus (tout est annulé).
    IF EXISTS (SELECT 1 FROM ot_references WHERE ref = v_cle AND (
         (mode = 'temps' AND NOT coalesce(temps_min, 0) > 0) OR
         (mode = 'base'  AND mo_base IS NULL) OR
         (mode = 'impose' AND mo IS NULL))) THEN
      RAISE EXCEPTION USING MESSAGE = 'Mode incomplet : indiquez le prix';
    END IF;
    UPDATE ot_references SET
      mo_base = CASE WHEN mode = 'temps' THEN ceil(temps_min * _ot_parametre('taux_base') / 60) ELSE mo_base END,
      mo = CASE WHEN mode IN ('temps', 'base', 'heure', 'minute')
                THEN _ot_mo_calculee(mode, temps_min, mo_base, _ot_parametre('taux_horaire'), _ot_parametre('taux_base'))
                WHEN mode IS NULL THEN NULL ELSE mo END
     WHERE ref = v_cle;
    SELECT to_jsonb(r) INTO v_apres FROM ot_references r WHERE r.ref = v_cle;
  ELSIF p_type = 'forfait' THEN
    SELECT to_jsonb(f) INTO v_avant FROM ot_forfaits f WHERE f.lettre = v_cle;
    IF v_avant IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'message', 'Forfait inconnu : ' || v_cle);
    END IF;
    UPDATE ot_forfaits SET
      intitule   = CASE WHEN v ? 'intitule' AND btrim(coalesce(v->>'intitule', '')) <> '' THEN btrim(v->>'intitule') ELSE intitule END,
      mo_base    = CASE WHEN v ? 'mo' THEN coalesce((v->>'mo')::numeric, 0) * _ot_parametre('taux_base') / _ot_parametre('taux_horaire')
                        WHEN v ? 'mo_base' THEN coalesce((v->>'mo_base')::numeric, 0) ELSE mo_base END,
      prix_piece = CASE WHEN v ? 'prix_piece' THEN coalesce((v->>'prix_piece')::numeric, 0) ELSE prix_piece END,
      modifie_le = now()
     WHERE lettre = v_cle;
    UPDATE ot_forfaits SET mo = _ot_arrondi_sup(mo_base * _ot_parametre('taux_horaire') / _ot_parametre('taux_base'))
     WHERE lettre = v_cle;
    SELECT to_jsonb(f) INTO v_apres FROM ot_forfaits f WHERE f.lettre = v_cle;
  ELSIF p_type = 'parametre' THEN
    SELECT to_jsonb(p) INTO v_avant FROM ot_parametres p WHERE p.cle = v_cle;
    IF v_avant IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'message', 'Paramètre inconnu : ' || v_cle);
    END IF;
    IF jsonb_typeof(v->'valeur') <> 'number' OR (v->>'valeur')::numeric <= 0 THEN
      RETURN jsonb_build_object('ok', false, 'message', 'Valeur invalide');
    END IF;
    IF v_cle IN ('taux_horaire', 'taux_base') THEN
      v_photo := _ot_photo_tarifs(p_par, 'Avant le passage du ' || CASE v_cle WHEN 'taux_horaire' THEN 'taux horaire' ELSE 'taux de base' END
                 || ' de ' || (v_avant->>'valeur') || ' à ' || (v->>'valeur') || ' €/h');
    END IF;
    UPDATE ot_parametres SET valeur = (v->>'valeur')::numeric WHERE cle = v_cle;
    IF v_cle IN ('taux_horaire', 'taux_base') THEN
      v_n := _ot_recalculer_tarifs();
    END IF;
    SELECT to_jsonb(p) INTO v_apres FROM ot_parametres p WHERE p.cle = v_cle;
    v_apres := v_apres || jsonb_build_object('tarifs_recalcules', v_n, 'photo', v_photo);
  ELSE
    RETURN jsonb_build_object('ok', false, 'message', 'Type inconnu : ' || coalesce(p_type, '?'));
  END IF;

  INSERT INTO ot_tarifs_journal (par, type, cle, avant, apres)
  VALUES (btrim(coalesce(p_par, '')), p_type, v_cle, v_avant, v_apres);
  RETURN jsonb_build_object('ok', true, 'avant', v_avant, 'apres', v_apres, 'recalcules', v_n);
EXCEPTION WHEN raise_exception THEN
  RETURN jsonb_build_object('ok', false, 'message', SQLERRM);
END;
$function$;

REVOKE ALL ON FUNCTION public.ot_tarif_modifier(text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ot_tarif_modifier(text, text, jsonb, text) TO service_role;
