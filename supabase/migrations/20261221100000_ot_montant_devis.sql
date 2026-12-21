-- Chiffrage phase 2 (2026-12-21, décidé avec Hugo) : fiche OT d'un module / container accepté sur devis.
-- Le montant de l'OT = total du devis accepté (chiffrages.statut 'commande'), sauf « montant modifié » par un
-- administrateur (montant + raison obligatoire, gardés avec le nom et la date). Les lignes de l'atelier restent
-- saisies comme avant (stock, suivi) ; leur total est renvoyé « pour information » (totaux.calcule).
-- Documents (masterfile) : les lignes du devis, comme pour les établis (option A).

ALTER TABLE public.ot_fiches ADD COLUMN IF NOT EXISTS montant_force jsonb;
COMMENT ON COLUMN public.ot_fiches.montant_force IS
  'Montant de l''OT modifié à la main (fiche module/container sur devis accepté) : {montant, raison, par, le, devis}';

-- Devis ACCEPTÉ (commandé) le plus récent d'un module / container
CREATE OR REPLACE FUNCTION public._ot_module_devis(p_code text)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT c.id FROM chiffrages c
   WHERE upper(btrim(c.code_planning)) = upper(btrim(p_code)) AND c.statut = 'commande' AND c.modele <> 'etabli'
   ORDER BY c.id DESC
   LIMIT 1;
$function$;

-- Totaux : branche « devis accepté » pour les modules / containers
CREATE OR REPLACE FUNCTION public._ot_totaux(p_fiche bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH e AS (
    SELECT c.total_ht,
           (SELECT coalesce(sum(CASE WHEN jsonb_typeof(a->'montant') = 'number' THEN (a->>'montant')::numeric ELSE 0 END), 0)
              FROM jsonb_array_elements(coalesce(f.etabli->'ajouts', '[]'::jsonb)) a) AS ajouts
      FROM ot_fiches f JOIN chiffrages c ON c.id = f.chiffrage_id
     WHERE f.id = p_fiche AND f.modele = 'etabli'
  ), dv AS (
    SELECT c.id, c.numero || CASE WHEN c.indice <> '' THEN '-' || c.indice ELSE '' END AS numero, c.total_ht, c.statut_le,
           f.montant_force
      FROM ot_fiches f JOIN chiffrages c ON c.id = f.chiffrage_id
     WHERE f.id = p_fiche AND f.modele <> 'etabli' AND c.statut = 'commande'
  ), s AS (
    SELECT coalesce(sum(mo_ligne), 0) AS mo, coalesce(sum(piece_ligne), 0) AS pieces
      FROM _ot_lignes_calcul(p_fiche)
  ), m AS (
    SELECT s.*, CASE WHEN s.pieces > 0
                     THEN round((s.pieces + 0.5) * _ot_parametre('majoration_pieces') / 0.5) * 0.5
                     ELSE 0 END AS mo_pieces
      FROM s
  )
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM e)
    THEN (SELECT jsonb_build_object('mo_lignes', round(e.total_ht, 2), 'somme_pieces', 0, 'mo_pieces', 0,
                                    'total', round(e.total_ht, 2), 'etabli', true, 'ajouts_info', round(e.ajouts, 2)) FROM e)
    WHEN EXISTS (SELECT 1 FROM dv)
    THEN (SELECT jsonb_build_object('mo_lignes', round(m.mo, 2), 'somme_pieces', round(m.pieces, 2), 'mo_pieces', m.mo_pieces,
                                    'calcule', round(m.mo + m.mo_pieces, 2),
                                    'total', round(coalesce((dv.montant_force->>'montant')::numeric, dv.total_ht), 2),
                                    'source', CASE WHEN dv.montant_force IS NOT NULL THEN 'modifie' ELSE 'devis' END,
                                    'devis', jsonb_build_object('id', dv.id, 'numero', dv.numero, 'total_ht', round(dv.total_ht, 2),
                                                                'accepte_le', _stock_iso(dv.statut_le)),
                                    'force', dv.montant_force)
            FROM m, dv)
    ELSE (SELECT jsonb_build_object('mo_lignes', round(m.mo, 2), 'somme_pieces', round(m.pieces, 2),
                                    'mo_pieces', m.mo_pieces, 'total', round(m.mo + m.mo_pieces, 2)) FROM m)
  END;
$function$;

-- Fiche JSON : + montant_force
CREATE OR REPLACE FUNCTION public._ot_fiche_json(p_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'id', f.id, 'code_planning', f.code_planning, 'numero_module', f.numero_module,
    'agence', f.agence, 'type_module', f.type_module, 'commentaire', f.commentaire,
    'numero_ot', f.numero_ot, 'statut', f.statut, 'notes', f.notes, 'total_ht', f.total_ht,
    'modele', f.modele,
    'saisi_par', f.saisi_par, 'cree_le', _stock_iso(f.cree_le), 'modifie_le', _stock_iso(f.modifie_le),
    'version', _stock_iso(f.modifie_le),
    'valide_par', f.valide_par, 'valide_le', _stock_iso(f.valide_le), 'envoye_le', _stock_iso(f.envoye_le),
    'stock_le', _stock_iso(f.stock_le),
    'documents', f.documents,
    'totaux', _ot_totaux(f.id),
    'lignes', coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM _ot_lignes_calcul(f.id) c), '[]'::jsonb),
    'chiffrage_id', f.chiffrage_id,
    'etabli', f.etabli,
    'montant_force', f.montant_force,
    'devis', (SELECT jsonb_build_object('id', c.id, 'numero', c.numero || CASE WHEN c.indice <> '' THEN '-' || c.indice ELSE '' END,
                                        'statut', c.statut, 'commande_ref', c.commande_ref, 'total_ht', c.total_ht,
                                        'remarque', c.remarque, 'lignes', c.lignes)
                FROM chiffrages c WHERE c.id = f.chiffrage_id))
    FROM ot_fiches f WHERE f.id = p_id;
$function$;

-- Ouverture : une fiche module / container se rattache au devis accepté (à la création, ou à la réouverture si
-- le devis a été accepté depuis)
CREATE OR REPLACE FUNCTION public.ot_fiche_ouvrir(p_code text, p_module jsonb, p_par text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_code   text := upper(btrim(coalesce(p_code, '')));
  v_type   text := btrim(coalesce(p_module->>'type_module', ''));
  v_choix  text := lower(btrim(coalesce(p_module->>'modele', '')));
  v_modele text := CASE
    WHEN v_choix IN ('module', 'container', 'etabli') THEN v_choix
    WHEN v_type ~* '^LC' THEN 'container'
    WHEN v_type ~* 'ETABLI' THEN 'etabli'
    ELSE 'module' END;
  v_id     bigint;
  v_devis  bigint;
BEGIN
  IF v_code = '' THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Code planning manquant');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('ot_fiche:' || v_code));

  -- Fiche existante : rouverte telle quelle (le type choisi est ignoré).
  SELECT id INTO v_id FROM ot_fiches
   WHERE code_planning = v_code AND statut IN ('brouillon', 'a_valider', 'validee', 'envoyee')
   ORDER BY (statut = 'envoyee'), cree_le DESC LIMIT 1;
  IF v_id IS NOT NULL THEN
    -- Fiche établi encore sans devis (ouverte avant le chiffrage) : rattachée maintenant si un devis existe
    UPDATE ot_fiches SET chiffrage_id = _ot_etabli_devis(v_code),
                         etabli = coalesce(etabli, '{"faits": {}, "ajouts": []}'::jsonb), modifie_le = clock_timestamp()
     WHERE id = v_id AND modele = 'etabli' AND chiffrage_id IS NULL AND statut IN ('brouillon', 'a_valider')
       AND _ot_etabli_devis(v_code) IS NOT NULL;
    -- Fiche module / container ouverte avant l'acceptation du devis (2026-12-21)
    UPDATE ot_fiches SET chiffrage_id = _ot_module_devis(v_code), modifie_le = clock_timestamp()
     WHERE id = v_id AND modele <> 'etabli' AND chiffrage_id IS NULL AND statut IN ('brouillon', 'a_valider')
       AND _ot_module_devis(v_code) IS NOT NULL;
    RETURN _ot_fiche_json(v_id) || jsonb_build_object('ok', true, 'existante', true);
  END IF;

  IF v_modele = 'etabli' THEN
    v_devis := _ot_etabli_devis(v_code);
  ELSE
    v_devis := _ot_module_devis(v_code);
  END IF;

  INSERT INTO ot_fiches (code_planning, numero_module, agence, type_module, commentaire, saisi_par, modele, chiffrage_id, etabli)
  VALUES (v_code, btrim(coalesce(p_module->>'numero_module', '')), btrim(coalesce(p_module->>'agence', '')),
          v_type, btrim(coalesce(p_module->>'commentaire', '')), btrim(coalesce(p_par, '')), v_modele,
          v_devis, CASE WHEN v_modele = 'etabli' THEN '{"faits": {}, "ajouts": []}'::jsonb END)
  RETURNING id INTO v_id;

  IF v_modele <> 'etabli' THEN
    -- Poses 🔧 déjà enregistrées dans le stock pour ce code planning.
    INSERT INTO ot_lignes (fiche_id, ordre, bloc, ref, libelle, quantite, unite, origine)
    SELECT v_id, (row_number() OVER (ORDER BY min(m.date), m.ref))::integer, 'pieces', m.ref,
           coalesce(nullif(max(r.description), ''), nullif(max(a.description), ''), m.ref),
           sum(m.quantite), 'u', 'atelier'
      FROM stock_mouvements m
      LEFT JOIN ot_references r ON r.ref = m.ref
      LEFT JOIN stock_articles a ON a.ref = m.ref
     WHERE m.type = 'sortie' AND m.note ~ ('^\[Pose ' || v_code || '\]')
     GROUP BY m.ref
    HAVING sum(m.quantite) > 0;

    -- Lignes d'office du modèle (le bureau retire ce qui ne s'applique pas) ; poses converties en forfaits (container).
    PERFORM _ot_fiche_office(v_id, v_modele);
    IF v_modele = 'container' THEN
      PERFORM _ot_container_convertir(v_id);
    END IF;
  END IF;

  RETURN _ot_fiche_json(v_id) || jsonb_build_object('ok', true, 'existante', false);
END;
$function$;

-- Devis accepté : la fiche module / container déjà ouverte (brouillon / à valider) s'y rattache
CREATE OR REPLACE FUNCTION public.chiffrage_statut(p_id bigint, p_statut text, p_par text, p_motif text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v chiffrages;
BEGIN
  SELECT * INTO v FROM chiffrages WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'message', 'Devis introuvable'); END IF;
  IF NOT (
       (p_statut = 'envoye'   AND v.statut IN ('brouillon', 'envoye'))
    OR (p_statut = 'commande' AND v.statut IN ('brouillon', 'envoye'))
    OR (p_statut = 'refuse'   AND v.statut = 'envoye')
    OR (p_statut = 'annule'   AND v.statut IN ('brouillon', 'envoye'))
  ) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Devis ' || v.numero || ' ' || CASE v.statut WHEN 'envoye' THEN 'envoyé' WHEN 'commande' THEN 'commandé' WHEN 'refuse' THEN 'refusé' WHEN 'annule' THEN 'annulé' ELSE v.statut END || ' : passage à « ' || CASE p_statut WHEN 'envoye' THEN 'envoyé' WHEN 'commande' THEN 'commandé' WHEN 'refuse' THEN 'refusé' WHEN 'annule' THEN 'annulé' ELSE p_statut END || ' » impossible');
  END IF;
  IF p_statut = 'envoye' AND v.pdf IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Devis ' || v.numero || ' sans PDF : l''enregistrer d''abord');
  END IF;
  IF p_statut = 'envoye' THEN
    UPDATE chiffrages SET statut = 'envoye', envoye_par = p_par, envoye_le = now() WHERE id = p_id RETURNING * INTO v;
  ELSE
    UPDATE chiffrages SET statut = p_statut, statut_par = p_par, statut_le = now(),
                          motif = nullif(btrim(coalesce(p_motif, '')), '')
     WHERE id = p_id RETURNING * INTO v;
  END IF;
  IF p_statut = 'commande' AND v.modele <> 'etabli' THEN
    UPDATE ot_fiches SET chiffrage_id = v.id, modifie_le = clock_timestamp()
     WHERE upper(btrim(code_planning)) = upper(btrim(v.code_planning)) AND modele <> 'etabli'
       AND chiffrage_id IS NULL AND statut IN ('brouillon', 'a_valider');
  END IF;
  RETURN to_jsonb(v) || jsonb_build_object('ok', true);
END;
$function$;

-- Modifier le montant de l'OT (admins, fiche brouillon / à valider sur devis accepté).
-- p_montant NULL = revenir au montant du devis. Raison obligatoire pour un montant modifié.
CREATE OR REPLACE FUNCTION public.ot_fiche_montant(p_id bigint, p_montant numeric, p_raison text, p_par text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_f     ot_fiches;
  v_total numeric;
  v_raison text := btrim(coalesce(p_raison, ''));
BEGIN
  SELECT * INTO v_f FROM ot_fiches WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'message', 'Fiche introuvable'); END IF;
  IF v_f.statut NOT IN ('brouillon', 'a_valider') THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Montant modifiable seulement avant la validation (repasser la fiche « à valider »)');
  END IF;
  SELECT c.total_ht INTO v_total FROM chiffrages c
   WHERE c.id = v_f.chiffrage_id AND c.statut = 'commande' AND v_f.modele <> 'etabli';
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Pas de devis accepté pour cette fiche');
  END IF;
  IF p_montant IS NULL THEN
    UPDATE ot_fiches SET montant_force = NULL, modifie_le = clock_timestamp() WHERE id = p_id;
  ELSE
    IF p_montant < 0 THEN RETURN jsonb_build_object('ok', false, 'message', 'Montant négatif'); END IF;
    IF v_raison = '' THEN RETURN jsonb_build_object('ok', false, 'message', 'Raison obligatoire'); END IF;
    UPDATE ot_fiches
       SET montant_force = jsonb_build_object('montant', round(p_montant, 2), 'raison', v_raison,
                                              'par', btrim(coalesce(p_par, '')), 'le', _stock_iso(now()),
                                              'devis', round(v_total, 2)),
           modifie_le = clock_timestamp()
     WHERE id = p_id;
  END IF;
  RETURN _ot_fiche_json(p_id) || jsonb_build_object('ok', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.ot_fiche_montant(bigint, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ot_fiche_montant(bigint, numeric, text, text) TO service_role;
REVOKE ALL ON FUNCTION public._ot_module_devis(text) FROM PUBLIC, anon, authenticated;

-- Liste : origine du montant (Production, colonne Montant)
CREATE OR REPLACE FUNCTION public.ot_fiches_liste(p_statuts text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', f.id, 'code_planning', f.code_planning, 'numero_module', f.numero_module,
      'agence', f.agence, 'type_module', f.type_module, 'numero_ot', f.numero_ot, 'statut', f.statut,
      'commentaire', f.commentaire, 'modele', f.modele,
      'total_ht', coalesce(f.total_ht, (_ot_totaux(f.id)->>'total')::numeric),
      'saisi_par', f.saisi_par, 'cree_le', _stock_iso(f.cree_le), 'modifie_le', _stock_iso(f.modifie_le),
      'valide_le', _stock_iso(f.valide_le), 'envoye_le', _stock_iso(f.envoye_le),
      'stock_le', _stock_iso(f.stock_le),
      'documents', f.documents,
      'nb_lignes', (SELECT count(*) FROM ot_lignes l WHERE l.fiche_id = f.id AND coalesce(l.quantite, 0) > 0),
      'montant_devis', CASE WHEN f.modele <> 'etabli' AND f.chiffrage_id IS NOT NULL THEN
        (SELECT jsonb_build_object('numero', c.numero || CASE WHEN c.indice <> '' THEN '-' || c.indice ELSE '' END,
                                   'total_ht', c.total_ht, 'force', f.montant_force)
           FROM chiffrages c WHERE c.id = f.chiffrage_id AND c.statut = 'commande') END)
      ORDER BY f.modifie_le DESC, f.id DESC), '[]'::jsonb)
    FROM ot_fiches f
   WHERE CASE WHEN coalesce(array_length(p_statuts, 1), 0) = 0 THEN f.statut <> 'annulee'
              ELSE f.statut = ANY (p_statuts) END;
$function$;
