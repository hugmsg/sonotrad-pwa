-- 2026-12-02 (demande de Hugo) : à l'annulation d'une fiche OT, on peut remettre en stock ce qui a été sorti pour le
-- module (case décochée par défaut, admins seulement : les pièces peuvent être restées montées — mauvais type de fiche
-- recréée, module vendu…). Pièces sorties = solde des mouvements dont la note commence par « [Pose CODE] » (poses 🔧 et
-- sorties de fiche comprises, entrées de correction déduites), comme ot_fiche_stock.
-- La remise est une entrée « [Pose CODE] … · annulation de la fiche OT … » : une fiche recréée ensuite ne ressort que
-- ce qu'il faut (ot_fiche_stock calcule toujours la différence).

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
   WHERE s.q > 0;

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

REVOKE ALL ON FUNCTION public.ot_fiche_stock_net(bigint, boolean, text) FROM PUBLIC, anon, authenticated;
