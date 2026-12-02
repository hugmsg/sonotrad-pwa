-- 2026-12-02 (demande de Hugo, circuit décidé le 01/12) : fiche OT ÉTABLI, rattachée à son devis (table chiffrages).
-- Les lignes de la fiche SONT les lignes du devis (figées) : l'atelier confirme chacune « fait » ou « non réalisé »
-- (une ligne non réalisée reste comptée), ajoute au besoin des lignes « pour information » (libellé + montant, hors total).
-- Montant de l'OT = montant chiffré (total HT du devis), quoi qu'il arrive (pour le moment).
-- Stockage : ot_fiches.chiffrage_id + ot_fiches.etabli = {"faits": {"ET-DEM": true|false, …}, "ajouts": [{"libelle", "montant"}]} ;
-- aucune ligne ot_lignes, aucune sortie de stock. Documents : format OT actuel (masterfile, ot_documents.js).
-- La fiche est ouverte par ot_fiche_ouvrir (modèle « etabli ») : à l'enregistrement de la commande (masterfile), depuis
-- Chiffrage, ou depuis la 🔧 de Production ; le devis lié = celui du code (commandé d'abord, sinon envoyé, sinon brouillon).

ALTER TABLE public.ot_fiches ADD COLUMN chiffrage_id bigint REFERENCES public.chiffrages(id);
ALTER TABLE public.ot_fiches ADD COLUMN etabli jsonb;

-- Devis à rattacher à une fiche établi
CREATE OR REPLACE FUNCTION public._ot_etabli_devis(p_code text)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT c.id FROM chiffrages c
   WHERE upper(btrim(c.code_planning)) = upper(btrim(p_code)) AND c.statut IN ('commande', 'envoye', 'brouillon')
   ORDER BY (c.statut = 'commande') DESC, (c.statut = 'envoye') DESC, c.id DESC
   LIMIT 1;
$function$;

-- Totaux : fiche établi = montant du devis (ajouts pour information à part)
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
  ), s AS (
    SELECT coalesce(sum(mo_ligne), 0) AS mo, coalesce(sum(piece_ligne), 0) AS pieces
      FROM _ot_lignes_calcul(p_fiche)
  ), m AS (
    SELECT s.*, CASE WHEN s.pieces > 0
                     THEN round((s.pieces + 0.5) * _ot_parametre('majoration_pieces') / 0.5) * 0.5
                     ELSE 0 END AS mo_pieces
      FROM s
  )
  SELECT CASE WHEN EXISTS (SELECT 1 FROM e)
    THEN (SELECT jsonb_build_object('mo_lignes', round(e.total_ht, 2), 'somme_pieces', 0, 'mo_pieces', 0,
                                    'total', round(e.total_ht, 2), 'etabli', true, 'ajouts_info', round(e.ajouts, 2)) FROM e)
    ELSE (SELECT jsonb_build_object('mo_lignes', round(m.mo, 2), 'somme_pieces', round(m.pieces, 2),
                                    'mo_pieces', m.mo_pieces, 'total', round(m.mo + m.mo_pieces, 2)) FROM m)
  END;
$function$;

-- JSON d'une fiche : + chiffrage_id, etabli, devis (numéro, état, commande, total, lignes figées)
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
    'devis', (SELECT jsonb_build_object('id', c.id, 'numero', c.numero || CASE WHEN c.indice <> '' THEN '-' || c.indice ELSE '' END,
                                        'statut', c.statut, 'commande_ref', c.commande_ref, 'total_ht', c.total_ht,
                                        'remarque', c.remarque, 'lignes', c.lignes)
                FROM chiffrages c WHERE c.id = f.chiffrage_id))
    FROM ot_fiches f WHERE f.id = p_id;
$function$;

-- Ouverture : comme avant ; une fiche établi est rattachée à son devis (à la création, ou à la réouverture si elle n'en a pas)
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
    RETURN _ot_fiche_json(v_id) || jsonb_build_object('ok', true, 'existante', true);
  END IF;

  IF v_modele = 'etabli' THEN
    v_devis := _ot_etabli_devis(v_code);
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

-- Enregistrement d'une fiche établi : confirmations (fait / non réalisé) et ajouts pour information
CREATE OR REPLACE FUNCTION public.ot_fiche_etabli(p_id bigint, p_etabli jsonb, p_notes text, p_par text, p_version text, p_admin boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_f      ot_fiches;
  v_faits  jsonb;
  v_ajouts jsonb;
BEGIN
  SELECT * INTO v_f FROM ot_fiches WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'message', 'Fiche introuvable'); END IF;
  IF v_f.modele <> 'etabli' THEN RETURN jsonb_build_object('ok', false, 'message', 'Ce n''est pas une fiche établi'); END IF;
  IF _stock_iso(v_f.modifie_le) IS DISTINCT FROM p_version THEN
    RETURN jsonb_build_object('ok', false, 'conflit', true, 'message', 'La fiche a été modifiée par ailleurs : rechargez-la');
  END IF;
  IF NOT (v_f.statut = 'brouillon' OR (v_f.statut = 'a_valider' AND p_admin)) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Fiche non modifiable (' || v_f.statut || ')');
  END IF;

  -- Confirmations : seulement les lettres du devis, valeurs true / false (absente = à confirmer)
  SELECT coalesce(jsonb_object_agg(l->>'lettre', (p_etabli->'faits'->>(l->>'lettre'))::boolean), '{}'::jsonb) INTO v_faits
    FROM chiffrages c, jsonb_array_elements(c.lignes) l
   WHERE c.id = v_f.chiffrage_id AND jsonb_typeof(p_etabli->'faits'->(l->>'lettre')) = 'boolean';
  -- Ajouts : libellé obligatoire, montant ≥ 0 ou vide ; 40 au plus. Le montant est fixé par un administrateur : un
  -- non-administrateur (qui ne le voit pas) garde celui déjà saisi pour le même libellé.
  SELECT coalesce(jsonb_agg(jsonb_build_object('libelle', left(btrim(a->>'libelle'), 200),
                                               'montant', CASE
                                                 WHEN NOT p_admin THEN (SELECT o->'montant' FROM jsonb_array_elements(coalesce(v_f.etabli->'ajouts', '[]'::jsonb)) o
                                                                         WHERE o->>'libelle' = left(btrim(a->>'libelle'), 200) LIMIT 1)
                                                 WHEN jsonb_typeof(a->'montant') = 'number' AND (a->>'montant')::numeric >= 0
                                                   THEN to_jsonb(round((a->>'montant')::numeric, 2)) END) ORDER BY n), '[]'::jsonb) INTO v_ajouts
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_etabli->'ajouts') = 'array' THEN p_etabli->'ajouts' ELSE '[]'::jsonb END)
         WITH ORDINALITY AS t(a, n)
   WHERE btrim(coalesce(a->>'libelle', '')) <> '' AND n <= 40;

  UPDATE ot_fiches
     SET etabli = jsonb_build_object('faits', v_faits, 'ajouts', v_ajouts),
         notes = coalesce(p_notes, notes), modifie_le = clock_timestamp(),
         saisi_par = CASE WHEN saisi_par = '' THEN btrim(coalesce(p_par, '')) ELSE saisi_par END
   WHERE id = p_id;
  RETURN _ot_fiche_json(p_id) || jsonb_build_object('ok', true);
END;
$function$;

-- Changement d'état : une fiche établi se valide sans lignes ot_lignes, mais avec un devis et toutes ses lignes confirmées
CREATE OR REPLACE FUNCTION public.ot_fiche_statut(p_id bigint, p_statut text, p_par text, p_admin boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_f      ot_fiches;
  v_de     text;
  v_jour   text;
  v_n      integer;
  v_stock  jsonb;
  v_reste  integer;
BEGIN
  SELECT * INTO v_f FROM ot_fiches WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Fiche introuvable');
  END IF;
  v_de := v_f.statut;

  IF NOT ((v_de = 'brouillon' AND p_statut = 'a_valider')
       OR (v_de = 'a_valider' AND p_statut = 'brouillon')
       OR (p_admin AND v_de = 'a_valider' AND p_statut = 'validee')
       OR (p_admin AND v_de = 'validee' AND p_statut IN ('a_valider', 'envoyee'))
       OR (p_admin AND v_de <> 'envoyee' AND v_de <> 'annulee' AND p_statut = 'annulee')) THEN
    RETURN jsonb_build_object('ok', false, 'message',
                              'Passage impossible : ' || v_de || ' → ' || coalesce(p_statut, '?'));
  END IF;

  IF p_statut = 'validee' THEN
    IF v_f.modele = 'etabli' THEN
      IF v_f.chiffrage_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'message', 'Fiche établi sans devis : faire le chiffrage d''abord');
      END IF;
      SELECT count(*) INTO v_reste
        FROM chiffrages c, jsonb_array_elements(c.lignes) l
       WHERE c.id = v_f.chiffrage_id AND jsonb_typeof(v_f.etabli->'faits'->(l->>'lettre')) IS DISTINCT FROM 'boolean';
      IF v_reste > 0 THEN
        RETURN jsonb_build_object('ok', false, 'message', v_reste || ' ligne(s) chiffrée(s) à confirmer (fait / non réalisé)');
      END IF;
    ELSE
      IF NOT EXISTS (SELECT 1 FROM ot_lignes WHERE fiche_id = p_id AND coalesce(quantite, 0) > 0) THEN
        RETURN jsonb_build_object('ok', false, 'message', 'Aucune ligne avec quantité');
      END IF;
      UPDATE ot_lignes l SET mo_unitaire = c.mo_unitaire, prix_piece_unitaire = c.prix_piece_unitaire
        FROM _ot_lignes_calcul(p_id) c WHERE c.id = l.id;
    END IF;
    IF v_f.numero_ot IS NULL OR (v_f.numero_ot LIKE 'ESSAI-%' AND _ot_parametre('essai') <> 1) THEN
      PERFORM pg_advisory_xact_lock(hashtext('ot_numero'));
      v_jour := to_char(now() AT TIME ZONE 'Europe/Paris', 'YYMMDD');
      IF _ot_parametre('essai') = 1 THEN
        SELECT coalesce(max(substring(numero_ot FROM '-([0-9]{4})$')::integer), 0) + 1 INTO v_n
          FROM ot_fiches WHERE numero_ot LIKE 'ESSAI-' || left(v_jour, 2) || '____-____';
        v_f.numero_ot := 'ESSAI-' || v_jour || '-' || lpad(v_n::text, 4, '0');
      ELSE
        v_f.numero_ot := v_jour || '-' || lpad(_ot_prochain_numero()::text, 4, '0');
      END IF;
    END IF;
    UPDATE ot_fiches
       SET statut = 'validee', numero_ot = v_f.numero_ot, total_ht = (_ot_totaux(p_id)->>'total')::numeric,
           valide_par = btrim(coalesce(p_par, '')), valide_le = now(), modifie_le = clock_timestamp()
     WHERE id = p_id;
    IF _ot_parametre('essai') <> 1 AND v_f.modele <> 'etabli' THEN
      v_stock := ot_fiche_stock(p_id, p_par);
    END IF;
  ELSIF v_de = 'validee' AND p_statut = 'a_valider' THEN
    UPDATE ot_lignes SET mo_unitaire = NULL, prix_piece_unitaire = NULL WHERE fiche_id = p_id;
    UPDATE ot_fiches SET statut = 'a_valider', total_ht = NULL, valide_par = NULL, valide_le = NULL,
                         modifie_le = clock_timestamp()
     WHERE id = p_id;
  ELSE
    UPDATE ot_fiches
       SET statut = p_statut, modifie_le = clock_timestamp(),
           envoye_le = CASE WHEN p_statut = 'envoyee' THEN now() ELSE envoye_le END
     WHERE id = p_id;
  END IF;
  RETURN _ot_fiche_json(p_id) || jsonb_build_object('ok', true)
         || CASE WHEN v_stock IS NOT NULL THEN jsonb_build_object('stock', v_stock) ELSE '{}'::jsonb END;
END;
$function$;

REVOKE ALL ON FUNCTION public._ot_etabli_devis(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ot_fiche_etabli(bigint, jsonb, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
