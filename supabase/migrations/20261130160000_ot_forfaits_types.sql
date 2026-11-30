-- Tarifs, partie 3 : un TYPE de fiche sur chaque forfait (2026-11-30, décisions de Hugo).
--  - ot_forfaits.type : module | container | etabli. L M Q N O S P R = container (R « Plancher complet 10' » : jamais servi,
--    remplacé par N × nombre de planches), les autres = module.
--  - Les 13 opérations de l'outil « Chiffrage établis » (sauvegarde du 27/11) deviennent des forfaits « etabli » (codes ET-…),
--    qui suivent le taux comme les autres (MO saisie au taux actuel, base déduite au taux de base). Pas encore utilisables
--    sur une fiche (la fiche Établi viendra ensuite).
--  - ot_tarif_modifier('forfait', …) sait CRÉER un forfait (valeurs.creer = true : code libre, intitulé, type, MO, prix pièce)
--    et changer son type / intitulé. Code refusé s'il existe déjà comme forfait, réf. de tarif ou article de stock.
--  - ot_tarifs() et la photo de la grille portent le type et l'ordre.

ALTER TABLE public.ot_forfaits ADD COLUMN IF NOT EXISTS type text NOT NULL DEFAULT 'module';
ALTER TABLE public.ot_forfaits DROP CONSTRAINT IF EXISTS ot_forfaits_type_check;
ALTER TABLE public.ot_forfaits ADD CONSTRAINT ot_forfaits_type_check CHECK (type IN ('module', 'container', 'etabli'));

UPDATE public.ot_forfaits SET type = 'container' WHERE lettre IN ('L', 'M', 'Q', 'N', 'O', 'S', 'P', 'R');
UPDATE public.ot_forfaits SET ordre = 80 WHERE lettre = 'R' AND ordre IS NULL;

INSERT INTO public.ot_forfaits (lettre, intitule, type, mo_base, mo, prix_piece, ordre, modifie_le)
SELECT x.code, x.intitule, 'etabli', x.mo * _ot_parametre('taux_base') / _ot_parametre('taux_horaire'),
       _ot_arrondi_sup((x.mo * _ot_parametre('taux_base') / _ot_parametre('taux_horaire')) * _ot_parametre('taux_horaire') / _ot_parametre('taux_base')),
       x.pc, x.ordre, now()
  FROM (VALUES
    ('ET-DEM',   'Démontage / Nettoyage / Préparation',                          110,   0,  10),
    ('ET-PEIN',  'Peinture',                                                      100,   0,  20),
    ('ET-TIR',   'Tiroir neuf',                                                    30,   0,  30),
    ('ET-TIRO',  'Tiroir occasion (Nettoyage, Peinture)',                          20,   0,  40),
    ('ET-AIR',   'Enrouleur Air',                                                  20,  80,  50),
    ('ET-ENEL',  'Enrouleur Elec',                                                 20,  60,  60),
    ('ET-ELEC',  'Electricité',                                                    30,  30,  70),
    ('ET-ECL',   'Eclairage',                                                      20,  50,  80),
    ('ET-PLAN',  'Plan de travail neuf',                                           70, 100,  90),
    ('ET-PLANO', 'Plan de travail occasion (Démontage, Nettoyage, Remontage)',     30,   0, 100),
    ('ET-ETAU',  'Etau',                                                           20,  80, 110),
    ('ET-TAB',   'Tableau électrique (racc. / réparations)',                       60,  50, 120),
    ('ET-TEST',  'Test',                                                           15,   0, 130)
  ) AS x(code, intitule, mo, pc, ordre)
ON CONFLICT (lettre) DO NOTHING;

INSERT INTO public.ot_tarifs_journal (par, type, cle, avant, apres)
SELECT 'Reprise Chiffrage établis', 'forfait', f.lettre, NULL, to_jsonb(f)
  FROM public.ot_forfaits f
 WHERE f.type = 'etabli'
   AND NOT EXISTS (SELECT 1 FROM public.ot_tarifs_journal j WHERE j.type = 'forfait' AND j.cle = f.lettre);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.ot_forfaits f
              JOIN (VALUES ('ET-DEM',110),('ET-PEIN',100),('ET-TIR',30),('ET-TIRO',20),('ET-AIR',20),('ET-ENEL',20),('ET-ELEC',30),
                           ('ET-ECL',20),('ET-PLAN',70),('ET-PLANO',30),('ET-ETAU',20),('ET-TAB',60),('ET-TEST',15)) x(c, mo)
                ON x.c = f.lettre WHERE f.mo <> x.mo) THEN
    RAISE EXCEPTION 'Forfaits établi : une MO ne correspond pas à la sauvegarde';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.ot_tarifs()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'parametres', (SELECT jsonb_object_agg(cle, valeur) FROM ot_parametres),
    'forfaits', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'lettre', f.lettre, 'intitule', f.intitule, 'type', f.type, 'ordre', f.ordre,
        'mo', f.mo, 'mo_base', f.mo_base, 'prix_piece', f.prix_piece,
        'pieces', coalesce((SELECT jsonb_agg(jsonb_build_object('ref', p.ref, 'qte', p.qte) ORDER BY p.ref)
                              FROM ot_forfait_pieces p WHERE p.lettre = f.lettre), '[]'::jsonb))
        ORDER BY f.lettre) FROM ot_forfaits f), '[]'::jsonb),
    'references', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'ref', r.ref, 'description', r.description, 'categorie', r.categorie, 'unite', r.unite,
        'op_code', r.op_code, 'mode', r.mode, 'temps_min', r.temps_min, 'mo_base', r.mo_base, 'mo', r.mo,
        'prix_piece', r.prix_piece, 'mo_plafond', r.mo_plafond) ORDER BY r.ref) FROM ot_references r), '[]'::jsonb));
$function$;

CREATE OR REPLACE FUNCTION public._ot_photo_tarifs(p_par text, p_motif text)
 RETURNS bigint
 LANGUAGE sql
 SET search_path TO 'public'
AS $function$
  INSERT INTO ot_tarifs_photos (par, motif, taux_horaire, taux_base, refs, forfaits)
  SELECT btrim(coalesce(p_par, '')), btrim(coalesce(p_motif, '')),
         _ot_parametre('taux_horaire'), _ot_parametre('taux_base'),
         coalesce((SELECT jsonb_agg(jsonb_build_object('ref', r.ref, 'description', r.description, 'mode', r.mode,
                     'temps_min', r.temps_min, 'mo_base', r.mo_base, 'mo', r.mo, 'prix_piece', r.prix_piece,
                     'mo_plafond', r.mo_plafond) ORDER BY r.ref) FROM ot_references r), '[]'::jsonb),
         coalesce((SELECT jsonb_agg(jsonb_build_object('lettre', f.lettre, 'intitule', f.intitule, 'type', f.type, 'mo_base', f.mo_base,
                     'mo', f.mo, 'prix_piece', f.prix_piece) ORDER BY f.lettre) FROM ot_forfaits f), '[]'::jsonb)
  RETURNING id;
$function$;

CREATE OR REPLACE FUNCTION public.ot_tarif_modifier(p_type text, p_cle text, p_valeurs jsonb, p_par text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cle   text := btrim(coalesce(p_cle, ''));
  v       jsonb := coalesce(p_valeurs, '{}'::jsonb);
  v_avant jsonb;
  v_apres jsonb;
  v_n     integer := 0;
  v_photo bigint;
BEGIN
  IF v_cle = '' THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Clé manquante');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(v) e
              WHERE e.key IN ('mo', 'mo_base', 'temps_min', 'prix_piece', 'mo_plafond', 'valeur')
                AND (jsonb_typeof(e.value) NOT IN ('number', 'null')
                     OR (jsonb_typeof(e.value) = 'number' AND (e.value #>> '{}')::numeric < 0))) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Montant invalide');
  END IF;
  IF v ? 'mode' AND jsonb_typeof(v->'mode') <> 'null'
     AND v->>'mode' NOT IN ('temps', 'base', 'heure', 'minute', 'impose') THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Mode inconnu');
  END IF;

  IF p_type = 'reference' THEN
    SELECT to_jsonb(r) INTO v_avant FROM ot_references r WHERE r.ref = v_cle;
    INSERT INTO ot_references (ref, description)
    VALUES (v_cle, coalesce(v->>'description', (SELECT description FROM stock_articles WHERE ref = v_cle), ''))
    ON CONFLICT (ref) DO NOTHING;
    UPDATE ot_references SET
      description = CASE WHEN v ? 'description' THEN btrim(coalesce(v->>'description', '')) ELSE description END,
      categorie   = CASE WHEN v ? 'categorie' THEN btrim(coalesce(v->>'categorie', '')) ELSE categorie END,
      unite       = CASE WHEN v ? 'unite' THEN coalesce(nullif(btrim(v->>'unite'), ''), 'unité') ELSE unite END,
      mode        = CASE WHEN v ? 'mode' THEN v->>'mode' ELSE mode END,
      temps_min   = CASE WHEN v ? 'temps_min' THEN (v->>'temps_min')::numeric ELSE temps_min END,
      mo_base     = CASE WHEN v ? 'mo_base' THEN (v->>'mo_base')::numeric
                         WHEN v ? 'mo' AND (CASE WHEN v ? 'mode' THEN v->>'mode' ELSE mode END) = 'base'
                           THEN (v->>'mo')::numeric * _ot_parametre('taux_base') / _ot_parametre('taux_horaire')
                         ELSE mo_base END,
      mo          = CASE WHEN v ? 'mo' THEN (v->>'mo')::numeric ELSE mo END,
      prix_piece  = CASE WHEN v ? 'prix_piece' THEN (v->>'prix_piece')::numeric ELSE prix_piece END,
      mo_plafond  = CASE WHEN v ? 'mo_plafond' THEN (v->>'mo_plafond')::numeric ELSE mo_plafond END,
      modifie_le  = now()
     WHERE ref = v_cle;
    IF EXISTS (SELECT 1 FROM ot_references WHERE ref = v_cle AND (
         (mode = 'temps' AND NOT coalesce(temps_min, 0) > 0) OR
         (mode = 'base'  AND mo_base IS NULL) OR
         (mode = 'impose' AND mo IS NULL))) THEN
      RAISE EXCEPTION USING MESSAGE = 'Mode incomplet : indiquez le prix';
    END IF;
    UPDATE ot_references SET
      mo_base = CASE WHEN mode = 'temps' THEN ceil(temps_min * _ot_parametre('taux_base') / 60) ELSE mo_base END,
      mo = CASE WHEN mode IN ('temps', 'base', 'heure', 'minute')
                THEN _ot_mo_calculee(mode, temps_min, mo_base, _ot_parametre('taux_horaire'), _ot_parametre('taux_base'))
                WHEN mode IS NULL THEN NULL ELSE mo END
     WHERE ref = v_cle;
    SELECT to_jsonb(r) INTO v_apres FROM ot_references r WHERE r.ref = v_cle;
  ELSIF p_type = 'forfait' THEN
    IF v ? 'type' AND coalesce(v->>'type', '') NOT IN ('module', 'container', 'etabli') THEN
      RETURN jsonb_build_object('ok', false, 'message', 'Type de forfait inconnu');
    END IF;
    IF coalesce((v->>'creer')::boolean, false) THEN
      -- Création (2026-11-30) : code libre, en majuscules, qui ne doit se confondre avec rien d'autre sur une fiche.
      v_cle := upper(v_cle);
      IF v_cle !~ '^[A-Z0-9][A-Z0-9-]{0,11}$' THEN
        RETURN jsonb_build_object('ok', false, 'message', 'Code invalide : lettres, chiffres et tirets, 12 caractères au plus');
      END IF;
      IF EXISTS (SELECT 1 FROM ot_forfaits WHERE upper(lettre) = v_cle) THEN
        RETURN jsonb_build_object('ok', false, 'message', 'Ce code de forfait existe déjà : ' || v_cle);
      END IF;
      IF EXISTS (SELECT 1 FROM ot_references WHERE upper(ref) = v_cle) OR EXISTS (SELECT 1 FROM stock_articles WHERE upper(ref) = v_cle) THEN
        RETURN jsonb_build_object('ok', false, 'message', 'Ce code est déjà une référence de pièce : ' || v_cle);
      END IF;
      IF btrim(coalesce(v->>'intitule', '')) = '' THEN
        RETURN jsonb_build_object('ok', false, 'message', 'Intitulé manquant');
      END IF;
      IF NOT v ? 'type' THEN
        RETURN jsonb_build_object('ok', false, 'message', 'Type manquant (module, container ou établi)');
      END IF;
      IF jsonb_typeof(v->'mo') IS DISTINCT FROM 'number' THEN
        RETURN jsonb_build_object('ok', false, 'message', 'Main-d''œuvre manquante');
      END IF;
      INSERT INTO ot_forfaits (lettre, intitule, type, mo_base, mo, prix_piece, ordre, modifie_le)
      VALUES (v_cle, btrim(v->>'intitule'), v->>'type', 0, 0, 0,
              (SELECT coalesce(max(ordre), 0) + 10 FROM ot_forfaits WHERE type = v->>'type'), now());
      v_avant := NULL;
    ELSE
      SELECT to_jsonb(f) INTO v_avant FROM ot_forfaits f WHERE f.lettre = v_cle;
      IF v_avant IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'message', 'Forfait inconnu : ' || v_cle);
      END IF;
    END IF;
    UPDATE ot_forfaits SET
      intitule   = CASE WHEN v ? 'intitule' AND btrim(coalesce(v->>'intitule', '')) <> '' THEN btrim(v->>'intitule') ELSE intitule END,
      type       = CASE WHEN v ? 'type' THEN v->>'type' ELSE type END,
      mo_base    = CASE WHEN v ? 'mo' THEN coalesce((v->>'mo')::numeric, 0) * _ot_parametre('taux_base') / _ot_parametre('taux_horaire')
                        WHEN v ? 'mo_base' THEN coalesce((v->>'mo_base')::numeric, 0) ELSE mo_base END,
      prix_piece = CASE WHEN v ? 'prix_piece' THEN coalesce((v->>'prix_piece')::numeric, 0) ELSE prix_piece END,
      modifie_le = now()
     WHERE lettre = v_cle;
    UPDATE ot_forfaits SET mo = _ot_arrondi_sup(mo_base * _ot_parametre('taux_horaire') / _ot_parametre('taux_base'))
     WHERE lettre = v_cle;
    SELECT to_jsonb(f) INTO v_apres FROM ot_forfaits f WHERE f.lettre = v_cle;
  ELSIF p_type = 'parametre' THEN
    SELECT to_jsonb(p) INTO v_avant FROM ot_parametres p WHERE p.cle = v_cle;
    IF v_avant IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'message', 'Paramètre inconnu : ' || v_cle);
    END IF;
    IF jsonb_typeof(v->'valeur') <> 'number' OR (v->>'valeur')::numeric <= 0 THEN
      RETURN jsonb_build_object('ok', false, 'message', 'Valeur invalide');
    END IF;
    IF v_cle IN ('taux_horaire', 'taux_base') THEN
      v_photo := _ot_photo_tarifs(p_par, 'Avant le passage du ' || CASE v_cle WHEN 'taux_horaire' THEN 'taux horaire' ELSE 'taux de base' END
                 || ' de ' || (v_avant->>'valeur') || ' à ' || (v->>'valeur') || ' €/h');
    END IF;
    UPDATE ot_parametres SET valeur = (v->>'valeur')::numeric WHERE cle = v_cle;
    IF v_cle IN ('taux_horaire', 'taux_base') THEN
      v_n := _ot_recalculer_tarifs();
    END IF;
    SELECT to_jsonb(p) INTO v_apres FROM ot_parametres p WHERE p.cle = v_cle;
    v_apres := v_apres || jsonb_build_object('tarifs_recalcules', v_n, 'photo', v_photo);
  ELSE
    RETURN jsonb_build_object('ok', false, 'message', 'Type inconnu : ' || coalesce(p_type, '?'));
  END IF;

  INSERT INTO ot_tarifs_journal (par, type, cle, avant, apres)
  VALUES (btrim(coalesce(p_par, '')), p_type, v_cle, v_avant, v_apres);
  RETURN jsonb_build_object('ok', true, 'avant', v_avant, 'apres', v_apres, 'recalcules', v_n);
EXCEPTION WHEN raise_exception THEN
  RETURN jsonb_build_object('ok', false, 'message', SQLERRM);
END;
$function$;

-- Droits inchangés (CREATE OR REPLACE les garde) : rappel, clé secrète seulement.
REVOKE ALL ON FUNCTION public.ot_tarif_modifier(text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ot_tarif_modifier(text, text, jsonb, text) TO service_role;
REVOKE ALL ON FUNCTION public.ot_tarifs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ot_tarifs() TO service_role;
REVOKE ALL ON FUNCTION public._ot_photo_tarifs(text, text) FROM PUBLIC, anon, authenticated;
