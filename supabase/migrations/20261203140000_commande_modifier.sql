-- 2026-12-03 (demande de Hugo) : corriger une commande LOXAM déjà enregistrée sans l'annuler ni la réimporter
-- (n° d'affaire mal saisi « 2029-CONTA078 », « 2026CONTA-071 », « 2026-CONTA » ; date ou agence manquante).
-- Champs modifiables : affaire, date_commande, date_souhaitee, client (agence, 4 chiffres). Le reste (n°, module, montant,
-- PDF) ne bouge pas : une erreur là-dessus = annuler puis réimporter. Trace : modifie_par / modifie_le.
-- Une commande déjà exportée dans EBP reste « exportée » : la PWA rappelle de corriger aussi EBP.

ALTER TABLE public.commandes_loxam ADD COLUMN modifie_par text;
ALTER TABLE public.commandes_loxam ADD COLUMN modifie_le timestamptz;

CREATE OR REPLACE FUNCTION public.commande_modifier(p_id bigint, p jsonb, p_par text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_row     commandes_loxam;
  v_affaire text := upper(btrim(coalesce(p->>'affaire', '')));
  v_client  text := btrim(coalesce(p->>'client', ''));
  v_dc      date;
  v_ds      date;
BEGIN
  SELECT * INTO v_row FROM commandes_loxam WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'message', 'Commande introuvable'); END IF;
  IF v_row.statut = 'annulee' THEN RETURN jsonb_build_object('ok', false, 'message', 'Commande annulée : non modifiable'); END IF;
  IF v_affaire <> '' AND v_affaire !~ '^\d{4}-[A-Z]*\d{1,5}$' THEN
    RETURN jsonb_build_object('ok', false, 'message', 'N° d''affaire attendu sous la forme 2026-098 ou 2026-CONTA071 : « ' || v_affaire || ' »');
  END IF;
  IF v_client ~ '^\d{1,4}$' THEN v_client := lpad(v_client, 4, '0'); END IF;
  IF v_client <> '' AND v_client !~ '^\d{4}$' THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Agence attendue sur 4 chiffres : « ' || v_client || ' »');
  END IF;
  BEGIN
    v_dc := nullif(btrim(coalesce(p->>'date_commande', '')), '')::date;
    v_ds := nullif(btrim(coalesce(p->>'date_souhaitee', '')), '')::date;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Date illisible');
  END;
  UPDATE commandes_loxam
     SET affaire = nullif(v_affaire, ''), client = nullif(v_client, ''),
         date_commande = v_dc, date_souhaitee = v_ds,
         modifie_par = nullif(btrim(coalesce(p_par, '')), ''), modifie_le = now()
   WHERE id = p_id
  RETURNING * INTO v_row;
  RETURN jsonb_build_object('ok', true, 'commande', to_jsonb(v_row));
END;
$function$;

REVOKE ALL ON FUNCTION public.commande_modifier(bigint, jsonb, text) FROM PUBLIC, anon, authenticated;
