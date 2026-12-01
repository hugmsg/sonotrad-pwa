-- Type de fiche choisi à la création (2026-12-01) : module | container | etabli.
-- La PWA demande le type (proposé d'après le modèle du Planning) et l'envoie dans p_module->>'modele' ;
-- vide ou inconnu (ancienne PWA) = déduit du modèle comme avant, ETABLI en plus.
-- La bascule après coup (ot_fiche_modele, action ot_modele) n'est plus proposée par la PWA : une erreur
-- se corrige en annulant la fiche puis en la recréant (une fiche annulée n'est jamais rouverte).
-- Fiche établi : aucune ligne d'office (le chiffrage se fait avec les forfaits ET-…).

ALTER TABLE public.ot_fiches DROP CONSTRAINT ot_fiches_modele_check;
ALTER TABLE public.ot_fiches ADD CONSTRAINT ot_fiches_modele_check
  CHECK ((modele = ANY (ARRAY['module'::text, 'container'::text, 'etabli'::text])));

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
    RETURN _ot_fiche_json(v_id) || jsonb_build_object('ok', true, 'existante', true);
  END IF;

  INSERT INTO ot_fiches (code_planning, numero_module, agence, type_module, commentaire, saisi_par, modele)
  VALUES (v_code, btrim(coalesce(p_module->>'numero_module', '')), btrim(coalesce(p_module->>'agence', '')),
          v_type, btrim(coalesce(p_module->>'commentaire', '')), btrim(coalesce(p_par, '')), v_modele)
  RETURNING id INTO v_id;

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

  RETURN _ot_fiche_json(v_id) || jsonb_build_object('ok', true, 'existante', false);
END;
$function$;

CREATE OR REPLACE FUNCTION public._ot_fiche_office(p_fiche bigint, p_modele text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_base integer;
BEGIN
  SELECT coalesce(max(ordre), 0) INTO v_base FROM ot_lignes WHERE fiche_id = p_fiche;
  IF p_modele = 'container' THEN
    INSERT INTO ot_lignes (fiche_id, ordre, bloc, ref, libelle, quantite, unite, origine)
    SELECT p_fiche, v_base + o.n, 'pieces', o.ref, coalesce(f.intitule, r.description, o.ref), o.q, 'u', 'office'
      FROM (VALUES (1, 'L', 1), (2, 'P', 1), (3, '600', 2)) AS o(n, ref, q)
      LEFT JOIN ot_forfaits f ON f.lettre = o.ref
      LEFT JOIN ot_references r ON r.ref = o.ref
     WHERE NOT EXISTS (SELECT 1 FROM ot_lignes l WHERE l.fiche_id = p_fiche AND l.ref = o.ref);
  ELSIF p_modele = 'module' THEN
    INSERT INTO ot_lignes (fiche_id, ordre, bloc, ref, libelle, quantite, unite, origine)
    SELECT p_fiche, v_base + o.n, 'diverses', o.ref, coalesce(f.intitule, r.description, o.ref), 1, 'u', 'office'
      FROM (VALUES (1, 'E'), (2, 'SON-0074'), (3, 'SON-0072')) AS o(n, ref)
      LEFT JOIN ot_forfaits f ON f.lettre = o.ref
      LEFT JOIN ot_references r ON r.ref = o.ref
     WHERE NOT EXISTS (SELECT 1 FROM ot_lignes l WHERE l.fiche_id = p_fiche AND l.ref = o.ref);
    -- Temps passé fréquents, prêts à remplir (sans quantité)
    INSERT INTO ot_lignes (fiche_id, ordre, bloc, ref, libelle, quantite, unite, origine)
    SELECT p_fiche, v_base + o.n, 'travaux', o.ref, o.lib, NULL, o.unite, 'atelier'
      FROM (VALUES (4, 'SON-0101', 'Enlever silicone et goudron supplémentaire', 'min'),
                   (5, 'SON-0102', 'Coupe panneaux', 'h')) AS o(n, ref, lib, unite)
     WHERE NOT EXISTS (SELECT 1 FROM ot_lignes l WHERE l.fiche_id = p_fiche AND l.ref = o.ref);
  END IF;
  -- etabli : rien d'office.
END;
$function$;
