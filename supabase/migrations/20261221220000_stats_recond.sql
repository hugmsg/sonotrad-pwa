-- Statistiques du reconditionnement (2026-12-21, carte réservée à Hugo) : OT de toutes les années (comme l'Excel),
-- production de l'année par famille / modèle (matériels terminés = date de fin J du Planning, lue dans le miroir),
-- en-cours estimé (matériels sur le parc par étape + partis avec OT sans facture).

-- Famille d'un modèle du Planning (colonne F). 6020 / 6021 = modules sanitaires (Hugo, 21/12).
CREATE OR REPLACE FUNCTION public._stats_famille(p_modele text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN m = '' THEN 'Autres'
    WHEN m LIKE '%ETABLI%' THEN 'Établis'
    WHEN m ~ '^(LC ?[0-9]|CONTAINER)' THEN 'Containers'
    WHEN m ~ '(SANITAIRE|^WC|^602[01])' THEN 'Sanitaires'
    WHEN m ~ '(BATIX|MODULOX|ISOLOX|ECOLOX|SOLFAB|SOFRANEL|MONOBLOC)' THEN 'Modules'
    ELSE 'Autres' END
  FROM (SELECT upper(btrim(coalesce(p_modele, ''))) AS m) x;
$function$;

CREATE OR REPLACE FUNCTION public.stats_recond(p_annee integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_auj   date := (now() AT TIME ZONE 'Europe/Paris')::date;
  v_n_deb date;
  v_n_fin date;
  v_p_deb date;
  v_p_fin date;
  v_res   jsonb;
BEGIN
  IF p_annee IS NULL OR p_annee < 2000 OR p_annee > 2100 THEN p_annee := extract(year FROM v_auj)::integer; END IF;
  v_n_deb := make_date(p_annee, 1, 1);
  v_n_fin := least(make_date(p_annee, 12, 31), v_auj);
  v_p_deb := make_date(p_annee - 1, 1, 1);
  v_p_fin := (v_n_fin - interval '1 year')::date;          -- même date l'année d'avant

  WITH lignes AS (
    SELECT feuille, rang, code, upper(btrim(coalesce(modele, ''))) AS modele, _stats_famille(modele) AS fam,
           (fin AT TIME ZONE 'Europe/Paris')::date AS fin
      FROM planning_lignes
  ), par_code AS (                                          -- modèle d'un code : ligne la plus récente
    SELECT DISTINCT ON (code) code, modele, fam FROM lignes ORDER BY code, (feuille = 'planning') DESC, rang
  ), ots AS (
    SELECT h.code_planning AS code, coalesce(h.date_fin, make_date(h.annee, h.mois, 1)) AS d, coalesce(h.total, 0) AS total
      FROM ot_historique h WHERE h.annee BETWEEN 2000 AND 2100 AND h.mois BETWEEN 1 AND 12
    UNION ALL
    SELECT f.code_planning, _ot_fiche_date(f), coalesce(f.total_ht, 0) FROM _ot_fiches_hors_excel() f
  ), ots_m AS (
    SELECT o.*, coalesce(nullif(c.modele, ''), '(hors Planning)') AS modele, coalesce(c.fam, 'Autres') AS fam
      FROM ots o LEFT JOIN par_code c ON c.code = upper(btrim(o.code))
  ), moy AS (                                               -- moyenne d'un OT par famille, 12 derniers mois
    SELECT fam, avg(total) AS m FROM ots_m WHERE d > v_auj - 365 AND total > 0 GROUP BY fam
  ), moy_tout AS (SELECT avg(total) AS m FROM ots_m WHERE d > v_auj - 365 AND total > 0),
  -- Production de l'année
  fam_t AS (
    SELECT fam, count(*) FILTER (WHERE fin BETWEEN v_n_deb AND v_n_fin) AS t_n,
                count(*) FILTER (WHERE fin BETWEEN v_p_deb AND v_p_fin) AS t_p
      FROM lignes GROUP BY fam
  ), fam_o AS (
    SELECT fam, count(*) FILTER (WHERE d BETWEEN v_n_deb AND v_n_fin) AS o_n, sum(total) FILTER (WHERE d BETWEEN v_n_deb AND v_n_fin) AS ca_n,
                count(*) FILTER (WHERE d BETWEEN v_p_deb AND v_p_fin) AS o_p, sum(total) FILTER (WHERE d BETWEEN v_p_deb AND v_p_fin) AS ca_p
      FROM ots_m GROUP BY fam
  ), mod_t AS (
    SELECT fam, modele, count(*) AS t_n FROM lignes WHERE fin BETWEEN v_n_deb AND v_n_fin GROUP BY fam, modele
  ), mod_o AS (
    SELECT fam, modele, count(*) AS o_n, sum(total) AS ca_n FROM ots_m WHERE d BETWEEN v_n_deb AND v_n_fin GROUP BY fam, modele
  ), mods AS (
    SELECT coalesce(t.fam, o.fam) AS fam, coalesce(t.modele, o.modele) AS modele, coalesce(t.t_n, 0) AS t_n,
           coalesce(o.o_n, 0) AS o_n, coalesce(o.ca_n, 0) AS ca_n
      FROM mod_t t FULL JOIN mod_o o ON o.fam = t.fam AND o.modele = t.modele
  ), familles AS (
    SELECT f.fam, coalesce(t.t_n, 0) AS t_n, coalesce(t.t_p, 0) AS t_p, coalesce(o.o_n, 0) AS o_n, coalesce(o.ca_n, 0) AS ca_n,
           coalesce(o.o_p, 0) AS o_p, coalesce(o.ca_p, 0) AS ca_p
      FROM (SELECT unnest(ARRAY['Modules', 'Containers', 'Sanitaires', 'Établis', 'Autres']) AS fam) f
      LEFT JOIN fam_t t ON t.fam = f.fam LEFT JOIN fam_o o ON o.fam = f.fam
  ),
  -- En-cours : matériels sur le parc
  parc AS (
    SELECT p.code, p.cle, p.modele, _stats_famille(p.modele) AS fam, p.chantier, p.agence, p.de_cote, p.rang,
           CASE WHEN p.termine AND p.mail THEN 5 WHEN p.termine THEN 4 WHEN p.a_controler THEN 3 WHEN p.en_cours THEN 2 ELSE 1 END AS etape,
           (p.agence IS NULL OR upper(coalesce(p.chantier, '')) LIKE 'LIBRE%') AS sans_agence
      FROM planning_lignes p
     WHERE p.feuille = 'planning' AND NOT p.parti AND p.code ~ '^[A-Z0-9]{4,6}$'
  ), parc_m AS (
    SELECT pa.*,
      CASE WHEN so.code_planning IS NOT NULL THEN 0 ELSE coalesce(fi.mt, hi.mt, dv.mt, mo.m, mt.m, 0) END AS montant,
      CASE WHEN so.code_planning IS NOT NULL THEN 'pas_ot' WHEN fi.mt IS NOT NULL OR hi.mt IS NOT NULL THEN 'ot'
           WHEN dv.mt IS NOT NULL THEN 'devis' ELSE 'moyenne' END AS source
      FROM parc pa
      LEFT JOIN ot_sans_ot so ON so.code_planning = pa.code
      LEFT JOIN LATERAL (SELECT coalesce(f.total_ht, (_ot_totaux(f.id)->>'total')::numeric) AS mt FROM ot_fiches f
                          WHERE f.code_planning = pa.code AND f.statut <> 'annulee' ORDER BY f.cree_le DESC LIMIT 1) fi ON true
      LEFT JOIN LATERAL (SELECT h.total AS mt FROM ot_historique h WHERE h.code_planning = pa.code ORDER BY h.date_fin DESC NULLS LAST LIMIT 1) hi ON true
      LEFT JOIN LATERAL (SELECT c.total_ht AS mt FROM chiffrages c WHERE upper(c.code_planning) = pa.code
                            AND c.statut NOT IN ('annule', 'refuse') ORDER BY c.cree_le DESC LIMIT 1) dv ON true
      LEFT JOIN moy mo ON mo.fam = pa.fam
      CROSS JOIN moy_tout mt
  ),
  -- Partis avec un OT des 12 derniers mois, sans facture enregistrée (ni « non facturé ») dans Facturation
  partis_nf AS (
    SELECT o.code, o.modele, o.fam, o.d, o.total
      FROM ots_m o
     WHERE o.d > v_auj - 365 AND o.total > 0
       AND EXISTS (SELECT 1 FROM planning_lignes p WHERE p.feuille = 'planning' AND p.code = upper(btrim(o.code)) AND p.parti)
       AND NOT EXISTS (SELECT 1 FROM facturation_modules fm WHERE fm.code_planning = upper(btrim(o.code))
                                                              AND fm.statut IN ('facture', 'non_facture'))
  )
  SELECT jsonb_build_object(
    'annee', p_annee, 'au', v_n_fin, 'au_n1', v_p_fin,
    'mois', ot_tableau_bord()->'mois',
    'kpi', jsonb_build_object(
      'ca_n', (SELECT coalesce(sum(total), 0) FROM ots_m WHERE d BETWEEN v_n_deb AND v_n_fin),
      'ca_p', (SELECT coalesce(sum(total), 0) FROM ots_m WHERE d BETWEEN v_p_deb AND v_p_fin),
      'ot_n', (SELECT count(*) FROM ots_m WHERE d BETWEEN v_n_deb AND v_n_fin),
      'ot_p', (SELECT count(*) FROM ots_m WHERE d BETWEEN v_p_deb AND v_p_fin),
      'term_n', (SELECT count(*) FROM lignes WHERE fin BETWEEN v_n_deb AND v_n_fin),
      'term_p', (SELECT count(*) FROM lignes WHERE fin BETWEEN v_p_deb AND v_p_fin)),
    'familles', (SELECT jsonb_agg(jsonb_build_object('famille', f.fam, 'term_n', f.t_n, 'term_p', f.t_p, 'ot_n', f.o_n, 'ca_n', f.ca_n,
                    'ot_p', f.o_p, 'ca_p', f.ca_p,
                    'modeles', (SELECT coalesce(jsonb_agg(jsonb_build_object('modele', m.modele, 'term_n', m.t_n, 'ot_n', m.o_n, 'ca_n', m.ca_n)
                                                ORDER BY m.ca_n DESC, m.t_n DESC), '[]'::jsonb) FROM mods m WHERE m.fam = f.fam))
                  ORDER BY array_position(ARRAY['Modules', 'Containers', 'Sanitaires', 'Établis', 'Autres'], f.fam)) FROM familles f),
    'moyennes', (SELECT coalesce(jsonb_object_agg(fam, round(m)), '{}'::jsonb) FROM moy),
    'encours', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', code, 'modele', modele, 'famille', fam, 'chantier', chantier,
                    'etape', etape, 'de_cote', de_cote, 'sans_agence', sans_agence, 'montant', round(montant), 'source', source)
                  ORDER BY etape, rang), '[]'::jsonb) FROM parc_m),
    'partis_non_factures', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', code, 'modele', modele, 'famille', fam, 'date', d,
                    'montant', round(total)) ORDER BY d), '[]'::jsonb) FROM partis_nf)
  ) INTO v_res;
  RETURN v_res;
END;
$function$;

REVOKE ALL ON FUNCTION public._stats_famille(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stats_recond(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._stats_famille(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.stats_recond(integer) TO service_role;
