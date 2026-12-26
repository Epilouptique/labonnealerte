# Canal agenda

Troisième canal de diffusion, à côté de l'email et du push : chaque alerte suivie devient un événement. Réglage dans Mon compte, tuile Notifications (interrupteur « Agenda »). Désactivé par défaut, indépendant des deux autres canaux.

## Deux voies

| Voie | Agendas | Délai | Réglage serveur |
|---|---|---|---|
| Flux iCal privé (`/agenda/<jeton>.ics`) | Google, Apple, Outlook.com, Microsoft 365, Proton, Thunderbird, Nextcloud… | Celui de l'agenda : Google 8 à 24 h, Outlook environ 3 h (parfois plus de 24 h), Apple 1 à 3 h | Aucun |
| Connexion directe à Google Agenda | Google | 2 minutes | `GOOGLE_CALENDAR_ENABLED=true` + console Google |

**Sur téléphone, l'app Google Agenda ne sait pas s'abonner à une adresse** (aide Google : ordinateur obligatoire). Les apps ne proposent donc Google que par la connexion directe. Sur iPhone, « Calendrier Apple » demande l'app Calendrier d'Apple ; si elle a été supprimée, iOS propose de la réinstaller, et `canOpenURL` ne permet pas de le savoir d'avance.

Le délai du flux est décidé par l'agenda, pas par nous. Le flux annonce une heure (`REFRESH-INTERVAL`), que Google et Outlook ignorent. C'est la raison d'être de la connexion directe.

Écartés : Microsoft Graph (même principe que Google, à ajouter si la demande existe : il faut une application Azure) et l'écriture directe chez Apple (aucune API ; CalDAV exigerait un mot de passe d'application iCloud).

## Quelle alerte devient quoi

Comptage du 23/12/2026 sur les 266 sources surveillées et activées dans `init.sql`.

| Nature | Sources | Événement |
|---|---|---|
| `date` | 129 : 115 sources calculées (`calendar-factory`) et 14 autres (vacances scolaires, jours fériés, prénoms, rappel personnalisé, Tempo, ISS, lancements…) | Posé sur la date annoncée, pas sur le jour de l'annonce |
| `period` | 13 : vigilance météo, météo Belgique/Suisse/Québec/Europe, EcoWatt, EcoGaz, VigiEau, indice UV, jeux Epic et GOG, ours, Leboncoin | Du début à la fin annoncés. Si la source ne donne pas de fin (cas courant de Leboncoin), traité en `instant` |
| `instant` | 124 : statuts de services, nouvelles versions, retours en stock, séismes, rappels produits, veilles… | 30 minutes, au moment des faits ou du déclenchement |

- Les 115 sources calculées sont inscrites **un an à l'avance**, dès l'abonnement. Les 14 autres apparaissent quand l'alerte part (préavis de la source).
- Une alerte **déjà en cours** quand l'abonné active l'agenda, connecte Google ou s'abonne est rattrapée (`catchUp`) si elle porte une date ou une période encore ouverte ; un `instant` passé ne l'est pas. Le poller garde le dernier résultat actif en mémoire (`noteCurrent`). Délai : à la connexion et à chaque lecture du flux ; sinon au passage horaire vers Google.
- Les échéances personnelles (« Tâche à échéance », mode date) sont inscrites à leur date.
- Les événements municipaux suivent `starts_at` / `ends_at` ; sans début, au moment de l'envoi.
- Période : la fin suit la source tant que l'alerte est active, et se cale sur maintenant quand elle s'arrête. Au-delà de 31 jours, traitée en `instant`.
- `DISPLAY_UNTIL` (`server/calendar-entries.js`) liste les sources dont `until` n'est qu'une durée d'affichage de la carte (séismes, cours, INSEE…). Une nouvelle source de ce genre doit y être ajoutée.
- Réglage « Seulement les alertes datées » : retire les `instant`.
- Désabonnement ou pause : les dates futures disparaissent, le passé reste.
- Les événements sont marqués « disponible » : ils ne bloquent pas de créneau. Aucun rappel n'est posé.

**Écrire une nouvelle source datée** : `calendar-factory` fait tout. Sinon, ajouter au résultat de `check()` / `checkWithParams()` le champ facultatif `event: { start, end? }`, la date réelle, puisque `since` est l'ouverture de la fenêtre d'annonce.

## Code

| Fichier | Rôle |
|---|---|
| `server/calendar-entries.js` | Règles ci-dessus, écriture (`recordAlert`, `syncEpisode`, `catchUp`), lecture (`buildEntries`) |
| `server/ics.js` | Rendu iCalendar |
| `server/google-calendar.js` | OAuth, chiffrement, synchronisation |
| `server/routes/calendar.js` | API, flux, retour OAuth |
| `public/js/calendar.js` | Réglage dans Mon compte |

`deliverToSubscribers` (`server/notify-delivery.js`) écrit dans `calendar_entries` pour les abonnés opt-in, sans tenir compte des heures de veille (un événement ne réveille personne) ni de `notify_channel`. Une panne de l'agenda n'empêche ni email ni push.

Tables : `calendar_entries`, `calendar_google`, `calendar_google_events` ; colonnes `subscribers.calendar_enabled`, `calendar_scope`, `calendar_feed_key`. Conservation : 180 jours après la fin.

## Sécurité

- L'adresse du flux est un secret : clé aléatoire en base et signature HMAC (`TOKEN_HASH_SECRET`) absente de la base. « Réinitialiser » (site seulement) révoque l'ancienne. Jamais mise en cache (`no-store`), non indexée.
- Changer `TOKEN_HASH_SECRET` invalide toutes les adresses de flux et les connexions Google.
- Google : droit `calendar.app.created`, limité aux agendas créés par LaBonneAlerte. Jeton chiffré (AES-256-GCM) et révoqué à la déconnexion ou à la suppression du compte. Le `state` OAuth est lié au navigateur par cookie sur le site. Dans les apps, le retour de Google rend le code à l'app (`labonnealerte://agenda`), qui le renvoie avec sa session à `POST /api/my-alerts/calendar/google/finish` : le compte qui finit doit être celui qui a commencé.

## Mise en service

1. Déployer, puis `node server/db/migrate.js`. Entre les deux, email et push fonctionnent normalement et la tuile agenda reste absente.
2. Vérifier qu'un vrai flux s'ajoute dans Google Agenda et Outlook en production (Cloudflare ne doit pas bloquer leurs robots sur `/agenda/`).

Pour la connexion directe Google, en plus, dans la console Google Cloud du projet OAuth existant :

1. Activer « Google Calendar API ».
2. Ajouter l'URI de redirection `https://labonnealerte.fr/auth/google-agenda/callback`.
3. Ajouter le droit `https://www.googleapis.com/auth/calendar.app.created` à l'écran de consentement, et suivre la validation si la console la demande.
4. Poser `GOOGLE_CALENDAR_ENABLED=true` sur Railway.

## Tests

`node scripts/test-canal-agenda.js` (sans base ni réseau).
