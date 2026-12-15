# Motuka Admin — API Preview du pilote téléphone W4

La route `PATCH /api/admin/field-missions/[id]` permet l’affectation par un admin ou manager et l’acceptation par l’agent affecté. En Preview, elle se limite aux missions de la fenêtre de recette indiquée. Aucun accès Production n’est ajouté.

Configurer uniquement le déploiement Preview Admin de recette. Sur la branche Preview Commerce réservée au pilote, faire correspondre `WHATSAPP_FIREBASE_PROJECT_ID` et le projet déclaré dans le secret `FIREBASE_SERVICE_ACCOUNT_KEY` au même projet isolé. Côté Admin, utiliser un compte de service dédié à ce projet, et des comptes Auth de test dont les rôles sont définis côté serveur. La création de comptes et l’interface utilisateur ne font pas partie de ce raccordement.

| Variable Preview Admin | Valeur |
| --- | --- |
| `WHATSAPP_ADMIN_MISSIONS_PILOT_ENABLED` | `true` |
| `WHATSAPP_ADMIN_MISSIONS_PILOT_PROJECT_ID` | ID du projet Firebase isolé, distinct du projet de l’application Admin |
| `WHATSAPP_ADMIN_MISSIONS_PILOT_SERVICE_ACCOUNT_JSON` | Identifiants du compte de service du projet isolé, injectés en tant que secret dans Vercel |
| `WHATSAPP_ADMIN_MISSIONS_PILOT_KEY` | Valeur `pilotKey` calculée par le serveur Commerce pour cette fenêtre |
| `WHATSAPP_ADMIN_MISSIONS_PILOT_START_MS` | Début en millisecondes, égal à `WHATSAPP_PREVIEW_TEST_START_MS` côté Commerce |
| `WHATSAPP_ADMIN_MISSIONS_PILOT_END_MS` | Fin en millisecondes, égale à `WHATSAPP_PREVIEW_TEST_EXPIRES_MS` côté Commerce |

La clé est déterminée par `previewPhoneFixture(env, config, now).pilotKey` côté Commerce, dans la fenêtre active, à partir du compte, des deux numéros autorisés et des limites de la fenêtre. Ne publier ni les paramètres privés de la fonction ni les identifiants Firebase. Les deux applications doivent convenir de la clé et de la fin de fenêtre avant l’affectation.

L’agent s’authentifie auprès du projet de recette. Son jeton de la session est envoyé dans l’en-tête Authorization Bearer. La route utilise le même projet pour vérifier le jeton, lire les rôles et enregistrer la mission. Toute affectation hors de la fenêtre ou sur une mission ordinaire est refusée. Le contrat HTTP de la route émulateur est conservé.

Le rôle serveur `field_agent` s’applique uniquement aux comptes d’agent de la recette. L’acceptation écrit un événement dans la file privée du pilote. Commerce doit consommer cette file avant la fin de la fenêtre pour vérifier les confirmations sur les téléphones autorisés.
