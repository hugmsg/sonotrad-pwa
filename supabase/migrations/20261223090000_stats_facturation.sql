-- Statistiques en 2 parties (maquette validée par Hugo le 23/12) : partie « Facturation ».
--  * _stats_facture : facturé par mois et par type (date de facture, année et année précédente), factures ACS
--    encore sans date (dossiers postérieurs au dernier daté), et OT de l'année / facture par matériel pour le rapprochement ;
--  * stats_recond : même contenu, plus la clé 'facture'.

CREATE OR REPLACE FUNCTION public._stats_facture(p_annee integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH par_code AS (
    SELECT DISTINCT ON (code) code, upper(btrim(coalesce(modele, ''))) AS modele, _stats_famille(modele) AS fam
      FROM planning_lignes ORDER BY code, (feuille = 'planning') DESC, rang
  ), fac AS (
    SELECT fm.code_planning AS code, fm.facture_numero AS num, fm.facture_date AS d, coalesce(fm.facture_ht, 0) AS ht, fm.source,
           coalesce(c.modele, '') AS modele, coalesce(c.fam, 'Autres') AS fam
      FROM facturation_modules fm LEFT JOIN par_code c ON c.code = fm.code_planning
     WHERE fm.statut = 'facture'
  ), acs AS (   -- dernier dossier ACS daté : les suivants attendent leur date (export ACS 2026)
    SELECT max(num) AS dernier FROM fac WHERE source = 'matrice' AND d IS NOT NULL AND num ~ '^[0-9]{6}$'
  ), adater AS (
    SELECT f.* FROM fac f, acs WHERE f.d IS NULL AND f.num ~ '^[0-9]{6}$' AND f.num > acs.dernier
  ), ots AS (
    SELECT upper(btrim(h.code_planning)) AS code, coalesce(h.total, 0) AS total
      FROM ot_historique h
     WHERE h.annee BETWEEN 2000 AND 2100 AND h.mois BETWEEN 1 AND 12
       AND extract(year FROM coalesce(h.date_fin, make_date(h.annee, h.mois, 1))) = p_annee
    UNION ALL
    SELECT upper(btrim(f.code_planning)), coalesce(f.total_ht, 0) FROM _ot_fiches_hors_excel() f
     WHERE extract(year FROM _ot_fiche_date(f)) = p_annee
  ), ot_c AS (SELECT coalesce(code, '') AS code, sum(total) AS ot FROM ots GROUP BY 1
  ), rap AS (   -- par matériel : OT de l'année d'un côté, facture de l'autre
    SELECT coalesce(o.code, f.code) AS code, coalesce(o.ot, 0) AS ot, f.num, f.d, f.ht,
           CASE WHEN extract(year FROM f.d) = p_annee THEN f.ht ELSE 0 END AS fac_n,
           f.code IS NOT NULL AS facture, a.code IS NOT NULL AS adater
      FROM ot_c o FULL JOIN fac f ON f.code = o.code LEFT JOIN adater a ON a.code = f.code
     WHERE o.code IS NOT NULL OR extract(year FROM f.d) = p_annee
  )
  SELECT jsonb_build_object(
    'mois', (SELECT coalesce(jsonb_agg(jsonb_build_object('annee', a, 'mois', m, 'nb', nb, 'ht', ht) ORDER BY a, m), '[]'::jsonb)
               FROM (SELECT extract(year FROM d)::integer AS a, extract(month FROM d)::integer AS m, count(*) AS nb, sum(ht) AS ht
                       FROM fac WHERE extract(year FROM d) IN (p_annee, p_annee - 1) GROUP BY 1, 2) x),
    'familles', (SELECT coalesce(jsonb_agg(jsonb_build_object('famille', fam, 'nb_n', nb_n, 'ht_n', ht_n, 'nb_p', nb_p, 'ht_p', ht_p)
                    ORDER BY array_position(ARRAY['Modules', 'Containers', 'Sanitaires', 'Établis', 'Autres'], fam)), '[]'::jsonb)
               FROM (SELECT fam, count(*) FILTER (WHERE extract(year FROM d) = p_annee) AS nb_n,
                            coalesce(sum(ht) FILTER (WHERE extract(year FROM d) = p_annee), 0) AS ht_n,
                            count(*) FILTER (WHERE extract(year FROM d) = p_annee - 1) AS nb_p,
                            coalesce(sum(ht) FILTER (WHERE extract(year FROM d) = p_annee - 1), 0) AS ht_p
                       FROM fac WHERE extract(year FROM d) IN (p_annee, p_annee - 1) GROUP BY fam) y),
    'a_dater', (SELECT jsonb_build_object('nb', count(*), 'ht', coalesce(sum(ht), 0)) FROM adater),
    'rappro', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'modele', coalesce(c.modele, ''), 'ot', r.ot, 'fac_n', r.fac_n,
                    'facture', r.facture, 'num', r.num, 'date', r.d, 'ht', r.ht, 'adater', r.adater) ORDER BY r.code), '[]'::jsonb)
                 FROM rap r LEFT JOIN par_code c ON c.code = r.code WHERE r.ot <> r.fac_n));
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
  v_p_fin := (v_n_fin - interval '1 year')::date;

  -- lignes : tout le Planning (modèle d'un code) ; vd = part en vente / destruction (22/12, demande de Hugo : retiré
  -- des « terminés », qui faussaient la production)
  WITH lignes AS (
    SELECT p.feuille, p.rang, p.code, upper(btrim(coalesce(p.modele, ''))) AS modele, _stats_famille(p.modele) AS fam,
           (p.fin AT TIME ZONE 'Europe/Paris')::date AS fin,
           _stats_vente_destruction(so.motif, so.detail, p.chantier, p.description, _stats_ot_passage(p.code, p.debut, p.fin)) AS vd
      FROM planning_lignes p
      LEFT JOIN ot_sans_ot so ON so.code_planning = p.code
  ), prod AS (SELECT * FROM lignes WHERE NOT vd   -- matériels terminés comptés en production
  ), par_code AS (
    SELECT DISTINCT ON (code) code, modele, fam FROM lignes ORDER BY code, (feuille = 'planning') DESC, rang
  ), ots AS (
    SELECT h.code_planning AS code, coalesce(h.date_fin, make_date(h.annee, h.mois, 1)) AS d, coalesce(h.total, 0) AS total
      FROM ot_historique h WHERE h.annee BETWEEN 2000 AND 2100 AND h.mois BETWEEN 1 AND 12
    UNION ALL
    SELECT f.code_planning, _ot_fiche_date(f), coalesce(f.total_ht, 0) FROM _ot_fiches_hors_excel() f
  ), ots_m AS (
    SELECT o.*, coalesce(nullif(c.modele, ''), '(hors Planning)') AS modele, coalesce(c.fam, 'Autres') AS fam
      FROM ots o LEFT JOIN par_code c ON c.code = upper(btrim(o.code))
  ), moy AS (
    SELECT fam, avg(total) AS m FROM ots_m WHERE d > v_auj - 365 AND total > 0 GROUP BY fam
  ), moy_tout AS (SELECT avg(total) AS m FROM ots_m WHERE d > v_auj - 365 AND total > 0),
  fam_t AS (
    SELECT fam, count(*) FILTER (WHERE fin BETWEEN v_n_deb AND v_n_fin) AS t_n,
                count(*) FILTER (WHERE fin BETWEEN v_p_deb AND v_p_fin) AS t_p
      FROM prod GROUP BY fam
  ), fam_o AS (
    SELECT fam, count(*) FILTER (WHERE d BETWEEN v_n_deb AND v_n_fin) AS o_n, sum(total) FILTER (WHERE d BETWEEN v_n_deb AND v_n_fin) AS ca_n,
                count(*) FILTER (WHERE d BETWEEN v_p_deb AND v_p_fin) AS o_p, sum(total) FILTER (WHERE d BETWEEN v_p_deb AND v_p_fin) AS ca_p
      FROM ots_m GROUP BY fam
  ), mod_t AS (
    SELECT fam, modele, count(*) AS t_n FROM prod WHERE fin BETWEEN v_n_deb AND v_n_fin GROUP BY fam, modele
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
  -- En-cours (22/12, règle de Hugo) : matériels À CONTRÔLER, TERMINÉS (annoncés ou non) et PARTIS, sans facture
  -- enregistrée dans Facturation (ni « non facturé »), avec ou sans OT, hors « pas de facture attendue » (mêmes règles
  -- que la carte Facturation). « À facturer » forcé = toujours compté. À démarrer / en atelier ne comptent plus.
  cand AS (
    SELECT p.code, p.cle, p.modele, _stats_famille(p.modele) AS fam, p.chantier, p.agence, p.de_cote, p.rang, p.description,
           (p.fin AT TIME ZONE 'Europe/Paris')::date AS fin,
           CASE WHEN p.parti THEN 6 WHEN p.termine AND p.mail THEN 5 WHEN p.termine THEN 4 ELSE 3 END AS etape,
           (p.agence IS NULL OR upper(coalesce(p.chantier, '')) LIKE 'LIBRE%') AS sans_agence,
           fm.statut AS fst,
           _stats_ot_passage(p.code, p.debut, p.fin) AS ot_fait,
           so.code_planning IS NOT NULL AS pas_ot
      FROM planning_lignes p
      LEFT JOIN facturation_modules fm ON fm.code_planning = p.code
      LEFT JOIN ot_sans_ot so ON so.code_planning = p.code
     WHERE p.feuille = 'planning' AND p.code ~ '^[A-Z0-9]{4,6}$' AND (p.parti OR p.termine OR p.a_controler)
  ), parc AS (
    SELECT c.* FROM cand c
     WHERE c.fst IS DISTINCT FROM 'facture' AND c.fst IS DISTINCT FROM 'non_facture'
       AND (c.fst = 'a_facturer' OR _stats_sans_facture(c.pas_ot, c.chantier, c.modele, c.description, c.ot_fait) = '')
  ), parc_m AS (
    SELECT pa.*,
      coalesce(fi.mt, hi.mt, dv.mt, mo.m, mt.m, 0) AS montant,
      CASE WHEN fi.mt IS NOT NULL OR hi.mt IS NOT NULL THEN 'ot' WHEN dv.mt IS NOT NULL THEN 'devis' ELSE 'moyenne' END AS source
      FROM parc pa
      LEFT JOIN LATERAL (SELECT coalesce(f.total_ht, (_ot_totaux(f.id)->>'total')::numeric) AS mt FROM ot_fiches f
                          WHERE f.code_planning = pa.code AND f.statut <> 'annulee' ORDER BY f.cree_le DESC LIMIT 1) fi ON true
      LEFT JOIN LATERAL (SELECT h.total AS mt FROM ot_historique h WHERE h.code_planning = pa.code ORDER BY h.date_fin DESC NULLS LAST LIMIT 1) hi ON true
      LEFT JOIN LATERAL (SELECT c.total_ht AS mt FROM chiffrages c WHERE upper(c.code_planning) = pa.code
                            AND c.statut NOT IN ('annule', 'refuse') ORDER BY c.cree_le DESC LIMIT 1) dv ON true
      LEFT JOIN moy mo ON mo.fam = pa.fam
      CROSS JOIN moy_tout mt
  )
  SELECT jsonb_build_object(
    'annee', p_annee, 'au', v_n_fin, 'au_n1', v_p_fin,
    'mois', ot_tableau_bord()->'mois',
    'kpi', jsonb_build_object(
      'ca_n', (SELECT coalesce(sum(total), 0) FROM ots_m WHERE d BETWEEN v_n_deb AND v_n_fin),
      'ca_p', (SELECT coalesce(sum(total), 0) FROM ots_m WHERE d BETWEEN v_p_deb AND v_p_fin),
      'ot_n', (SELECT count(*) FROM ots_m WHERE d BETWEEN v_n_deb AND v_n_fin),
      'ot_p', (SELECT count(*) FROM ots_m WHERE d BETWEEN v_p_deb AND v_p_fin),
      'term_n', (SELECT count(*) FROM prod WHERE fin BETWEEN v_n_deb AND v_n_fin),
      'term_p', (SELECT count(*) FROM prod WHERE fin BETWEEN v_p_deb AND v_p_fin),
      'vd_n', (SELECT count(*) FROM lignes WHERE vd AND fin BETWEEN v_n_deb AND v_n_fin),
      'vd_p', (SELECT count(*) FROM lignes WHERE vd AND fin BETWEEN v_p_deb AND v_p_fin)),
    'familles', (SELECT jsonb_agg(jsonb_build_object('famille', f.fam, 'term_n', f.t_n, 'term_p', f.t_p, 'ot_n', f.o_n, 'ca_n', f.ca_n,
                    'ot_p', f.o_p, 'ca_p', f.ca_p,
                    'modeles', (SELECT coalesce(jsonb_agg(jsonb_build_object('modele', m.modele, 'term_n', m.t_n, 'ot_n', m.o_n, 'ca_n', m.ca_n)
                                                ORDER BY m.ca_n DESC, m.t_n DESC), '[]'::jsonb) FROM mods m WHERE m.fam = f.fam))
                  ORDER BY array_position(ARRAY['Modules', 'Containers', 'Sanitaires', 'Établis', 'Autres'], f.fam)) FROM familles f),
    'moyennes', (SELECT coalesce(jsonb_object_agg(fam, round(m)), '{}'::jsonb) FROM moy),
    'encours', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', code, 'modele', modele, 'famille', fam, 'chantier', chantier,
                    'etape', etape, 'de_cote', de_cote, 'sans_agence', sans_agence, 'montant', round(montant), 'source', source,
                    'fin', fin, 'ot_fait', ot_fait)
                  ORDER BY etape, fin NULLS LAST, rang), '[]'::jsonb) FROM parc_m),
    'partis_non_factures', '[]'::jsonb,
    'facture', _stats_facture(p_annee)
  ) INTO v_res;
  RETURN v_res;
END;
$function$;

REVOKE ALL ON FUNCTION public._stats_facture(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._stats_facture(integer) TO service_role;
