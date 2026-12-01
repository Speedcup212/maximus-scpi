# Instantanés de production des Edge Functions — 01/12/2026

Ticket : #459. Objet : rotation de la clé secrète `secretkey` (`sb_secret_PArih…`),
exposée en clair dans Netlify jusqu'au 01/12.

## Pourquoi

Ces 13 fonctions lisent `SUPABASE_SERVICE_ROLE_KEY`. C'est une variable réservée de
Supabase, non modifiable, qui fournit aujourd'hui la clé `secretkey`. Tant qu'elles la
lisent, `secretkey` ne peut pas être supprimée sans risque.

La version déployée le 01/12 (`supabase/functions/<nom>/index.ts`) ne diffère de la
production que par la lecture de la clé :
`readServiceKey((k)=>Deno.env.get(k),"scpi_agents")` au lieu de
`Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||''`, plus l'import de `../_shared/serviceKey.ts`.

## Preuve (vérifiable)

Pour chaque fonction :
1. l'empreinte `ezbr_sha256` de production au 01/12 est identique à celle de la capture
   du 30/11 (`scripts/security/revocationBlockersVerification.json`, PR #486) ;
2. le fichier de ce dossier est la source patchée, débarrassée du patch de clé ; son
   SHA-256 est identique à l'`entrypointSha256` capturé en production.

Donc : version déployée = octets de production + patch de clé, rien d'autre.

## Restauration

Redéployer le fichier de ce dossier sous le même nom, `verify_jwt=false`, point d'entrée
unique `index.ts`. Ces fichiers n'ont aucune dépendance locale.
