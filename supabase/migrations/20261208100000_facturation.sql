-- 2026-12-08 (demande de Hugo) : facturation des modules partis — carte LOXAM › Partis · Facturation.
-- Un module parti est « facturé » quand une facture EBP lui est rattachée (import de l'export EBP), reprise de
-- l'ancienne matrice (colonne « n° ACS » de la feuille PLANNING), ou saisie à la main. Les règles « pas de facture
-- attendue » (vente, stock CRM, expédition seule, Saint-Paterne sans OT…) sont calculées par la PWA ; une décision
-- à la main les remplace (statut non_facture avec motif, ou a_facturer pour forcer « à facturer »).
-- Le rattachement facture → module est fait par la PWA (elle a le Planning et les dates de départ) : par le code
-- Planning (« Code Interne » d'EBP), sinon par le n° de module et la date.
-- Accès : clé secrète seulement (masterfile, actions fact_*), comme les commandes.

-- Statut de facturation par module (code Planning). Pas de ligne = calculé par la PWA.
CREATE TABLE public.facturation_modules (
  code_planning  text PRIMARY KEY CHECK (code_planning = upper(btrim(code_planning)) AND code_planning <> ''),
  statut         text NOT NULL CHECK (statut IN ('facture', 'non_facture', 'a_facturer')),
  facture_numero text,                      -- « 26/00395 » (EBP) ; ancien n° à 6 chiffres (matrice) ; vide = coché sans n°
  facture_date   date,
  facture_ht     numeric(12,2),
  commande       text,                      -- n° de commande LOXAM lu sur la facture
  motif          text,                      -- non_facture : « Vente », « Destruction (pas de MO) »…
  source         text NOT NULL CHECK (source IN ('ebp', 'matrice', 'saisie')),
  maj_par        text,
  maj_le         timestamptz NOT NULL DEFAULT now()
);

-- Factures lues dans les exports EBP (une ligne par facture et par module). code_planning vide = rattachée à rien.
CREATE TABLE public.factures_ebp (
  id            bigserial PRIMARY KEY,
  numero        text NOT NULL,
  date_facture  date,
  total_ht      numeric(12,2),
  code_module   text NOT NULL DEFAULT '',
  code_interne  text,
  commande      text,
  affaire       text,
  code_planning text,
  importe_le    timestamptz NOT NULL DEFAULT now(),
  importe_par   text,
  UNIQUE (numero, code_module)
);
CREATE INDEX factures_ebp_sans_module ON public.factures_ebp (numero) WHERE code_planning IS NULL;

-- Journal des imports (dernier import affiché en tête de l'écran)
CREATE TABLE public.facturation_imports (
  id          bigserial PRIMARY KEY,
  genre       text NOT NULL CHECK (genre IN ('ebp', 'matrice')),
  fichier     text,
  nb_lues     integer NOT NULL DEFAULT 0,
  nb_nouveaux integer NOT NULL DEFAULT 0,      -- modules passés « facturé » par cet import
  nb_sans_module integer NOT NULL DEFAULT 0,
  par         text,
  le          timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.facturation_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.factures_ebp ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.facturation_imports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.facturation_modules, public.factures_ebp, public.facturation_imports FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.factures_ebp_id_seq, public.facturation_imports_id_seq FROM PUBLIC, anon, authenticated;

-- Tout ce que l'écran affiche : statuts enregistrés, factures sans module, dernier import de chaque genre.
CREATE OR REPLACE FUNCTION public.facturation_liste()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'modules', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'code', m.code_planning, 'statut', m.statut, 'numero', m.facture_numero, 'date', m.facture_date,
        'ht', m.facture_ht, 'commande', m.commande, 'motif', m.motif, 'source', m.source,
        'par', m.maj_par, 'le', m.maj_le)) FROM facturation_modules m), '[]'::jsonb),
    'sans_module', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'numero', f.numero, 'date', f.date_facture, 'ht', f.total_ht, 'module', f.code_module,
        'commande', f.commande, 'affaire', f.affaire) ORDER BY f.date_facture DESC, f.numero DESC)
        FROM factures_ebp f WHERE f.code_planning IS NULL), '[]'::jsonb),
    'imports', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.le DESC) FROM (
        SELECT DISTINCT ON (genre) genre, fichier, nb_lues, nb_nouveaux, nb_sans_module, par, le
          FROM facturation_imports ORDER BY genre, le DESC) i), '[]'::jsonb)
  );
$function$;

-- Import d'un export EBP. p_lignes = [{numero, date, ht, module, interne, commande, affaire, code}], code = module
-- rattaché par la PWA (vide = aucun). Une facture EBP remplace une reprise de la matrice, une saisie à la main ou
-- un « à facturer » forcé ; jamais une autre facture EBP déjà rattachée (la première reste).
CREATE OR REPLACE FUNCTION public.facturation_importer_ebp(p_lignes jsonb, p_fichier text, p_par text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  l jsonb;
  v_code text; v_num text; v_date date; v_ht numeric;
  v_lues int := 0; v_nouv int := 0; v_sans int := 0; n int;
BEGIN
  IF jsonb_typeof(p_lignes) <> 'array' THEN RETURN jsonb_build_object('ok', false, 'message', 'Lignes manquantes'); END IF;
  FOR l IN SELECT * FROM jsonb_array_elements(p_lignes) LOOP
    v_num := btrim(coalesce(l->>'numero', ''));
    CONTINUE WHEN v_num = '';
    v_lues := v_lues + 1;
    v_code := nullif(upper(btrim(coalesce(l->>'code', ''))), '');
    BEGIN v_date := nullif(btrim(coalesce(l->>'date', '')), '')::date; EXCEPTION WHEN others THEN v_date := NULL; END;
    BEGIN v_ht := nullif(btrim(coalesce(l->>'ht', '')), '')::numeric; EXCEPTION WHEN others THEN v_ht := NULL; END;
    INSERT INTO factures_ebp (numero, date_facture, total_ht, code_module, code_interne, commande, affaire, code_planning, importe_par)
    VALUES (v_num, v_date, v_ht, btrim(coalesce(l->>'module', '')), nullif(btrim(coalesce(l->>'interne', '')), ''),
            nullif(btrim(coalesce(l->>'commande', '')), ''), nullif(btrim(coalesce(l->>'affaire', '')), ''), v_code, p_par)
    ON CONFLICT (numero, code_module) DO UPDATE
      SET date_facture = EXCLUDED.date_facture, total_ht = EXCLUDED.total_ht, code_interne = EXCLUDED.code_interne,
          commande = EXCLUDED.commande, affaire = EXCLUDED.affaire,
          code_planning = coalesce(EXCLUDED.code_planning, factures_ebp.code_planning);
    IF v_code IS NULL THEN
      IF NOT EXISTS (SELECT 1 FROM factures_ebp WHERE numero = v_num AND code_module = btrim(coalesce(l->>'module', '')) AND code_planning IS NOT NULL)
      THEN v_sans := v_sans + 1; END IF;
      CONTINUE;
    END IF;
    INSERT INTO facturation_modules AS m (code_planning, statut, facture_numero, facture_date, facture_ht, commande, source, maj_par)
    VALUES (v_code, 'facture', v_num, v_date, v_ht, nullif(btrim(coalesce(l->>'commande', '')), ''), 'ebp', p_par)
    ON CONFLICT (code_planning) DO UPDATE
      SET statut = 'facture', facture_numero = EXCLUDED.facture_numero, facture_date = EXCLUDED.facture_date,
          facture_ht = EXCLUDED.facture_ht, commande = EXCLUDED.commande, motif = NULL, source = 'ebp',
          maj_par = EXCLUDED.maj_par, maj_le = now()
      WHERE m.source <> 'ebp' OR m.statut <> 'facture';
    GET DIAGNOSTICS n = ROW_COUNT;
    v_nouv := v_nouv + n;
  END LOOP;
  INSERT INTO facturation_imports (genre, fichier, nb_lues, nb_nouveaux, nb_sans_module, par)
  VALUES ('ebp', p_fichier, v_lues, v_nouv, v_sans, p_par);
  RETURN jsonb_build_object('ok', true, 'lues', v_lues, 'nouveaux', v_nouv, 'sans_module', v_sans);
END;
$function$;

-- Reprise de l'ancienne matrice (feuille PLANNING) : p_lignes = [{code, numero, ht}] ; numero vide = coché « ok »
-- sans n°. Ne remplace jamais un statut déjà enregistré (EBP, saisie, ou matrice d'un import précédent).
CREATE OR REPLACE FUNCTION public.facturation_importer_matrice(p_lignes jsonb, p_fichier text, p_par text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_lues int; v_nouv int;
BEGIN
  IF jsonb_typeof(p_lignes) <> 'array' THEN RETURN jsonb_build_object('ok', false, 'message', 'Lignes manquantes'); END IF;
  SELECT count(*) INTO v_lues FROM jsonb_array_elements(p_lignes) l WHERE btrim(coalesce(l->>'code', '')) <> '';
  WITH src AS (
    SELECT DISTINCT ON (upper(btrim(l->>'code'))) upper(btrim(l->>'code')) AS code,
           nullif(btrim(coalesce(l->>'numero', '')), '') AS numero,
           CASE WHEN btrim(coalesce(l->>'ht', '')) ~ '^-?\d+(\.\d+)?$' THEN (l->>'ht')::numeric END AS ht
      FROM jsonb_array_elements(p_lignes) l
     WHERE btrim(coalesce(l->>'code', '')) <> ''
     ORDER BY upper(btrim(l->>'code')), (nullif(btrim(coalesce(l->>'numero', '')), '') IS NULL)
  ), ins AS (
    INSERT INTO facturation_modules (code_planning, statut, facture_numero, facture_ht, source, maj_par)
    SELECT code, 'facture', numero, ht, 'matrice', p_par FROM src
    ON CONFLICT (code_planning) DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO v_nouv FROM ins;
  INSERT INTO facturation_imports (genre, fichier, nb_lues, nb_nouveaux, par) VALUES ('matrice', p_fichier, v_lues, v_nouv, p_par);
  RETURN jsonb_build_object('ok', true, 'lues', v_lues, 'nouveaux', v_nouv);
END;
$function$;

-- Décision à la main sur un module : p = {statut: facture|non_facture|a_facturer|auto, numero, date, ht, motif}.
-- auto = retirer la décision (le module reprend son statut calculé).
CREATE OR REPLACE FUNCTION public.facturation_maj(p_code text, p jsonb, p_par text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_statut text := btrim(coalesce(p->>'statut', ''));
  v_num text := nullif(btrim(coalesce(p->>'numero', '')), '');
  v_motif text := nullif(btrim(coalesce(p->>'motif', '')), '');
  v_date date; v_ht numeric;
  v_row facturation_modules;
BEGIN
  IF v_code = '' THEN RETURN jsonb_build_object('ok', false, 'message', 'Code manquant'); END IF;
  IF v_statut = 'auto' THEN
    DELETE FROM facturation_modules WHERE code_planning = v_code;
    RETURN jsonb_build_object('ok', true, 'module', NULL);
  END IF;
  IF v_statut NOT IN ('facture', 'non_facture', 'a_facturer') THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Statut inconnu : ' || v_statut);
  END IF;
  IF v_statut = 'facture' AND v_num IS NULL THEN RETURN jsonb_build_object('ok', false, 'message', 'N° de facture manquant'); END IF;
  IF v_statut = 'non_facture' AND v_motif IS NULL THEN RETURN jsonb_build_object('ok', false, 'message', 'Motif manquant'); END IF;
  BEGIN
    v_date := nullif(btrim(coalesce(p->>'date', '')), '')::date;
    v_ht := nullif(btrim(coalesce(p->>'ht', '')), '')::numeric;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Date ou montant illisible');
  END;
  INSERT INTO facturation_modules (code_planning, statut, facture_numero, facture_date, facture_ht, motif, source, maj_par)
  VALUES (v_code, v_statut,
          CASE WHEN v_statut = 'facture' THEN v_num END, CASE WHEN v_statut = 'facture' THEN v_date END,
          CASE WHEN v_statut = 'facture' THEN v_ht END, CASE WHEN v_statut = 'non_facture' THEN v_motif END,
          'saisie', nullif(btrim(coalesce(p_par, '')), ''))
  ON CONFLICT (code_planning) DO UPDATE
    SET statut = EXCLUDED.statut, facture_numero = EXCLUDED.facture_numero, facture_date = EXCLUDED.facture_date,
        facture_ht = EXCLUDED.facture_ht, commande = NULL, motif = EXCLUDED.motif, source = 'saisie',
        maj_par = EXCLUDED.maj_par, maj_le = now()
  RETURNING * INTO v_row;
  RETURN jsonb_build_object('ok', true, 'module', jsonb_build_object(
    'code', v_row.code_planning, 'statut', v_row.statut, 'numero', v_row.facture_numero, 'date', v_row.facture_date,
    'ht', v_row.facture_ht, 'commande', v_row.commande, 'motif', v_row.motif, 'source', v_row.source,
    'par', v_row.maj_par, 'le', v_row.maj_le));
END;
$function$;

REVOKE ALL ON FUNCTION public.facturation_liste() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.facturation_importer_ebp(jsonb, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.facturation_importer_matrice(jsonb, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.facturation_maj(text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.facturation_liste() TO service_role;
GRANT EXECUTE ON FUNCTION public.facturation_importer_ebp(jsonb, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.facturation_importer_matrice(jsonb, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.facturation_maj(text, jsonb, text) TO service_role;
