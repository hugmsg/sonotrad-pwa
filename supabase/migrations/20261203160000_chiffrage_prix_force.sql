-- 2026-12-03 (demande de Hugo) : prix forcé sur une ligne d'un devis, POUR CE DEVIS SEULEMENT (ex. Électricité : pièces
-- 50 € au tarif, 150 € quand tout le tableau est changé). Les Tarifs ne bougent pas.
-- Lignes envoyées : [{lettre, mo, pc, prix_mo?, prix_piece?}] — prix_mo / prix_piece (nombres) = prix forcés, pris seulement
-- d'un administrateur (p_admin) ; un non-administrateur (qui ne voit pas les prix) garde ceux déjà enregistrés sur le devis.
-- Lignes enregistrées : + force_mo / force_pc (prix différent du tarif) ; montant et totaux aux prix appliqués.

DROP FUNCTION public.chiffrage_enregistrer(jsonb, text);

CREATE OR REPLACE FUNCTION public.chiffrage_enregistrer(p jsonb, p_par text, p_admin boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id      bigint := nullif(p->>'id', '')::bigint;
  v_code    text   := upper(btrim(coalesce(p->>'code_planning', '')));
  v_modele  text   := coalesce(nullif(btrim(p->>'modele'), ''), 'etabli');
  v_old     chiffrages;
  v_forces  jsonb  := '{}'::jsonb;
  v_lignes  jsonb;
  v_mo      numeric(12,2);
  v_pc      numeric(12,2);
  v_ht      numeric(12,2);
  v_tva     numeric(12,2);
  v_taux    numeric(5,2) := 20;
  v_indice  text := '';
  v_num     text;
  v_an      text := to_char(now() AT TIME ZONE 'Europe/Paris', 'YYYY');
  v_n       int;
  v_row     chiffrages;
  v_change  boolean;
BEGIN
  IF v_code !~ '^[A-Z0-9]{4,12}$' THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Code matériel invalide : « ' || v_code || ' »');
  END IF;
  IF v_modele NOT IN ('etabli', 'module', 'container') THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Type de devis inconnu : ' || v_modele);
  END IF;
  IF v_id IS NOT NULL THEN
    SELECT * INTO v_old FROM chiffrages WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'message', 'Devis introuvable'); END IF;
  END IF;

  -- Prix forcés : ceux envoyés par un administrateur ; sinon ceux déjà enregistrés sur le devis
  IF coalesce(p_admin, false) THEN
    SELECT coalesce(jsonb_object_agg(e->>'lettre', jsonb_build_object(
             'mo', CASE WHEN jsonb_typeof(e->'prix_mo') = 'number' AND (e->>'prix_mo')::numeric >= 0 THEN e->'prix_mo' END,
             'pc', CASE WHEN jsonb_typeof(e->'prix_piece') = 'number' AND (e->>'prix_piece')::numeric >= 0 THEN e->'prix_piece' END)), '{}'::jsonb)
      INTO v_forces
      FROM jsonb_array_elements(coalesce(p->'lignes', '[]'::jsonb)) e
     WHERE jsonb_typeof(e->'prix_mo') = 'number' OR jsonb_typeof(e->'prix_piece') = 'number';
  ELSIF v_old.id IS NOT NULL THEN
    SELECT coalesce(jsonb_object_agg(l->>'lettre', jsonb_build_object(
             'mo', CASE WHEN coalesce((l->>'force_mo')::boolean, false) THEN l->'prix_mo' END,
             'pc', CASE WHEN coalesce((l->>'force_pc')::boolean, false) THEN l->'prix_piece' END)), '{}'::jsonb)
      INTO v_forces
      FROM jsonb_array_elements(v_old.lignes) l
     WHERE coalesce((l->>'force_mo')::boolean, false) OR coalesce((l->>'force_pc')::boolean, false);
  END IF;

  -- Lignes cochées, aux prix appliqués (forcé, sinon tarif actuel), dans l'ordre de la grille
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'lettre', x.lettre, 'intitule', x.intitule, 'prix_mo', x.pm, 'prix_piece', x.pp,
           'mo', x.mo AND x.pm > 0, 'pc', x.pc AND x.pp > 0,
           'montant', (CASE WHEN x.mo THEN x.pm ELSE 0 END) + (CASE WHEN x.pc THEN x.pp ELSE 0 END),
           'force_mo', x.pm <> x.gm, 'force_pc', x.pp <> x.gp)
           ORDER BY x.ordre, x.lettre), '[]'::jsonb),
         coalesce(sum(CASE WHEN x.mo THEN x.pm ELSE 0 END), 0),
         coalesce(sum(CASE WHEN x.pc THEN x.pp ELSE 0 END), 0)
    INTO v_lignes, v_mo, v_pc
    FROM (SELECT s.lettre, s.mo, s.pc, f.intitule, f.ordre,
                 round(coalesce(f.mo, 0), 2) AS gm, round(coalesce(f.prix_piece, 0), 2) AS gp,
                 round(coalesce(CASE WHEN jsonb_typeof(v_forces->s.lettre->'mo') = 'number' THEN (v_forces->s.lettre->>'mo')::numeric END, f.mo, 0), 2) AS pm,
                 round(coalesce(CASE WHEN jsonb_typeof(v_forces->s.lettre->'pc') = 'number' THEN (v_forces->s.lettre->>'pc')::numeric END, f.prix_piece, 0), 2) AS pp
            FROM (SELECT btrim(e->>'lettre') AS lettre,
                         coalesce((e->>'mo')::boolean, false) AS mo,
                         coalesce((e->>'pc')::boolean, false) AS pc
                    FROM jsonb_array_elements(coalesce(p->'lignes', '[]'::jsonb)) e) s
            JOIN ot_forfaits f ON f.lettre = s.lettre AND f.type = v_modele) x
   WHERE (x.mo AND x.pm > 0) OR (x.pc AND x.pp > 0);

  v_ht  := v_mo + v_pc;
  IF v_ht <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Aucune opération cochée');
  END IF;
  v_tva := round(v_ht * v_taux / 100, 2);

  IF v_id IS NOT NULL THEN
    IF v_old.statut NOT IN ('brouillon', 'envoye') THEN
      RETURN jsonb_build_object('ok', false, 'message', 'Devis ' || v_old.numero || ' ' || CASE v_old.statut WHEN 'envoye' THEN 'envoyé' WHEN 'commande' THEN 'commandé' WHEN 'refuse' THEN 'refusé' WHEN 'annule' THEN 'annulé' ELSE v_old.statut END || ' : il ne se modifie plus');
    END IF;
    IF upper(v_old.code_planning) <> v_code THEN
      RETURN jsonb_build_object('ok', false, 'message', 'Le matériel d''un devis ne se change pas');
    END IF;
    v_indice := v_old.indice;
    -- Chiffrage changé ? (comparé sans les marques force_mo / force_pc, absentes des devis d'avant le 03/12)
    v_change := (SELECT coalesce(jsonb_agg(l - 'force_mo' - 'force_pc'), '[]'::jsonb) FROM jsonb_array_elements(v_old.lignes) l)
                  <> (SELECT coalesce(jsonb_agg(l - 'force_mo' - 'force_pc'), '[]'::jsonb) FROM jsonb_array_elements(v_lignes) l)
                OR coalesce(v_old.remarque, '') <> coalesce(btrim(p->>'remarque'), '');
    IF v_old.statut = 'envoye' AND v_change THEN
      v_indice := CASE WHEN v_old.indice = '' THEN 'B' ELSE chr(ascii(v_old.indice) + 1) END;
    END IF;
    UPDATE chiffrages SET
        numero_parc   = coalesce(nullif(btrim(p->>'numero_parc'), ''), numero_parc),
        type_materiel = coalesce(nullif(btrim(p->>'type_materiel'), ''), type_materiel),
        agence        = coalesce(nullif(btrim(p->>'agence'), ''), agence),
        remarque      = nullif(btrim(coalesce(p->>'remarque', '')), ''),
        lignes = v_lignes, total_mo = v_mo, total_pieces = v_pc, total_ht = v_ht,
        taux_tva = v_taux, total_tva = v_tva, total_ttc = v_ht + v_tva,
        indice = v_indice,
        statut = CASE WHEN v_indice <> v_old.indice THEN 'brouillon' ELSE v_old.statut END,
        pdf    = CASE WHEN NOT v_change THEN v_old.pdf ELSE NULL END,
        modifie_par = p_par, modifie_le = now()
      WHERE id = v_id RETURNING * INTO v_row;
    RETURN to_jsonb(v_row) || jsonb_build_object('ok', true, 'nouvel_indice', v_indice <> v_old.indice);
  END IF;

  SELECT * INTO v_old FROM chiffrages WHERE upper(code_planning) = v_code AND statut IN ('brouillon', 'envoye') LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', false, 'conflit', true, 'id', v_old.id,
      'message', 'Un devis est déjà en cours pour ' || v_code || ' : ' || v_old.numero);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('chiffrages_numero'));
  SELECT coalesce(max(substring(numero FROM '^DEV-\d{4}-(\d+)$')::int), 0) + 1 INTO v_n
    FROM chiffrages WHERE numero LIKE 'DEV-' || v_an || '-%';
  v_num := 'DEV-' || v_an || '-' || lpad(v_n::text, 3, '0');

  INSERT INTO chiffrages (numero, code_planning, numero_parc, type_materiel, modele, agence, remarque,
                          lignes, total_mo, total_pieces, total_ht, taux_tva, total_tva, total_ttc,
                          cree_par, modifie_par)
  VALUES (v_num, v_code, nullif(btrim(coalesce(p->>'numero_parc', '')), ''),
          nullif(btrim(coalesce(p->>'type_materiel', '')), ''), v_modele,
          nullif(btrim(coalesce(p->>'agence', '')), ''), nullif(btrim(coalesce(p->>'remarque', '')), ''),
          v_lignes, v_mo, v_pc, v_ht, v_taux, v_tva, v_ht + v_tva, p_par, p_par)
  RETURNING * INTO v_row;
  RETURN to_jsonb(v_row) || jsonb_build_object('ok', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.chiffrage_enregistrer(jsonb, text, boolean) FROM PUBLIC, anon, authenticated;
