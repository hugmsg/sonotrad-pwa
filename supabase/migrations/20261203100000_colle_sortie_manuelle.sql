-- 2026-12-03 (décision de Hugo) : colle de sol 106 (pot de 20 kg) — la consommation dépend du poseur ; un pot est
-- sorti du stock À LA MAIN quand il est vide (🔧 sur le module en cours, ou sortie Stock), jamais d'office par la fiche OT.
-- ot_references.coef_stock = 0 (avant : 0,5 = ½ pot par forfait sol C / D). La colle reste dans les forfaits (prix).
-- Une réf. à coefficient 0 est IGNORÉE par la sortie de stock des fiches (ot_fiche_stock : ni sortie, ni « correction
-- (trop sorti) » qui remettrait en stock un pot noté à la main) et par la remise en stock à l'annulation (ot_fiche_stock_net).

-- 0 autorisé = « sortie à la main » (avant : coef_stock > 0)
ALTER TABLE public.ot_references DROP CONSTRAINT ot_references_coef_stock_check;
ALTER TABLE public.ot_references ADD CONSTRAINT ot_references_coef_stock_check CHECK ((coef_stock >= (0)::numeric));

UPDATE public.ot_references SET coef_stock = 0 WHERE ref = '106';

CREATE OR REPLACE FUNCTION public.ot_fiche_stock(p_id bigint, p_par text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_f       ot_fiches;
  v_prefixe text;
  v_note    text;
  v_sorties jsonb;
  v_entrees jsonb;
  v_r1      jsonb;
  v_r2      jsonb;
BEGIN
  SELECT * INTO v_f FROM ot_fiches WHERE id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'message', 'Fiche introuvable'); END IF;
  IF v_f.statut = 'annulee' THEN RETURN jsonb_build_object('ok', false, 'message', 'Fiche annulée'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('ot_stock:' || v_f.code_planning));
  v_prefixe := '[Pose ' || v_f.code_planning || ']';
  v_note := v_prefixe || ' ' || coalesce(nullif(btrim(concat_ws(' ', v_f.type_module, v_f.numero_module)), ''), v_f.code_planning)
            || ' · fiche OT ' || coalesce(v_f.numero_ot, 'n° ' || v_f.id);

  WITH cible AS (SELECT * FROM _ot_stock_cible(p_id)),
  deja AS (
    SELECT m.ref, sum(CASE m.type WHEN 'sortie' THEN m.quantite WHEN 'entrée' THEN -m.quantite ELSE 0 END) AS q
      FROM stock_mouvements m
     WHERE left(m.note, length(v_prefixe)) = v_prefixe
     GROUP BY m.ref
  ), ecart AS (
    SELECT coalesce(c.ref, d.ref) AS ref, round(coalesce(c.quantite, 0) - coalesce(d.q, 0), 3) AS e
      FROM cible c FULL JOIN deja d ON d.ref = c.ref
     -- Réf. sorties à la main (coefficient 0, ex. colle 106) : hors calcul
     WHERE coalesce((SELECT r.coef_stock FROM ot_references r WHERE r.ref = coalesce(c.ref, d.ref)), 1) <> 0
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('ref', ref, 'qty', e) ORDER BY ref) FILTER (WHERE e > 0), '[]'::jsonb),
         coalesce(jsonb_agg(jsonb_build_object('ref', ref, 'qty', -e) ORDER BY ref) FILTER (WHERE e < 0), '[]'::jsonb)
    INTO v_sorties, v_entrees
    FROM ecart;

  IF jsonb_array_length(v_sorties) > 0 THEN
    v_r1 := stock_ajouter('sortie', p_par, v_note, v_sorties);
    IF (v_r1->>'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'Sortie de stock impossible : %', v_r1->>'message'; END IF;
  END IF;
  IF jsonb_array_length(v_entrees) > 0 THEN
    v_r2 := stock_ajouter('entrée', p_par, v_note || ' · correction (trop sorti)', v_entrees);
    IF (v_r2->>'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'Retour en stock impossible : %', v_r2->>'message'; END IF;
  END IF;
  UPDATE ot_fiches SET stock_le = now() WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'sorties', v_sorties, 'entrees', v_entrees);
END;
$function$;

CREATE OR REPLACE FUNCTION public.ot_fiche_stock_net(p_id bigint, p_rendre boolean, p_par text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_f       ot_fiches;
  v_prefixe text;
  v_pieces  jsonb;
  v_r       jsonb;
BEGIN
  SELECT * INTO v_f FROM ot_fiches WHERE id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'message', 'Fiche introuvable'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('ot_stock:' || v_f.code_planning));
  v_prefixe := '[Pose ' || v_f.code_planning || ']';

  SELECT coalesce(jsonb_agg(jsonb_build_object('ref', s.ref, 'qty', s.q, 'description', coalesce(a.description, '')) ORDER BY s.ref), '[]'::jsonb)
    INTO v_pieces
    FROM (SELECT m.ref, round(sum(CASE m.type WHEN 'sortie' THEN m.quantite WHEN 'entrée' THEN -m.quantite ELSE 0 END), 3) AS q
            FROM stock_mouvements m
           WHERE left(m.note, length(v_prefixe)) = v_prefixe
           GROUP BY m.ref) s
    LEFT JOIN stock_articles a ON a.ref = s.ref
   WHERE s.q > 0
     -- Réf. sorties à la main quand elles sont vides (coefficient 0, ex. colle 106) : consommées, jamais remises
     AND coalesce((SELECT r.coef_stock FROM ot_references r WHERE r.ref = s.ref), 1) <> 0;

  IF NOT coalesce(p_rendre, false) THEN
    RETURN jsonb_build_object('ok', true, 'pieces', v_pieces);
  END IF;
  IF v_f.statut <> 'annulee' THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Remise en stock seulement pour une fiche annulée');
  END IF;
  IF jsonb_array_length(v_pieces) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'pieces', v_pieces, 'rendu', false);
  END IF;
  v_r := stock_ajouter('entrée', p_par,
           v_prefixe || ' ' || coalesce(nullif(btrim(concat_ws(' ', v_f.type_module, v_f.numero_module)), ''), v_f.code_planning)
             || ' · annulation de la fiche OT ' || coalesce(v_f.numero_ot, 'n° ' || v_f.id),
           (SELECT jsonb_agg(jsonb_build_object('ref', p->>'ref', 'qty', (p->>'qty')::numeric)) FROM jsonb_array_elements(v_pieces) p));
  IF (v_r->>'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'Retour en stock impossible : %', v_r->>'message'; END IF;
  RETURN jsonb_build_object('ok', true, 'pieces', v_pieces, 'rendu', true);
END;
$function$;
