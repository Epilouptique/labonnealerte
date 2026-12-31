# Alerte « grèves » : sources de remplacement (29/12/2026)

cestlagreve.fr a refusé toute reprise : rien n'a été lu sur ce site.

## Verdict
- Aucun calendrier national des grèves (tous secteurs) trouvé avec un droit de reprise adapté.
- Une alerte « grèves dans les transports » tient avec les seules données officielles, sans clé. Elle prévient en général la veille, pas une semaine avant.

## Retenu
| Source | Couverture | Fréquence et délai | Conditions |
|---|---|---|---|
| Messages SNCF (SIRI Lite, déjà lu par `sncf-perturbations`) | TER de toutes les régions déjà codées dans la source, une par une | Flux en continu. Grève publiée le plus souvent la veille après-midi, parfois 2 jours avant | ODbL, source à citer |
| Alertes GTFS-RT des réseaux (déjà lues par `info-trafic-reseau`) | 20 réseaux validés, dont Marseille, Toulouse, Nantes, Bordeaux, Rennes | Flux en continu, délai selon le réseau | Licence Ouverte ou ODbL selon le réseau |

### Mesure SNCF (archive Train Nomade, 38 jours, 21/11 au 28/12)
Messages citant une grève, hors messages visant moins de 10 trains. Un épisode = jours consécutifs, un jour de trou toléré.

| Région | Épisodes | Jours concernés |
|---|---|---|
| Auvergne-Rhône-Alpes | 2 | 34 |
| Nouvelle-Aquitaine | 2 | 13 |
| Hauts-de-France | 1 | 10 |
| Occitanie | 2 | 8 |
| Provence-Alpes-Côte d'Azur | 2 | 7 |
| Centre-Val de Loire | 1 | 2 |

Aucune grève relevée ailleurs, sauf des trains isolés en Normandie.
Piège : l'émetteur Auvergne-Rhône-Alpes republie un message par jour. Il faut alerter par épisode, sinon un envoi quotidien. Il relaie aussi des grèves TCL (05/12), à exclure du compte TER.

### Mesure réseaux (29/12)
103 flux d'alertes référencés, 45 lus depuis l'environnement de test (53 bloqués par son pare-feu, 5 en panne ou illisibles). 5 messages de grève distincts, dont 2 SNCF, et 2 annonces de très longue durée (Vierzon, Bourges).

## À vérifier avant ajout
- **Île-de-France (PRIM)** : compte et clé gratuits, 1 000 requêtes par jour par défaut pour la requête globale. La Licence Mobilités est gratuite et autorise l'usage commercial, avec mention et lien. La page des licences ne dit pas explicitement laquelle couvre les messages trafic. Contenu réel non testé.
- **Lyon (TCL)** : table d'alertes ouverte, champs cause, début, fin. Accès refusé lors du test, licence contradictoire selon les fiches.
- **Lille (ilévia)** : jeu « perturbations », licence non précisée, contenu non lu.

## Écarté
- **RadarManif** (API ouverte) : ses alertes de transport reprennent les mêmes flux officiels, autant les lire directement. Son agenda est réservé à un usage non commercial et ne contenait aucune grève à venir le 29/12. Ni Paris, ni Lyon, ni Lille, ni Nice.
- **Ma vigilance** : tous droits réservés, aucun flux.
- **isitastrike.com** : s'appuie sur cestlagreve.fr.
- **airportstrikes.eu** : ni licence ni flux affichés.
- **Éducation nationale** : contenu sous Licence Ouverte, mais le communiqué vu paraît le jour même ; les relevés de négociation couvrent des périodes de plusieurs semaines, donc une alerte quasi permanente.
- **Aérien (DGAC)** : aucun flux officiel trouvé, seulement des reprises de presse.
- **Fonction publique, hôpitaux** : préavis syndicaux en page ou PDF, par trimestre, sans date précise.
- **Légifrance** : non testé.

## Carte codée le 29/12 (accord de Hugo)
`greve-mes-transports`, « Grève dans mes transports » : une ou plusieurs régions TER ou réseaux, une alerte par grève. Rejeu de l'archive : 11 alertes en 38 jours (Nouvelle-Aquitaine 3, Auvergne-Rhône-Alpes, Occitanie et Provence-Alpes-Côte d'Azur 2, Hauts-de-France et Centre-Val de Loire 1). Île-de-France ensuite, si la clé PRIM est créée.
