-- 2026-12-02 (demande de Hugo) : activité « Commandes » — validation de chiffrage.
-- Une commande LOXAM de reconditionnement pour un matériel chiffré (établi surtout) est le même bon que pour un module :
-- importée par Reconditionnement › Commandes, passée dans l'export EBP. Seul le contrôle change : son montant est
-- comparé au DEVIS (table chiffrages) et non à l'OT ; à l'enregistrement, le devis passe « commandé » avec le n° de la
-- commande (chiffrage_commander) ; une commande annulée le remet « envoyé » (chiffrage_decommander).

-- Devis d'un matériel : par code SONOTRAD s'il est connu, sinon par n° de parc (n° de module des Commentaires).
-- Brouillon / envoyé / commandé ; le plus récent.
CREATE OR REPLACE FUNCTION public._commande_devis(p_code text, p_ref text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('id', c.id, 'numero', c.numero || CASE WHEN c.indice <> '' THEN '-' || c.indice ELSE '' END,
                            'total', c.total_ht, 'code', upper(c.code_planning), 'statut', c.statut,
                            'commande_ref', c.commande_ref, 'modele', c.modele)
    FROM chiffrages c
   WHERE c.statut IN ('brouillon', 'envoye', 'commande')
     AND ((p_code <> '' AND upper(btrim(c.code_planning)) = upper(p_code))
       OR (p_code = '' AND p_ref <> '' AND upper(btrim(c.numero_parc)) = upper(p_ref)))
   ORDER BY c.id DESC
   LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.commandes_verifier(p_lignes jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'numero', l.numero,
           'deja', (SELECT jsonb_build_object('id', c.id, 'code', c.code_planning, 'le', c.cree_le, 'par', c.saisi_par)
                      FROM commandes_loxam c WHERE c.numero = l.numero AND c.statut <> 'annulee' LIMIT 1),
           'autres', (SELECT coalesce(jsonb_agg(c.numero ORDER BY c.id), '[]'::jsonb)
                        FROM commandes_loxam c
                       WHERE l.code <> '' AND upper(c.code_planning) = upper(l.code)
                         AND c.statut <> 'annulee' AND c.numero <> l.numero),
           'ot', public._commande_ot(l.code, l.ref),
           'devis', public._commande_devis(l.code, l.ref)
         ) ORDER BY l.ord), '[]'::jsonb)
    FROM (SELECT ord,
                 btrim(coalesce(e->>'numero', '')) AS numero,
                 btrim(coalesce(e->>'ref_module', '')) AS ref,
                 btrim(coalesce(e->>'code', '')) AS code
            FROM jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) WITH ORDINALITY AS t(e, ord)) l;
$function$;

-- Commande enregistrée pour ce devis : il passe « commandé » (depuis brouillon ou envoyé) avec le n° de commande.
CREATE OR REPLACE FUNCTION public.chiffrage_commander(p_id bigint, p_commande text, p_par text)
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
  IF v.statut = 'commande' AND coalesce(v.commande_ref, '') NOT IN ('', btrim(p_commande)) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Devis ' || v.numero || ' déjà commandé (commande ' || v.commande_ref || ')');
  END IF;
  IF v.statut NOT IN ('brouillon', 'envoye', 'commande') THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Devis ' || v.numero || ' ' || v.statut);
  END IF;
  UPDATE chiffrages SET statut = 'commande', commande_ref = btrim(p_commande),
                        statut_par = coalesce(statut_par, p_par), statut_le = coalesce(statut_le, now())
   WHERE id = p_id RETURNING * INTO v;
  RETURN to_jsonb(v) || jsonb_build_object('ok', true);
END;
$function$;

-- Commande annulée : le devis qu'elle avait commandé repart « envoyé » (ou brouillon s'il n'avait jamais été envoyé).
CREATE OR REPLACE FUNCTION public.chiffrage_decommander(p_commande text, p_par text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v chiffrages;
BEGIN
  UPDATE chiffrages SET statut = CASE WHEN envoye_le IS NOT NULL THEN 'envoye' ELSE 'brouillon' END,
                        commande_ref = NULL, statut_par = NULL, statut_le = NULL
   WHERE statut = 'commande' AND commande_ref = btrim(p_commande)
  RETURNING * INTO v;
  IF v.id IS NULL THEN RETURN jsonb_build_object('ok', true, 'aucun', true); END IF;
  RETURN to_jsonb(v) || jsonb_build_object('ok', true);
END;
$function$;

REVOKE ALL ON FUNCTION public._commande_devis(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.commandes_verifier(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.chiffrage_commander(bigint, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.chiffrage_decommander(text, text) FROM PUBLIC, anon, authenticated;
