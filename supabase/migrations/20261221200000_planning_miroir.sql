-- Planning LOXAM → Supabase, étape 1 (2026-12-21) : MIROIR du Google Sheet « Planning Sonotrad ».
-- Le Sheet reste la référence : masterfile (planning_miroir.js) recopie ici Planning, Planning archive et Arrivées.
-- Journal des saisies faites à la main dans le Sheet (projet planning) pour recenser ce que la PWA ne sait pas encore faire.
-- Signal « le Planning a changé » lisible par la PWA (actualisation en direct, sans ouvrir les données).

CREATE TABLE public.planning_lignes (
  feuille            text        NOT NULL CHECK (feuille IN ('planning', 'archive')),
  cle                text        NOT NULL,            -- code interne (B), « CODE#2 » pour un doublon plus bas
  rang               integer     NOT NULL,            -- ordre dans la feuille (1 = 1re ligne de données)
  ligne              integer,                         -- n° de ligne du Sheet
  slct               boolean     NOT NULL DEFAULT false,   -- A
  code               text        NOT NULL,            -- B
  chantier           text,                            -- C (destination / agence en clair)
  agence             text,                            -- D
  code_module        text,                            -- E
  modele             text,                            -- F
  description        text,                            -- G (travaux)
  date_cible         text,                            -- H (semaine)
  debut              timestamptz,                     -- I
  fin                timestamptz,                     -- J
  livraison_prevue   date,                            -- K
  livraison_note     text,                            -- note de K (consigne de livraison)
  grutage            boolean     NOT NULL DEFAULT false,   -- L
  en_cours           boolean     NOT NULL DEFAULT false,   -- M
  a_controler        boolean     NOT NULL DEFAULT false,   -- N
  termine            boolean     NOT NULL DEFAULT false,   -- O
  mail               boolean     NOT NULL DEFAULT false,   -- P
  cmd                boolean     NOT NULL DEFAULT false,   -- Q
  parti              boolean     NOT NULL DEFAULT false,   -- R
  de_cote            boolean     NOT NULL DEFAULT false,   -- S
  code_demande       text,                            -- T
  commande           text,                            -- U
  lv                 text,                            -- V
  lien_dossier       text,                            -- lien de B
  brut               jsonb       NOT NULL,            -- A:V telles que lues
  empreinte          text        NOT NULL,
  cree_le            timestamptz NOT NULL DEFAULT now(),
  maj_le             timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (feuille, cle)
);
CREATE INDEX planning_lignes_code ON public.planning_lignes (code);

CREATE TABLE public.arrivees (
  cle                text        PRIMARY KEY,         -- code (A), « CODE#2 » pour un doublon plus bas
  rang               integer     NOT NULL,
  ligne              integer,
  code               text        NOT NULL,            -- A
  type               text,                            -- B
  num_module         text,                            -- C
  plaques            text,                            -- D
  num_serie          text,                            -- E
  chauffeur          text,                            -- F
  lv                 text,                            -- G
  date_arrivee       date,                            -- H
  agence             text,                            -- I
  bt                 text,                            -- J
  pastille           text,                            -- K
  destination        text,                            -- L
  commentaire        text,                            -- M
  longueur_ml        numeric,                         -- N
  parti              boolean     NOT NULL DEFAULT false,   -- O
  saisi_par          text,                            -- P
  lien_reception     text,                            -- lien de A
  brut               jsonb       NOT NULL,
  empreinte          text        NOT NULL,
  cree_le            timestamptz NOT NULL DEFAULT now(),
  maj_le             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX arrivees_code ON public.arrivees (code);

CREATE TABLE public.planning_saisies (
  id                 bigserial   PRIMARY KEY,
  le                 timestamptz NOT NULL DEFAULT now(),
  par                text,
  feuille            text,
  plage              text,
  colonne            integer,
  ligne              integer,
  nb_cellules        integer,
  code               text,
  avant              text,
  apres              text,
  genre              text        NOT NULL DEFAULT 'saisie'     -- saisie | INSERT_ROW | REMOVE_ROW | …
);
CREATE INDEX planning_saisies_le ON public.planning_saisies (le);

CREATE TABLE public.planning_miroir_etat (
  feuille            text        PRIMARY KEY,
  synchro_le         timestamptz,
  lignes             integer,
  ecrites            integer,
  retirees           integer,
  sans_code          integer,
  doublons           integer,
  duree_ms           integer,
  erreur             text
);

CREATE TABLE public.planning_signal (
  id                 smallint    PRIMARY KEY CHECK (id = 1),
  maj_le             timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.planning_signal (id) VALUES (1);

ALTER TABLE public.planning_lignes      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.arrivees             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.planning_saisies     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.planning_miroir_etat ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.planning_signal      ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.planning_lignes, public.arrivees, public.planning_saisies, public.planning_miroir_etat, public.planning_signal
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.planning_saisies_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.planning_lignes, public.arrivees, public.planning_saisies, public.planning_miroir_etat, public.planning_signal
  TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.planning_saisies_id_seq TO service_role;

-- Le signal (une date, rien d'autre) est lisible par la PWA, en direct
GRANT SELECT (id, maj_le) ON public.planning_signal TO anon, authenticated;
CREATE POLICY planning_signal_lecture ON public.planning_signal FOR SELECT TO anon, authenticated USING (true);
ALTER PUBLICATION supabase_realtime ADD TABLE public.planning_signal;

-- Empreintes connues d'une feuille : {cle: empreinte}
CREATE OR REPLACE FUNCTION public.planning_miroir_empreintes(p_feuille text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_object_agg(cle, empreinte), '{}'::jsonb) FROM (
    SELECT cle, empreinte FROM planning_lignes WHERE feuille = p_feuille AND p_feuille IN ('planning', 'archive')
    UNION ALL
    SELECT cle, empreinte FROM arrivees WHERE p_feuille = 'arrivees') x;
$function$;

-- Lignes nouvelles ou changées (p_lignes), puis, avec p_ordre (toutes les clés dans l'ordre de la feuille) :
-- rangs remis à jour et lignes disparues retirées. Le signal avance dès que quelque chose a changé.
CREATE OR REPLACE FUNCTION public.planning_miroir_appliquer(p_feuille text, p_lignes jsonb, p_ordre jsonb DEFAULT NULL,
                                                            p_etat jsonb DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ecrites  integer := 0;
  v_retirees integer := 0;
BEGIN
  IF p_feuille NOT IN ('planning', 'archive', 'arrivees') THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Feuille inconnue : ' || coalesce(p_feuille, ''));
  END IF;

  IF jsonb_typeof(p_lignes) = 'array' AND jsonb_array_length(p_lignes) > 0 THEN
    IF p_feuille = 'arrivees' THEN
      INSERT INTO arrivees AS a (cle, rang, ligne, code, type, num_module, plaques, num_serie, chauffeur, lv, date_arrivee, agence,
                                 bt, pastille, destination, commentaire, longueur_ml, parti, saisi_par, lien_reception, brut, empreinte)
      SELECT r.cle, r.rang, r.ligne, r.code, r.type, r.num_module, r.plaques, r.num_serie, r.chauffeur, r.lv, r.date_arrivee, r.agence,
             r.bt, r.pastille, r.destination, r.commentaire, r.longueur_ml, coalesce(r.parti, false), r.saisi_par, r.lien_reception,
             r.brut, r.empreinte
        FROM jsonb_populate_recordset(NULL::arrivees, p_lignes) r
      ON CONFLICT (cle) DO UPDATE SET
        rang = EXCLUDED.rang, ligne = EXCLUDED.ligne, code = EXCLUDED.code, type = EXCLUDED.type, num_module = EXCLUDED.num_module,
        plaques = EXCLUDED.plaques, num_serie = EXCLUDED.num_serie, chauffeur = EXCLUDED.chauffeur, lv = EXCLUDED.lv,
        date_arrivee = EXCLUDED.date_arrivee, agence = EXCLUDED.agence, bt = EXCLUDED.bt, pastille = EXCLUDED.pastille,
        destination = EXCLUDED.destination, commentaire = EXCLUDED.commentaire, longueur_ml = EXCLUDED.longueur_ml,
        parti = EXCLUDED.parti, saisi_par = EXCLUDED.saisi_par, lien_reception = EXCLUDED.lien_reception, brut = EXCLUDED.brut,
        empreinte = EXCLUDED.empreinte, maj_le = now()
      WHERE a.empreinte IS DISTINCT FROM EXCLUDED.empreinte;
    ELSE
      INSERT INTO planning_lignes AS p (feuille, cle, rang, ligne, slct, code, chantier, agence, code_module, modele, description,
                                        date_cible, debut, fin, livraison_prevue, livraison_note, grutage, en_cours, a_controler,
                                        termine, mail, cmd, parti, de_cote, code_demande, commande, lv, lien_dossier, brut, empreinte)
      SELECT p_feuille, r.cle, r.rang, r.ligne, coalesce(r.slct, false), r.code, r.chantier, r.agence, r.code_module, r.modele,
             r.description, r.date_cible, r.debut, r.fin, r.livraison_prevue, r.livraison_note, coalesce(r.grutage, false),
             coalesce(r.en_cours, false), coalesce(r.a_controler, false), coalesce(r.termine, false), coalesce(r.mail, false),
             coalesce(r.cmd, false), coalesce(r.parti, false), coalesce(r.de_cote, false), r.code_demande, r.commande, r.lv,
             r.lien_dossier, r.brut, r.empreinte
        FROM jsonb_populate_recordset(NULL::planning_lignes, p_lignes) r
      ON CONFLICT (feuille, cle) DO UPDATE SET
        rang = EXCLUDED.rang, ligne = EXCLUDED.ligne, slct = EXCLUDED.slct, code = EXCLUDED.code, chantier = EXCLUDED.chantier,
        agence = EXCLUDED.agence, code_module = EXCLUDED.code_module, modele = EXCLUDED.modele, description = EXCLUDED.description,
        date_cible = EXCLUDED.date_cible, debut = EXCLUDED.debut, fin = EXCLUDED.fin, livraison_prevue = EXCLUDED.livraison_prevue,
        livraison_note = EXCLUDED.livraison_note, grutage = EXCLUDED.grutage, en_cours = EXCLUDED.en_cours,
        a_controler = EXCLUDED.a_controler, termine = EXCLUDED.termine, mail = EXCLUDED.mail, cmd = EXCLUDED.cmd,
        parti = EXCLUDED.parti, de_cote = EXCLUDED.de_cote, code_demande = EXCLUDED.code_demande, commande = EXCLUDED.commande,
        lv = EXCLUDED.lv, lien_dossier = EXCLUDED.lien_dossier, brut = EXCLUDED.brut, empreinte = EXCLUDED.empreinte, maj_le = now()
      WHERE p.empreinte IS DISTINCT FROM EXCLUDED.empreinte;
    END IF;
    GET DIAGNOSTICS v_ecrites = ROW_COUNT;
  END IF;

  IF jsonb_typeof(p_ordre) = 'array' THEN
    IF p_feuille = 'arrivees' THEN
      DELETE FROM arrivees a WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_ordre) o(cle) WHERE o.cle = a.cle);
      GET DIAGNOSTICS v_retirees = ROW_COUNT;
      UPDATE arrivees a SET rang = o.n FROM jsonb_array_elements_text(p_ordre) WITH ORDINALITY o(cle, n)
       WHERE a.cle = o.cle AND a.rang IS DISTINCT FROM o.n::integer;
    ELSE
      DELETE FROM planning_lignes p WHERE p.feuille = p_feuille
         AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_ordre) o(cle) WHERE o.cle = p.cle);
      GET DIAGNOSTICS v_retirees = ROW_COUNT;
      UPDATE planning_lignes p SET rang = o.n FROM jsonb_array_elements_text(p_ordre) WITH ORDINALITY o(cle, n)
       WHERE p.feuille = p_feuille AND p.cle = o.cle AND p.rang IS DISTINCT FROM o.n::integer;
    END IF;
  END IF;

  IF v_ecrites + v_retirees > 0 THEN
    UPDATE planning_signal SET maj_le = now() WHERE id = 1;
  END IF;

  IF p_etat IS NOT NULL THEN
    INSERT INTO planning_miroir_etat AS e (feuille, synchro_le, lignes, ecrites, retirees, sans_code, doublons, duree_ms, erreur)
    VALUES (p_feuille, now(), (p_etat->>'lignes')::integer, (p_etat->>'ecrites')::integer + v_ecrites,
            v_retirees, (p_etat->>'sans_code')::integer, (p_etat->>'doublons')::integer, (p_etat->>'duree_ms')::integer,
            nullif(p_etat->>'erreur', ''))
    ON CONFLICT (feuille) DO UPDATE SET synchro_le = now(), lignes = EXCLUDED.lignes, ecrites = EXCLUDED.ecrites,
      retirees = EXCLUDED.retirees, sans_code = EXCLUDED.sans_code, doublons = EXCLUDED.doublons, duree_ms = EXCLUDED.duree_ms,
      erreur = EXCLUDED.erreur;
  END IF;

  RETURN jsonb_build_object('ok', true, 'ecrites', v_ecrites, 'retirees', v_retirees);
END;
$function$;

REVOKE ALL ON FUNCTION public.planning_miroir_empreintes(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.planning_miroir_appliquer(text, jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.planning_miroir_empreintes(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.planning_miroir_appliquer(text, jsonb, jsonb, jsonb) TO service_role;
