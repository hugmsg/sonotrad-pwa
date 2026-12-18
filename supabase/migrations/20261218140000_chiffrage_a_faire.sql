-- 2026-12-18 (demande de Hugo) : le chiffrage entre dans Production. Un matériel « estampillé » à chiffrer
-- (à l'arrivée, ou depuis la sélection de Production) s'affiche à l'étape « À chiffrer », avant « À démarrer »,
-- tant que son devis n'est pas commandé (accepté) et qu'il n'est pas marqué « Pas d'OT » (ignoré).
-- L'étape se DÉDUIT de cette table + chiffrages + ot_sans_ot ; le Planning (cases) n'est pas touché.
-- Accès : clé secrète seulement (masterfile), comme chiffrages.

CREATE TABLE public.chiffrage_a_faire (
  code_planning text PRIMARY KEY CHECK (code_planning = upper(code_planning) AND code_planning <> ''),
  modele        text NOT NULL DEFAULT 'etabli' CHECK (modele IN ('etabli', 'module', 'container')),
  origine       text NOT NULL DEFAULT 'production' CHECK (origine IN ('arrivee', 'production')),
  par           text,
  le            timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.chiffrage_a_faire ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.chiffrage_a_faire FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.chiffrage_a_faire_liste()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.le DESC), '[]'::jsonb) FROM chiffrage_a_faire a;
$function$;

-- p_lignes : [{code, modele}] ; un code déjà marqué garde sa date et son origine (modèle mis à jour)
CREATE OR REPLACE FUNCTION public.chiffrage_a_faire_marquer(p_lignes jsonb, p_origine text, p_par text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n int;
BEGIN
  INSERT INTO chiffrage_a_faire (code_planning, modele, origine, par)
  SELECT upper(trim(x->>'code')),
         CASE WHEN x->>'modele' IN ('etabli', 'module', 'container') THEN x->>'modele' ELSE 'etabli' END,
         CASE WHEN p_origine = 'arrivee' THEN 'arrivee' ELSE 'production' END,
         p_par
  FROM jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) x
  WHERE coalesce(trim(x->>'code'), '') <> ''
  ON CONFLICT (code_planning) DO UPDATE SET modele = EXCLUDED.modele;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'n', n);
END $function$;

CREATE OR REPLACE FUNCTION public.chiffrage_a_faire_retirer(p_codes text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n int;
BEGIN
  DELETE FROM chiffrage_a_faire WHERE code_planning = ANY (SELECT upper(trim(c)) FROM unnest(p_codes) c);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'n', n);
END $function$;

REVOKE ALL ON FUNCTION public.chiffrage_a_faire_liste() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.chiffrage_a_faire_marquer(jsonb, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.chiffrage_a_faire_retirer(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chiffrage_a_faire_liste() TO service_role;
GRANT EXECUTE ON FUNCTION public.chiffrage_a_faire_marquer(jsonb, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.chiffrage_a_faire_retirer(text[]) TO service_role;

-- « Ignorer » un matériel à chiffrer = « Pas d'OT » : deux motifs de plus (ferraillage, départ sans travaux)
ALTER TABLE public.ot_sans_ot DROP CONSTRAINT ot_sans_ot_motif_check;
ALTER TABLE public.ot_sans_ot ADD CONSTRAINT ot_sans_ot_motif_check
  CHECK (motif = ANY (ARRAY['vente'::text, 'epave'::text, 'ferraillage'::text, 'sans_travaux'::text, 'autre'::text]));

CREATE OR REPLACE FUNCTION public.ot_sans_ot_definir(p_code text, p_motif text, p_detail text, p_par text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_code  text := upper(btrim(coalesce(p_code, '')));
  v_motif text := nullif(btrim(coalesce(p_motif, '')), '');
BEGIN
  IF v_code = '' THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Code planning manquant');
  END IF;
  IF v_motif IS NULL THEN
    DELETE FROM ot_sans_ot WHERE code_planning = v_code;
    RETURN jsonb_build_object('ok', true, 'sans_ot', null);
  END IF;
  IF v_motif NOT IN ('vente', 'epave', 'ferraillage', 'sans_travaux', 'autre') THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Motif inconnu');
  END IF;
  IF EXISTS (SELECT 1 FROM ot_fiches WHERE code_planning = v_code AND statut IN ('brouillon', 'a_valider', 'validee', 'envoyee')) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Ce module a déjà une fiche d''opérations : annulez-la d''abord');
  END IF;
  INSERT INTO ot_sans_ot (code_planning, motif, detail, par)
  VALUES (v_code, v_motif, btrim(coalesce(p_detail, '')), btrim(coalesce(p_par, '')))
  ON CONFLICT (code_planning) DO UPDATE SET motif = EXCLUDED.motif, detail = EXCLUDED.detail, par = EXCLUDED.par, le = now();
  RETURN jsonb_build_object('ok', true, 'sans_ot', (SELECT jsonb_build_object('code_planning', s.code_planning, 'motif', s.motif,
           'detail', s.detail, 'par', s.par, 'le', _stock_iso(s.le)) FROM ot_sans_ot s WHERE s.code_planning = v_code));
END;
$function$;
