# Prospection : robots et canaux Telegram comme sources d'alertes (28/12/2026)

Prospection, puis vérification en réel des flux le soir même.

## Suite donnée (28/12, après appel réel des flux)

| Piste | Résultat |
|---|---|
| A. SNCF | **Faite.** Flux lu sans clé : 354 messages, 5 liés à une grève. Seuil : 5 régions en même temps. Sur 37 jours d'archive, la règle aurait envoyé une seule alerte, le 11/12, la veille d'une grève touchant 5 régions |
| B. Info trafic de mon réseau | **Faite**, 20 réseaux qui publient vraiment. Écartés car vides ce soir-là : Montpellier, Rouen, Tours, Metz, Le Mans, Amiens, Évreux, Cannes, Valence, Vannes, Carcassonne |
| C. Jeux offerts | **Abandonnée.** 35 offres : 9 Epic (déjà couvert), 1 Steam, 0 GOG, 16 Itch.io et 9 diverses |
| D. TGV Max | Étudié, non codé : demande un formulaire départ + arrivée + date (voir la section D) |
| E. Grèves | Demande d'accord préparée le 28/12, à envoyer par Hugo ; rien n'est codé avant la réponse |

Les sections suivantes sont le rapport d'origine, écrit avant ces vérifications.

## Conclusion

**Ne pas brancher LaBonneAlerte sur Telegram, mais s'en servir comme catalogue d'idées.**
Les robots utiles repérés ne fabriquent pas l'information : ils interrogent une source web que l'on peut souvent lire directement.
Trois pistes sortent du lot : débloquer la carte SNCF sans clé, créer une carte « info trafic de mon réseau », créer une carte « jeux offerts, toutes plateformes ».

## 1. Ce que Telegram permet

| Voie | Techniquement | Règles | Verdict |
|---|---|---|---|
| Interroger le robot d'un tiers | Un robot ne lit un autre robot que si le mode « bot-to-bot » est activé : des deux côtés en privé, d'au moins un côté en groupe | Dépend du bon vouloir de chaque propriétaire | **Écarté** |
| Lire la page publique d'un canal (`t.me/s/nom`) | Oui : messages numérotés, sans compte | Telegram réserve l'accès aux contenus à un usage « ordinaire, légitime et prévu ». L'interdiction explicite du scraping vise l'IA ; les règles des développeurs de robots interdisent aussi l'aspiration de canaux publics pour constituer de gros jeux de données | **Zone grise, pas une fondation** |
| Compte Telegram automatisé | Possible | Repose sur un compte personnel (avis, non testé) | **Écarté** |
| Notre robot ajouté au canal par son propriétaire | Oui : un robot membre d'un canal en reçoit tous les messages | Données transmises volontairement ; informer clairement de l'usage | **Conforme, seule voie propre** |

Sources : [licence de contenu](https://telegram.org/tos/content-licensing), [règles développeurs, § 4.3](https://telegram.org/tos/bot-developers), [bot-to-bot](https://core.telegram.org/api/bots/bot-to-bot), [FAQ robots](https://core.telegram.org/bots/faq).

Robots.txt de `t.me` : **illisible lors du test**, donc pas de verdict favorable.

## 2. Pistes retenues (la source derrière le robot)

### A. Perturbations SNCF sans clé — priorité 1
- `sncf-perturbations` est muette depuis juillet, faute de `SNCF_API_KEY` (audit du 17/11).
- La SNCF publie ses alertes en open data (ODbL) : `https://proxy.transport.data.gouv.fr/resource/sncf-gtfs-rt-service-alerts` et `https://proxy.transport.data.gouv.fr/resource/sncf-siri-lite-situation-exchange` ([fiche](https://www.data.gouv.fr/datasets/horaires-sncf)).
- Aucune clé n'est mentionnée. Un tiers [archive ces alertes](https://www.data.gouv.fr/datasets/alertes-et-perturbations-sncf-jour-par-jour-texte-cause-trains-et-gares-concernes) toutes les 5 minutes, avec leur cause.
- **À vérifier avant de coder** : réponse réelle sans clé, présence du motif « grève », volume d'un jour normal.

### B. Info trafic de mon réseau — priorité 2
- Nouvelle carte paramétrée (choix du réseau), à partir des flux d'alertes GTFS-RT de transport.data.gouv.fr.
- Vus : [Amiens](https://transport.data.gouv.fr/resources/80709), [Évreux](https://transport.data.gouv.fr/resources/82730?locale=en), [Lyon TCL](https://www.data.gouv.fr/datasets/629f7d0c84ad27ea44540a7f) (autre format). Île-de-France : portail PRIM, conditions non vérifiées.
- Couvre aussi les grèves locales quand le réseau les annonce.
- Réserves : les flux d'Amiens et d'Évreux étaient vides (0 alerte) au moment du relevé, il faut mesurer lesquels sont vraiment alimentés ; licence non affichée sur ces deux fiches ; format binaire, donc une dépendance à ajouter.

### C. Jeux offerts, toutes plateformes — priorité 3
- Étend `epic-jeu-gratuit` et `gog-jeu-offert` à Steam et autres, avec choix de la plateforme.
- [GamerPower](https://www.gamerpower.com/api-read) : sans clé, usage commercial permis, **lien actif obligatoire**, 10 requêtes/s maximum.
- Alternative : [LootScraper](https://github.com/eikowagenknecht/lootscraper), robot Telegram libre (MIT) qui publie des flux RSS par plateforme, actifs au 28/12. Conditions des flux hébergés non précisées.
- À prévoir : dédoublonnage avec Epic et GOG, et filtre « jeu complet » (les contenus additionnels feraient du bruit).

### D. Places TGV Max / MAX JEUNE et SENIOR — à arbitrer
- Écartée en octobre parce que paramétrée, dans une phase qui ne cherchait que des cartes sans paramètre. L'objection ne vaut pas pour une carte paramétrée (trajet + date).
- [Jeu SNCF](https://ressources.data.sncf.com/explore/dataset/tgvmax/), mis à jour chaque matin, 30 jours glissants. Le robots.txt SNCF bloque `/api` et les téléchargements pour les robots génériques.
- Contournement propre : l'[archive quotidienne Train Nomade](https://www.data.gouv.fr/datasets/historique-des-disponibilites-tgv-max-max-jeune-et-max-senior-releve-chaque-jour) (ODbL, 1,7 Mo compressé, 347 666 lignes le 28/12). Dépend d'un tiers.
- Limites : une seule mise à jour par jour ; [Railax](https://www.data.gouv.fr/reuses/railax-les-trajets-tgvmax-a-0-eur) envoie déjà des e-mails sur ce sujet.
- **Mesure du 28/12 sur 34 jours d'archives** (nombre de jours où une date complète la veille rouvre) : Paris-Lyon 27, Paris-Marseille 23, Paris-Bordeaux 25, Paris-Nantes 30, Paris-Gap 11. En se limitant aux vendredis et dimanches : 13, 11, 12, 15 et 0. Une carte par trajet sans date serait donc du bruit.
- Le bon signal est trajet + date. Le site et les applications n'affichent qu'un paramètre par alerte (`params_schema[0]`) : le formulaire à plusieurs champs est un préalable.

### E. Grèves — accord à demander
- La catégorie « Grèves » est vide. Le canal [cestlagrevefr](https://t.me/s/cestlagrevefr) est très propre : une grève par message (lieu, dates, lien), Lyon, Marseille, Air France, Opéra de Paris en décembre.
- **CGU du site : reproduction interdite** ([article 6](https://www.cestlagreve.fr/cgu/)). Son RSS n'est pas exploitable : articles de blog sans rapport. Pas d'export agenda trouvé.
- Éditeur : Bertrand Lambert, entreprise individuelle. Un accord simple (lien + citation) ouvrirait la carte. Ses sources sont la presse : garder `requires_confirmation`.

## 3. Pistes examinées et écartées

| Piste | Raison |
|---|---|
| Rendez-vous passeport / CNI ([robot libre](https://github.com/0xSysR3ll/ants-rdv-notify)) | Interface de l'ANTS non documentée publiquement, CGU non vérifiées. Interrogation toutes les 15 à 30 min probablement trop lente. À rouvrir seulement avec l'accord de France Titres |
| Délais passeport par département ([DigiDémarches](https://www.data.gouv.fr/datasets/6a9172199fc0784ab8f901c1)) | CC BY, mais relevé hebdomadaire irrégulier : une statistique, pas une alerte |
| Rendez-vous en préfecture | Le jeu open data liste les démarches, pas les créneaux |
| Examen du permis | Aucune source ouverte trouvée |
| Logement étudiant | Pas d'API publique documentée trouvée |
| Leboncoin, Vinted | Leboncoin interdit l'accès automatisé (robots.txt, relevé en octobre) ; Vinted déjà écarté (alerte personnelle) |
| Doctolib | Robots trouvés datant de la campagne Covid |
| Bons plans français | `bonsplansmalins` n'annonce plus que son déménagement ; flux continu, contraire à « que du signal » |
| Erreurs de prix, vols | Canaux actifs trouvés en allemand ou en espagnol, aucun français fiable |
| Réassort (Pokémon, LEGO, consoles) | Canaux NL, BE, AT, ES ; `veille-stock` couvre le besoin |
| Météo (`meteo60`) | Actualité continue, sans seuil ; les vigilances officielles existent déjà |
| « Alerte France » (586 abonnés) | Nom d'allure officielle, exploitant non indiqué |
| Séismes, taux, crypto, Twitch, versions, statuts | Déjà au catalogue |
| Alertes aériennes Ukraine | Hors public visé |
| Robots d'aéroports, billets, météo russes | Très développés, mais centrés sur la Russie |

## 4. Mairies

La mairie de [Chuzelles](https://t.me/s/chuzelles?before=1440) (Isère, 152 abonnés) publie coupures d'eau et d'électricité, canicule, fermetures : exactement le contenu voulu.
Mais c'est la seule mairie française trouvée, contre de nombreuses communes espagnoles et italiennes. PanneauPocket (15 600 collectivités) reste sans comparaison.
Voie possible plus tard : une organisation inscrite sur LaBonneAlerte ajoute notre robot à son canal, et ses messages deviennent des alertes. Aucun scraping. À faire seulement si une mairie le demande.

## 5. L'autre sens : Telegram comme canal de réception

Un robot LaBonneAlerte pourrait envoyer les alertes à ceux qui préfèrent Telegram, à côté de la notification, de l'e-mail et de l'agenda. Usage normal de l'API : gratuit jusqu'à environ 30 messages par seconde. Utile surtout aux personnes sans l'application. C'est un canal, pas une source : décision produit séparée.

## 6. Limites de cette exploration

- `t.me` et les flux open data n'étaient pas joignables depuis l'environnement de travail. Les canaux ont été lus via un lecteur web, parfois sur une copie de quelques semaines. Les flux A, B et C ont été appelés en direct ensuite (voir « Suite donnée »).
- Telegram n'a pas d'annuaire officiel : la recherche passe par les moteurs web, des canaux français ont pu échapper.
- Lors des recherches, plusieurs canaux francophones de fraude (cartes bancaires, CPF, Ameli) sont remontés : ne jamais relayer automatiquement un lien issu de Telegram.
