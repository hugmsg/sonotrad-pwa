-- 2026-12-02 (demande de Hugo) : activité « Chiffrage » de LOXAM — devis AVANT travaux (établis surtout ;
-- un module ou un container peut être chiffré exceptionnellement, à titre indicatif).
-- Table SÉPARÉE des fiches OT : la fiche OT ne sera créée qu'à la commande (étape suivante).
-- Un devis par passage : n° DEV-AAAA-NNN (suite par année) ; modifiable tant qu'il n'est pas commandé ;
-- un devis déjà envoyé puis modifié repart en brouillon sous le même n°, indice B, C…
-- Prix : grille ot_forfaits (type = modèle du devis) relue AU SERVEUR à chaque enregistrement, puis figée
-- dans les lignes (copie des prix appliqués : un devis ancien ne bouge jamais).
-- Accès : clé secrète seulement (masterfile, actions chf_*), comme les fiches d'opérations.

CREATE TABLE public.chiffrages (
  id             bigserial PRIMARY KEY,
  numero         text NOT NULL,                    -- DEV-2026-001
  indice         text NOT NULL DEFAULT '',          -- '' puis B, C… (devis envoyé puis modifié)
  code_planning  text NOT NULL,                    -- code SONOTRAD (dossier Drive « Dossier par module › CODE »)
  numero_parc    text,                             -- n° de parc LOXAM (n° de module)
  type_materiel  text,                             -- type lu au Planning / aux Arrivées (« ETABLI »…)
  modele         text NOT NULL DEFAULT 'etabli' CHECK (modele IN ('etabli', 'module', 'container')),
  agence         text,
  remarque       text,
  lignes         jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{lettre, intitule, prix_mo, prix_piece, mo, pc, montant}]
  total_mo       numeric(12,2) NOT NULL DEFAULT 0,
  total_pieces   numeric(12,2) NOT NULL DEFAULT 0,
  total_ht       numeric(12,2) NOT NULL DEFAULT 0,
  taux_tva       numeric(5,2)  NOT NULL DEFAULT 20,
  total_tva      numeric(12,2) NOT NULL DEFAULT 0,
  total_ttc      numeric(12,2) NOT NULL DEFAULT 0,
  statut         text NOT NULL DEFAULT 'brouillon'
                 CHECK (statut IN ('brouillon', 'envoye', 'commande', 'refuse', 'annule')),
  pdf            jsonb,                            -- { id, url, nom } sur Drive (dernier PDF fait)
  cree_par       text,
  cree_le        timestamptz NOT NULL DEFAULT now(),
  modifie_par    text,
  modifie_le     timestamptz NOT NULL DEFAULT now(),
  envoye_par     text,
  envoye_le      timestamptz,
  statut_par     text,                             -- commandé / refusé / annulé par…
  statut_le      timestamptz,
  motif          text,                             -- motif d'annulation ou de refus
  commande_ref   text                              -- n° de commande LOXAM (rempli par l'activité Commandes, plus tard)
);

CREATE UNIQUE INDEX chiffrages_numero ON public.chiffrages (numero);
-- Un seul devis en cours (brouillon / envoyé) par matériel
CREATE UNIQUE INDEX chiffrages_un_en_cours ON public.chiffrages (upper(code_planning)) WHERE statut IN ('brouillon', 'envoye');
CREATE INDEX chiffrages_code ON public.chiffrages (upper(code_planning));

ALTER TABLE public.chiffrages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.chiffrages FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.chiffrages_id_seq FROM PUBLIC, anon, authenticated;

-- Liste complète (quelques centaines de lignes au plus par an), du plus récent au plus ancien.
CREATE OR REPLACE FUNCTION public.chiffrages_liste()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id DESC), '[]'::jsonb) FROM chiffrages c;
$function$;

-- Création ou modification. p = { id?, code_planning, numero_parc, type_materiel, modele, agence, remarque,
--                                 lignes: [{lettre, mo: bool, pc: bool}] }
-- Les prix viennent de ot_forfaits (forfaits du type = modèle) : ce que la PWA envoie comme prix est ignoré.
CREATE OR REPLACE FUNCTION public.chiffrage_enregistrer(p jsonb, p_par text)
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
BEGIN
  IF v_code !~ '^[A-Z0-9]{4,12}$' THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Code matériel invalide : « ' || v_code || ' »');
  END IF;
  IF v_modele NOT IN ('etabli', 'module', 'container') THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Type de devis inconnu : ' || v_modele);
  END IF;

  -- Lignes cochées, aux prix ACTUELS de la grille, dans l'ordre de la grille
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'lettre', f.lettre, 'intitule', f.intitule,
           'prix_mo', round(coalesce(f.mo, 0), 2), 'prix_piece', round(coalesce(f.prix_piece, 0), 2),
           'mo', s.mo AND coalesce(f.mo, 0) > 0, 'pc', s.pc AND coalesce(f.prix_piece, 0) > 0,
           'montant', (CASE WHEN s.mo THEN round(coalesce(f.mo, 0), 2) ELSE 0 END)
                    + (CASE WHEN s.pc THEN round(coalesce(f.prix_piece, 0), 2) ELSE 0 END))
           ORDER BY f.ordre, f.lettre), '[]'::jsonb),
         coalesce(sum(CASE WHEN s.mo THEN round(coalesce(f.mo, 0), 2) ELSE 0 END), 0),
         coalesce(sum(CASE WHEN s.pc THEN round(coalesce(f.prix_piece, 0), 2) ELSE 0 END), 0)
    INTO v_lignes, v_mo, v_pc
    FROM (SELECT btrim(e->>'lettre') AS lettre,
                 coalesce((e->>'mo')::boolean, false) AS mo,
                 coalesce((e->>'pc')::boolean, false) AS pc
            FROM jsonb_array_elements(coalesce(p->'lignes', '[]'::jsonb)) e) s
    JOIN ot_forfaits f ON f.lettre = s.lettre AND f.type = v_modele
   WHERE (s.mo AND coalesce(f.mo, 0) > 0) OR (s.pc AND coalesce(f.prix_piece, 0) > 0);

  v_ht  := v_mo + v_pc;
  IF v_ht <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Aucune opération cochée');
  END IF;
  v_tva := round(v_ht * v_taux / 100, 2);

  IF v_id IS NOT NULL THEN
    SELECT * INTO v_old FROM chiffrages WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'message', 'Devis introuvable'); END IF;
    IF v_old.statut NOT IN ('brouillon', 'envoye') THEN
      RETURN jsonb_build_object('ok', false, 'message', 'Devis ' || v_old.numero || ' ' || CASE v_old.statut WHEN 'envoye' THEN 'envoyé' WHEN 'commande' THEN 'commandé' WHEN 'refuse' THEN 'refusé' WHEN 'annule' THEN 'annulé' ELSE v_old.statut END || ' : il ne se modifie plus');
    END IF;
    IF upper(v_old.code_planning) <> v_code THEN
      RETURN jsonb_build_object('ok', false, 'message', 'Le matériel d''un devis ne se change pas');
    END IF;
    v_indice := v_old.indice;
    -- Déjà envoyé : il repart en brouillon avec l'indice suivant (B, C…), seulement si le chiffrage change
    IF v_old.statut = 'envoye' AND (v_old.lignes <> v_lignes OR coalesce(v_old.remarque, '') <> coalesce(btrim(p->>'remarque'), '')) THEN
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
        pdf    = CASE WHEN v_old.lignes = v_lignes AND coalesce(v_old.remarque, '') = coalesce(btrim(p->>'remarque'), '')
                      THEN v_old.pdf ELSE NULL END,   -- PDF à refaire si le chiffrage a changé
        modifie_par = p_par, modifie_le = now()
      WHERE id = v_id RETURNING * INTO v_row;
    RETURN to_jsonb(v_row) || jsonb_build_object('ok', true, 'nouvel_indice', v_indice <> v_old.indice);
  END IF;

  -- Création : un seul devis en cours par matériel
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

-- PDF déposé sur Drive par masterfile.
CREATE OR REPLACE FUNCTION public.chiffrage_pdf(p_id bigint, p_pdf jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE chiffrages SET pdf = p_pdf WHERE id = p_id RETURNING to_jsonb(chiffrages.*) || jsonb_build_object('ok', true);
$function$;

-- Changement d'état :
--   envoye   : depuis brouillon (mail parti, PDF obligatoire)
--   commande : depuis envoye (la commande LOXAM arrive) — ou brouillon (accord par un autre canal)
--   refuse   : depuis envoye
--   annule   : depuis brouillon / envoye
--   brouillon: depuis refuse / annule… non : un devis refusé ou annulé reste tel quel (refaire un devis)
CREATE OR REPLACE FUNCTION public.chiffrage_statut(p_id bigint, p_statut text, p_par text, p_motif text DEFAULT NULL)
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
  RETURN to_jsonb(v) || jsonb_build_object('ok', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.chiffrages_liste() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.chiffrage_enregistrer(jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.chiffrage_pdf(bigint, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.chiffrage_statut(bigint, text, text, text) FROM PUBLIC, anon, authenticated;
