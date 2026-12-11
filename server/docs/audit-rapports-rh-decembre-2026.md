# Audit RH de décembre 2026

## Périmètre et méthode

Le classeur Skello contient cinq feuilles, 14 contrats standards et 42 colonnes dans la synthèse standard. Les sections Forfaits jour et Extras sont présentes et vides. Le classeur Gusto fourni contient cinq feuilles, 17 contrats et 55 colonnes en synthèse. Ses 24 lignes intitulées « À vérifier » dans Détails sont des diagnostics. Cette feuille ne contient aucun service ni aucune absence de ces salariés pour le mois.

Le rejeu MongoDB local contient les 14 dossiers Skello désignés S01 à S14 dans leur ordre d’apparition. Les identités, codes de paie, intitulés de poste et établissement ont été remplacés. Les horaires, durées de pause et absences des semaines ISO ont été reconstitués à partir de Détails et de leur présence dans Fiche employés. Les contrats, dates explicitement disponibles, montants contractuels et variables de paie renseignées ont été repris. Les contrôles utilisent les heures Gusto recalculées depuis ces entrées, le classeur téléchargé dans Chrome et les valeurs du classeur Skello d’origine. Les heures calculées, majorations, quantités Skello de repas, soldes de clôture et horaires de badges n’ont pas été injectés dans le calcul natif.

Paramètres du rejeu issus de l’export et de la consultation Chrome en lecture seule. La source est le planning, la convention HCR, la référence cinq jours, les tranches supplémentaires 10/20/50 %, les tranches complémentaires 10/25 %, la nuit 22 h à 7 h, le dimanche à 50 % et l’acquisition de deux repas dus par jour travaillé. Le moteur utilise six jours pour la valorisation des congés HCR dans ce rejeu. Les critères pris 11 h 30–14 h 30 et 18 h 45–21 h 15 proposent chacun un repas. Les 44 € servent à reproduire le paramètre du classeur. La liste nominative exacte des bénéficiaires et les confirmations effectives ne sont pas attestées par le fichier. Le rejeu applique la règle aux 14 dossiers et identifie l’écart de provenance des repas pris.

Les 54 services et 49 absences s’apparient, dont six services du 30 novembre qui servent à reconstituer la S49. Les totaux du mois concordent à **211 h travaillées, 23 h de pause, 26 jours travaillés, 4 h supplémentaires exceptionnelles à 10 %, 31,50 h de nuit, 57 h du dimanche et 56 repas dus**. Les deux lignes de la synthèse des absences concordent, à l’arrondi de 11,67 h près. La comparaison chiffrée détaillée est en fin de document.

## Correspondance des 42 colonnes standard

Les positions Gusto correspondent au classeur fourni. Elles varient selon les semaines, les règles actives, les motifs rencontrés et les sources disponibles. La quatrième colonne décrit la source et le traitement Gusto. Les champs du dossier sont des données de référence. Les durées de travail changent avec la source choisie pour le rapport.

| Skello | Gusto | Unité | Définition, source, calcul et disponibilité |
|---|---|---|---|
| A Nom | A | Texte | Identité du dossier rattaché à l’établissement, reprise telle qu’enregistrée. |
| B Prénom | B | Texte | Même source que le nom. |
| C Volume horaire hebdomadaire | C | h/semaine | Volume de base du profil, remplacé aux dates couvertes par un avenant horaire. La synthèse montre le volume applicable en fin de période. Vide sans volume établi ou pour une unité différente. |
| D Matricule de paie | D | Texte | Code du profil établissement. Les zéros à gauche sont conservés. Vide sans matricule. |
| E Type de contrat | E | Texte | Type enregistré sur le profil, avec repli sur la synthèse historique Skello couvrant la période. Un avenant Gusto ne change que le volume. |
| F Intitulé poste | F | Texte | Poste de référence du dossier. Les lignes de service peuvent utiliser un autre poste. |
| G Date de début de contrat | G | Date | Date de prise de poste du profil. Repli sur la donnée contractuelle source explicite. Vide si aucune date disponible. |
| H Date de fin de contrat | H | Date | Fin déclarée ou reprise dans le contexte historique. Vide pour un contrat ouvert ou si la date est inconnue. |
| I Note d’archivage | I | Texte | Note du dossier ou du rapport source rapproché. Elle est vide lorsqu’elle n’a pas été fournie. |
| J Volume horaire mensuel | J | h/mois | Volume mensuel du contrat ou valeur déclarée au rapport. Pour un contrat hebdomadaire, `52/12 × volume hebdomadaire` est un contrôle pour un contrat mensualisé, distinct d’un volume déclaré indisponible. |
| K Taux horaire brut moyen | K | €/h | Gusto exporte le taux horaire de référence renseigné. Le taux moyen Skello importé reste une donnée source dédiée et ne remplit pas le taux contractuel. Les 14 dossiers du rejeu n’ont pas de taux contractuel explicite. |
| L Salaire mensuel brut | L | €/mois | Salaire brut de référence déclaré. Les variables de paie sont présentées séparément. |
| M Jours travaillés | M | Jours | Dates de travail retenues selon les services et la convention de rattachement. Plusieurs services d’une journée comptent pour un jour. |
| N Heures travaillées | N | h | Durées nettes retenues selon le planning ou les pointages validés. Avec des pointages requis, un service incomplet peut laisser la valeur indisponible. Le rejeu utilise le prévu attesté. |
| O Total pause | O | h | Pauses déduites dans la source retenue. La pause pointée, la pause planifiée et le traitement pour la paie restent distincts. |
| P S49 heures supp./compl. | V | h | Dépassement exceptionnel de la semaine ISO, calculé sur la semaine et ventilé vers les dates de la période. Un compteur actif peut changer le sens de cette colonne en variation de compteur. |
| Q S50 heures supp./compl. | W | h | Même décompte en S50. Une semaine vide peut ressortir à zéro si Gusto dispose de la couverture nécessaire. |
| R S51 heures supp./compl. | X | h | Même décompte en S51. |
| S S52 heures supp./compl. | Y | h | Même décompte en S52. S53 est visible dans le Rapport RH Gusto et peut ne pas avoir de volume exportable en fin de période selon le mode. |
| T Heures normales | Z | h | Dans cette synthèse, le champ relève de la ventilation des heures en dépassement et du traitement des absences exclues. Il ne faut pas le lire comme un total d’heures ordinaires travaillées. Skello écrit zéro sur les 14 lignes de l’exemple. La sémantique complète de sa colonne n’est pas établie par le classeur. |
| U Total exceptionnel | AA | h | Somme des heures supplémentaires exceptionnelles ou complémentaires, hors heures prévues structurellement. La date ou la validation peut manquer pour une semaine. |
| V Exceptionnelles 10 % | AB | h | Première tranche supplémentaire, 35–39 h dans le réglage examiné, au-delà du seuil du contrat applicable. |
| W Exceptionnelles 20 % | AC | h | Deuxième tranche, 39–43 h dans ce réglage. |
| X Exceptionnelles 50 % | AD | h | Tranche au-delà de 43 h, après seuil contractuel. |
| Y Complémentaires 10 % | AE | h | Dépassement du temps partiel dans la première tranche, ici un dixième du contrat hebdomadaire. Situation à vérifier lorsque l’horaire atteint le seuil du temps plein. |
| Z Complémentaires 25 % | AF | h | Dépassement au-delà du dixième, sous les protections du temps partiel. Le plafond réglementaire ou conventionnel exige le contexte du contrat. |
| AA Total structurelles | AG | h | Heures hebdomadaires au-dessus de 35 h prévues au contrat, ventilées puis cumulées. Le résultat dépend de la mensualisation, des dates et des changements de volume. |
| AB Structurelles 10 % | AH | h | Part contractuelle 35–39 h. En mois complet constant à 39 h, `4 × 52 / 12`. |
| AC Structurelles 20 % | AI | h | Part contractuelle 39–43 h. |
| AD Structurelles 50 % | AJ | h | Part contractuelle à partir de la 44e heure. |
| AE Heures jour férié | AK | h | Intersection du travail avec les jours du calendrier. Le suivi des heures ne liquide pas le droit individuel ni l’indemnité. |
| AF Heures de nuit 0 % | AL | h | Intersection du service avec 22 h–7 h. La pause est exclue lorsqu’elle est localisable, sauf règle de planning brut prévue. Le taux affiché ne représente pas un solde de repos. |
| AG Heures du dimanche 50 % | AM | h | Durée du travail sur le dimanche civil, y compris fraction d’un service de nuit. Taux de référence paramétré. |
| AH Primes | AN | € | Somme des écritures de prime du mois. Sans écriture, Gusto laisse vide. Skello inscrit zéro sur ce lot. |
| AI Description des primes | AO | Texte | Libellés des primes renseignées. Skello inscrit « Aucune prime » sur ce lot. |
| AJ Avances | AP | € | Somme des avances enregistrées en déduction. Même différence entre absence de saisie et zéro. |
| AK Description des avances | AQ | Texte | Libellés des écritures d’avance renseignées. |
| AL Montant des repas pris | AR | € | Repas pris confirmés × montant unitaire, avec calcul en centimes. Vide si les prises ou le montant sont inconnus. Le prix n’est affiché dans l’intitulé que lorsqu’une seule valeur est applicable. |
| AM Avantages en nature | AS | Repas | Quantité de repas pris, issue de confirmations et corrections, ou d’un historique identifié. Les propositions ont leur propre colonne. |
| AN Repas dus | AT | Repas | Nombre de droits selon le mode, les jours, services ou critères, la sélection des salariés et le maintien paramétré par absence. |
| AO Indemnités compensatrices | AU | Repas | Quantité à indemniser. Pour le mode mixte, droits moins prises confirmées, avec maintien protégé. Le prix du repas pris est une référence distincte. |
| AP Coût transport employeur | AV | € | Déclaration de la participation employeur. Le moteur ne reconstruit pas le coût à partir d’un justificatif ou d’un abonnement. |

Les 42 colonnes ont une correspondance dans la structure Gusto. Le taux moyen de K, les heures normales de T, les volumes de périodes incomplètes et le statut des repas pris empêchent d’assimiler les intitulés à une définition ou à un résultat identiques.

Les 13 colonnes ajoutées dans le classeur Gusto fourni sont `P:U` pour le planning net, le brut pointé, la pause badgée, le net pointé, la pause déduite et le rémunéré, puis `AW:BC` pour trois motifs dénombrés en événements, le retard, le nombre d’événements, les jours calendaires et les absences à horaires. Le classeur téléchargé sur le rejeu expose aussi les propositions de repas. Les colonnes de temps pointé et rémunéré restent vides sur le rejeu planning, faute de badges natifs ou de données source équivalentes.

## Fiche employés, Détails, Absences et Congés

| Feuille et colonnes Skello | Équivalent Gusto | Sens et disponibilité |
|---|---|---|
| Fiche A Date, B Poste, C Matricule, D Contrat, E Volume, F Établissement | Fiche A:F | Date et rôle du service, identification et unité contractuelle. E accepte aussi un nombre de jours chez Skello. Gusto documente ces régimes séparément. |
| Fiche G Début, H Fin, I Pause, J Retard, K Note | Fiche G:K | Horaires civils, pause en heures, retard mesuré et note datée. Les valeurs proviennent du planning ou du service effectivement retenu. |
| Fiche L Travail, M Jours | Fiche L:M | Heure nette et fraction d’une journée de travail par service. Les sections « Total Période » et « Semaine » ne couvrent pas les mêmes bornes. |
| Fiche N Employeur, O Tiers, P Non indemnisé | Fiche N:P | Durées d’absence en heures, selon le motif, le payeur et la durée de référence. La neutralité reste dans le motif et les lignes d’absence. |
| Fiche Q Type avenant, R Variation | Fiche Q:R | Libellé et variation hebdomadaire entre ancienne et nouvelle valeur à la date d’effet. Le PDF ou le type complet d’avenant n’est pas déductible d’un indicateur Skello. |
| Fiche S, T, U exceptionnelles, V, W complémentaires | Fiche S:W | Taux du réglage. La correction ajoute les tranches calculées aux lignes de semaine de la fiche Excel lorsque la semaine et sa ventilation sont disponibles. |
| Fiche X Fériés, Y Nuit, Z Dimanche | Fiche X:Z | Durées en heures dans les fenêtres paramétrées. Les pauses et passages de minuit suivent les règles retenues. |
| Fiche AA Prime, AB Description, AC Avance, AD Description | Fiche AA:AD | Écritures de la période et libellés, identiques à leur sens en synthèse. |
| Fiche AE Montant repas, AF Droits, AG Pris, AH Indemnités, AI Transport | Fiche AE:AI | Même unité et source que les colonnes de rémunération correspondantes. Les repas du jour peuvent être portés sur sa dernière ligne de service. |
| Détails A Prénom, B Nom, C Matricule, D Contrat, E Volume, F Unité, G Établissement principal | Détails A:G | Identité et contrat applicable au service. Le libellé de l’unité diffère. L’établissement peut être fourni par le dossier. |
| Détails H Semaine, I Date, J Travail ou absence, K Poste ou motif, L Lieu | Détails H:L | Semaine ISO et date civile rattachée au service, type, motif et lieu. Gusto ajoute aussi les lignes de diagnostic et d’avenant distinctes. |
| Détails M Début, N Fin, O Pause, P Retard, Q Note | Détails M:Q | Horaires civils, durées en heures et note. L’affichage Skello combine date et heure. Gusto affiche la date en I et les heures en M:N. Les absences entières sont représentées avec leurs bornes civiles dans Gusto. |
| Détails R Travail, S Jours | Détails R:S | Net du service et fraction de jour. Comparables sur les 54 services. Les cellules Gusto sont vides sur les absences. |
| Détails T Employeur, U Tiers, V Non indemnisé | Détails T:V | Durée valorisée selon le payeur. Skello peut inscrire zéro sur une ligne hors catégorie. Gusto laisse ces cellules vides. |
| Détails W Type d’avenant, X Variation | Détails W:X | Informations de l’avenant horaire daté, lorsque connu. |
| Détails Y Férié, Z Nuit, AA Dimanche | Détails Y:AA | Heures dans les plages ou jours retenus. Les dates hors mois utiles à la semaine ne sont pas nécessairement incluses dans les majorations du mois. |
| Détails AB Montant, AC Pris, AD Dus | Détails AB:AD | Coût et quantités. Comparer à l’échelle de la journée avant la ligne de service. Le détail Gusto ajoute la source et, si applicable, la proposition. |
| Absences A Nom, B Prénom, C Matricule, D Motif | Absences A:D | Identité du dossier et motif d’absence. Le repos hebdomadaire figure dans Détails et n’est pas répété ici dans les deux exports analysés. |
| Absences E Début, F Fin, G Nombre d’heures, H Nombre de jours | Absences E:H | Bornes de l’absence, durée travaillée décomptée, jours ou fractions. Les lignes contiguës du même type peuvent être regroupées. |
| Congés A Nom, B Prénom, C Matricule | Congés A:C | Même identification qu’en synthèse. |
| Congés D Acquis N−1, E Posés N−1, F Solde N−1 | Congés D:F | Jours reportés, consommés et restants sur le cycle précédent. Les valeurs proviennent du solde daté et du compteur. |
| Congés G Acquis N, H Posés N, I Solde N | Congés G:I | Jours acquis et consommés sur le cycle courant, avec reliquat. Les jours ouvrables et ouvrés sont distincts. |
| Congés J Disponibles | Congés J | Solde cumulé en tenant compte des congés futurs connus selon la règle. Gusto distingue aussi les futurs planifiés (K) et l’origine (L). |

## Écarts et décisions métier

### Contrats et heures structurelles

Le profil de paie fournit le type, l’unité et le volume de base. Le moteur superpose le dernier avenant applicable à chaque date. Sans date de début, il peut afficher le volume nominal, les heures retenues et les majorations calculables sur les plages du service. Il ne peut pas déduire le prorata d’une première semaine éventuelle. Un service validé antérieur ou un avenant qui couvre la semaine peut établir que le volume est utilisable pour cette semaine. La date de début reste vide. Les messages précisent le champ réellement requis. Le fichier Gusto fourni montre sept dates manquantes, malgré des volumes hebdomadaires présents. L’exemple CDI à 21 h est donc une date inconnue, pas un volume inconnu.

Les **18,40 h** du 39 h Gusto se reproduisent en découpant quatre heures structurelles par semaine sur cinq jours de référence. Décembre 2026 contient 23 jours lundi–vendredi. `23 × 4/5 = 18,40 h`. Les deux contrats Gusto à 39 h ont le même résultat et aucune absence ni aucun service sur le mois. La règle mensualisée donne `4 × 52/12 = 17 h 20`, soit 17,33 h au format centésimal. C’est le résultat du rejeu pour le 39 h sur le mois complet. Le test vérifie les deux modes sur les quatre volumes suivants. [Code du travail, article L3121-31](https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000033020364) · [Avenant HCR, article 5](https://www.legifrance.gouv.fr/conv_coll/article/KALIARTI000005826387/).

| Contrat | Structurelles mensualisées, mois complet constant | Répartition sur les 23 jours de référence |
|---|---:|---:|
| 21 h | 0 | 0 |
| 35 h | 0 | 0 |
| 39 h | 17 h 20 | 18 h 24 |
| 44 h | 39 h, réparties 17 h 20 / 17 h 20 / 4 h 20 | 41 h 24 |

Le 44 h du dossier S12 n’a aucune date de début. Skello exporte son forfait mensuel nominal de 39 h. Gusto garde le montant structurel de la période vide faute de pouvoir vérifier la couverture complète. Pour exposer les deux valeurs dans le même rapport, il faudrait arbitrer l’affichage d’une base mensuelle de référence et le calcul distinct de la paie due avec prorata. La présence d’un service un jour du mois ne suffit pas à prouver tous les jours couverts par le contrat. La case de mensualisation existante permet de choisir le calcul qui correspond au contrat et au mode de paie.

### Soldes de congés

Dans Gusto, 10 dossiers indiquaient un solde d’ouverture requis et sept une date de début manquante. Les deux groupes couvrent la totalité de la synthèse. Ces états apparaissent lorsque le moteur ne trouve ni point de départ exploitable ni solde antérieur complet dans l’unité active. Dans Skello, les 14 lignes de Solde Congés contiennent les soldes N−1 et N. Ces lignes sont des soldes de clôture de décembre. Leur présence dans ce classeur Skello n’atteste pas leur import sur les fiches du classeur Gusto fourni. Importer une clôture comme ouverture du même mois compterait deux fois les acquisitions et congés déjà intégrés.

Un solde N−1/N daté, compatible avec la période de suivi, peut maintenant servir de point de départ même sans date de contrat. Le calcul reprend au lendemain du solde et le dossier conserve sa date inconnue. Le test utilise 3 j en N−1 et 4 j en N au 31 octobre, une activité en novembre et un mois acquis à 2,5 j. Le résultat est 6,5 j en N et 9,5 j disponibles. Sans ce solde ni date, le calcul reste indisponible. Les reprises du compteur conservent leurs protections de période, de double acquisition et de double décompte.

### Repas et montant de 44 €

Skello exporte 48 prises pour 2 112 €, soit 44 € par repas, avec 56 droits et huit repas à indemniser dans le lot. Le coût affiché de six repas atteint bien 264 €. L’import XLSX Gusto conserve les quantités historiques et n’alimente pas le réglage collectif depuis ce prix. Le modèle JSON de collecte laisse lui aussi le montant à renseigner. La documentation précédente atteste la saisie de 44 € dans une recette pour rapprocher le classeur source. L’auteur, la date et l’origine d’une éventuelle saisie à 44 € sur un établissement réel n’ont pas été établis. Le fichier Gusto fourni a un intitulé € générique. [Collecte du paramétrage Skello](collecte-configuration-rh-skello.md).

Les deux restaurants fictifs ont permis de faire passer une proposition de 1 à une confirmation, puis de la corriger à 0. Les deux rapports à zéro affichent 2 dus, 0 pris, 2 repas à indemniser et 0 € d’avantage. Dans le test distinct à 4,40 €, le service validé donne 2 dus, 1 pris, 1 à indemniser et 4,40 € en synthèse et en détail. Un prix de compensation distinct n’est pas établi dans les fichiers analysés. Le champ actuel de prix valorise le repas pris. Le calcul d’un montant d’indemnité exige la règle financière correspondante et son périmètre.

### Sections Skello en jours et Extras

| Section Skello | Inventaire | Couverture Gusto |
|---|---|---|
| Forfaits jour, 27 colonnes | A:B identité, C jours du contrat, D:I dossier et dates, J:K rémunération, L compteur à l’ouverture, M jours travaillés, N pauses en h, O compteur avant mouvement, P jours sortis, Q compteur après mouvement, R reste à travailler, S:AA primes, avances, avantages, repas et transport. | Identité, références de rémunération, pauses et variables existent. Gusto ne dispose pas d’un forfait annuel en jours calculé avec un solde de jours, des mouvements, des demi-journées, des jours restant à travailler et le suivi de la charge applicable. |
| Extras, 26 colonnes | A:B identité, C jours du contrat, D:I dossier et dates, J:K rémunération, L jours, M heures, N pauses, O:Q fériés, nuit, dimanche, R:Z variables de paie et repas. | Le type Extra, les services, les durées, les majorations configurées et les variables peuvent être suivis. Il manque le régime complet par engagement, ses règles de paie et de fin de mission et les cumuls dédiés. |

Pour un forfait jours, il faut d’abord décider de l’accord de référence, de la période, du nombre de jours prévu, du suivi en jours et demi-journées, des ouvertures et mouvements, du contrôle des repos et des absences. Pour les extras, il faut définir les dates de chaque engagement, le cumul par établissement, l’assiette de rémunération et l’indemnité de congés applicable. Les en-têtes seuls ne suffisent pas à valider ces régimes. [Service Public, forfait en jours](https://www.service-public.gouv.fr/particuliers/vosdroits/F19261) · [Convention HCR, contrat d’extra](https://www.legifrance.gouv.fr/conv_coll/id/KALIARTI000005826270).

### Arbitrages à valider

| Sujet | Proposition et décision attendue |
|---|---|
| Horaires de référence | Conserver planning et pointages validés comme sources explicites. Définir les plages habituelles uniquement pour l’aide à la planification et pour la valorisation d’absences lorsque le contrat précise des jours et horaires. Dans Skello, la plage affichée 00:00–00:00 ne prouve aucun horaire individuel. |
| Pauses | Afficher séparément pause prévue, réelle et retenue. Proposer une alerte lorsque la durée atteint le seuil applicable, avec un paramétrage dédié si l’accord est plus favorable. La déduction automatique d’une pause non prise nécessite un arbitrage différent. [Service Public, temps de pause](https://www.service-public.gouv.fr/particuliers/vosdroits/F18205). |
| Charges patronales | Le taux de 17 % vu dans Skello est un paramètre. Si le besoin est le pilotage, exposer un coût estimé avec sa base et sa période. Le comptable calcule les cotisations réelles à partir des données individuelles. |
| RTT | Distinguer repos compensateur de remplacement, RTT en heures et jours de repos d’un forfait jours. Il faut le régime applicable, les dates de référence, les soldes d’ouverture et les règles de mouvement de chaque dispositif. |
| Repos de nuit | Distinguer les heures de nuit du droit à repos. Valider le périmètre des salariés concernés, l’accord applicable, le calcul et la période du compteur avant d’ajouter une contrepartie. Un taux monétaire de 0 % ne supprime pas un droit au repos. [Avenant HCR, aménagement du temps de travail](https://www.legifrance.gouv.fr/conv_coll/id/KALISCTA000005713679). |
| Jours fériés | Garder les heures observées et définir séparément les droits, notamment 1er Mai, jours garantis, ancienneté, calendrier local et compensation. [Avenant HCR, jours fériés](https://www.legifrance.gouv.fr/conv_coll/id/KALISCTA000005747444/?idConteneur=KALICONT000005635534). |
| Cumuls et absences | Déterminer avec le comptable le cumul financier entre majorations et les catégories d’absence assimilées, en distinguant heures normales, exceptionnelles, structurelles et complémentaires. Gusto expose les assiettes séparément. |
| Taux horaire moyen et dossier du comptable | Déterminer quelle assiette et quelle source permettent de produire un taux moyen vérifiable. Le taux de référence contractuel et le taux moyen de la période restent deux données distinctes. |

## Vérification technique

- 76 tests frontend et 183 tests RH, backend, calcul, intégrations MongoDB et export réussis avec Node 24. La suite couvre notamment les parcours de Pointeuse synthétiques avec horaires, pauses, retards, temps partiels, dimanche, nuit, fériés, passages de minuit et changement d’heure.
- Build Next.js et `git diff --check` réussis. Lint frontend terminé avec avertissements. Le lint des fichiers backend corrigés passe. Le lint global serveur signale sept erreurs préexistantes dans quatre fichiers hors de ces corrections.
- Contrôles dans Chrome sur les deux restaurants fictifs et sur le rejeu de décembre. Les 26 motifs ont été désactivés et réactivés avec rechargement. Le congé payé a été contrôlé dans une nouvelle saisie Planning et dans Mon espace pendant une désactivation, puis sa réapparition a été vérifiée dans le Planning.
- Dans Chrome, les champs Début, Fin et Quantité de Repas pris mesurent 40 px de haut, avec 6 px sous les libellés et 8 px après les légendes. Les trois champs des Heures de nuit mesurent également 40 px et commencent au même niveau.
- Dans la Pointeuse, l’interrupteur général a été retiré. Arrivée, Départ, Arrondis et Pause sont visibles dès l’ouverture. En l’absence de règle active, un nouveau pointage utilise les horaires pointés, sans arrondi, avec la pause prévue à défaut de pause pointée. Chaque session conserve la règle prise à l’entrée. Les heures et validations antérieures restent attachées à leur session. La sauvegarde d’un arrondi à cinq minutes a été vérifiée après rechargement dans Chrome.
- Les imports JSON anciens conservent les critères de repas pris déjà définis lorsque le fichier est muet sur ces critères et le mode mixte reste actif. Lors d’une reprise partielle d’absences, les réglages de disponibilité existants sont conservés si le JSON ne les précise pas.
- Le chemin des droits historiques est conservé. Le paramètre d’activation filtre les nouvelles saisies, la liste des demandes possibles et les copies. Le calcul d’une absence déjà enregistrée continue à dépendre du payeur, de la durée et des règles applicables.
- Le scénario indépendant du 31 octobre au 1er novembre, de 23 h à 2 h, répartit le service entre les deux mois. Le 31 octobre contient 60 min rémunérées et 60 min de nuit. Le 1er novembre contient 120 min rémunérées, 120 min de nuit, 120 min de dimanche et 120 min de jour férié. Les assiettes de majoration sont conservées séparément.

## Résultats détaillés annotés

### Synthèse du rejeu natif

| Dossier | Volume h/sem. | Travail S/G (h) | Pause S/G (h) | Jours S/G | Repas dus S/G | Structurelles S/G (h) |
|---|---:|---:|---:|---:|---:|---:|
| S01 | 35 | 26,5 / 26,5 | 3 / 3 | 3 / 3 | 6 / 6 | vide / 0 |
| S02 | 35 | 6,5 / 6,5 | 0,5 / 0,5 | 1 / 1 | 2 / 2 | vide / 0 |
| S03 | 21 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | vide / vide |
| S04 | 35 | 39 / 39 | 4,5 / 4,5 | 5 / 5 | 10 / 10 | vide / 0 |
| S05 | 39 | 30,5 / 30,5 | 3,5 / 3,5 | 4 / 4 | 8 / 8 | 17,33 / 17,3333 |
| S06 | 35 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | vide / vide |
| S07 | 35 | 35 / 35 | 4 / 4 | 4 / 4 | 8 / 8 | vide / vide |
| S08 | 21 | 21 / 21 | 2,5 / 2,5 | 3 / 3 | 6 / 6 | vide / vide |
| S09 | 35 | 7 / 7 | 1 / 1 | 1 / 1 | 6 / 6 | vide / vide |
| S10 | 35 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | vide / 0 |
| S11 | 21 | 8,5 / 8,5 | 0,5 / 0,5 | 1 / 1 | 2 / 2 | vide / 0 |
| S12 | 44 | 10,5 / 10,5 | 0,5 / 0,5 | 1 / 1 | 2 / 2 | 39 / vide |
| S13 | 35 | 26,5 / 26,5 | 3 / 3 | 3 / 3 | 6 / 6 | vide / 0 |
| S14 | 35 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | vide / 0 |

### Écarts cellule par cellule dans les colonnes de la synthèse

S/G désigne Skello/Gusto. Les identités, les matricules et les postes sont remplacés dans le rejeu. Les dates ont été comparées après normalisation. Les heures à deux décimales utilisent une tolérance d’arrondi de 0,005 h.

| Cellule Skello | Cellule Gusto | Dossiers et valeurs S/G | Catégorie de l’écart |
|---|---|---|---|
| K | K | S01 12,28 / vide · S02 12,5 / vide · S03 0 / vide · S04 14 / vide · S05 15 / vide · S06 0 / vide · S07 0 / vide · S08 0 / vide · S09 0 / vide · S10 13 / vide · S11 12,5 / vide · S12 0 / vide · S13 12,5 / vide · S14 0 / vide | Le taux moyen Skello ne prouve pas le taux horaire contractuel. Un zéro de taux reste un indicateur de donnée absente. |
| Q | W | S01 vide / 0 · S04 vide / 0 · S05 vide / 0 · S06 0 / vide · S09 0 / vide · S11 vide / 0 · S13 vide / 0 | Couverture ou clôture de la semaine. Skello peut laisser une semaine sans résultat. |
| R | X | S01 vide / 0 · S02 vide / 0 · S04 vide / 0 · S05 vide / 0 · S06 0 / vide · S09 0 / vide · S10 vide / 0 · S11 vide / 0 · S13 vide / 0 · S14 vide / 0 | Couverture ou clôture de la semaine. Skello peut laisser une semaine sans résultat. |
| S | Y | S01 vide / 0 · S02 vide / 0 · S04 vide / 0 · S05 vide / 0 · S06 0 / vide · S09 0 / vide · S10 vide / 0 · S11 vide / 0 · S13 vide / 0 · S14 vide / 0 | Couverture ou clôture de la semaine. Skello peut laisser une semaine sans résultat. |
| T | Z | S03 0 / vide · S06 0 / vide · S07 0 / vide · S08 0 / vide · S09 0 / vide · S12 0 / vide | Ventilation du temps et date nécessaire au prorata d’une première période éventuelle. |
| U | AA | S03 0 / vide · S06 0 / vide · S07 0 / vide · S08 0 / vide · S09 0 / vide · S12 0 / vide | Couverture contractuelle ou méthode de ventilation hebdomadaire. |
| V | AB | S06 0 / vide · S07 0 / vide · S09 0 / vide · S11 vide / 0 · S12 0 / vide | Tranche non applicable ou contrat/semaines insuffisamment documentés. |
| W | AC | S06 0 / vide · S07 0 / vide · S09 0 / vide · S11 vide / 0 · S12 0 / vide | Tranche non applicable ou contrat/semaines insuffisamment documentés. |
| X | AD | S06 0 / vide · S07 0 / vide · S09 0 / vide · S11 vide / 0 · S12 0 / vide | Tranche non applicable ou contrat/semaines insuffisamment documentés. |
| Y | AE | S01 vide / 0 · S02 vide / 0 · S03 0 / vide · S04 vide / 0 · S05 vide / 0 · S08 0 / vide · S10 vide / 0 · S13 vide / 0 · S14 vide / 0 | Tranche non applicable ou contrat/semaines insuffisamment documentés. |
| Z | AF | S01 vide / 0 · S02 vide / 0 · S03 0 / vide · S04 vide / 0 · S05 vide / 0 · S08 0 / vide · S10 vide / 0 · S13 vide / 0 · S14 vide / 0 | Tranche non applicable ou contrat/semaines insuffisamment documentés. |
| AA | AG | S01 vide / 0 · S02 vide / 0 · S04 vide / 0 · S10 vide / 0 · S11 vide / 0 · S12 39 / vide · S13 vide / 0 · S14 vide / 0 | Mensualisation et période contractuelle. Une tranche nulle peut être vide chez Skello. |
| AB | AH | S01 vide / 0 · S02 vide / 0 · S04 vide / 0 · S10 vide / 0 · S11 vide / 0 · S12 17,33 / vide · S13 vide / 0 · S14 vide / 0 | Mensualisation et période contractuelle. Une tranche nulle peut être vide chez Skello. |
| AC | AI | S01 vide / 0 · S02 vide / 0 · S04 vide / 0 · S10 vide / 0 · S11 vide / 0 · S12 17,33 / vide · S13 vide / 0 · S14 vide / 0 | Mensualisation et période contractuelle. Une tranche nulle peut être vide chez Skello. |
| AD | AJ | S01 vide / 0 · S02 vide / 0 · S04 vide / 0 · S10 vide / 0 · S11 vide / 0 · S12 4,33 / vide · S13 vide / 0 · S14 vide / 0 | Mensualisation et période contractuelle. Une tranche nulle peut être vide chez Skello. |
| AH | AN | S01 0 / vide · S02 0 / vide · S03 0 / vide · S04 0 / vide · S05 0 / vide · S06 0 / vide · S07 0 / vide · S08 0 / vide · S09 0 / vide · S10 0 / vide · S11 0 / vide · S12 0 / vide · S13 0 / vide · S14 0 / vide | Aucune prime renseignée dans le dossier. Skello écrit un zéro. |
| AI | AO | S01 Aucune prime / vide · S02 Aucune prime / vide · S03 Aucune prime / vide · S04 Aucune prime / vide · S05 Aucune prime / vide · S06 Aucune prime / vide · S07 Aucune prime / vide · S08 Aucune prime / vide · S09 Aucune prime / vide · S10 Aucune prime / vide · S11 Aucune prime / vide · S12 Aucune prime / vide · S13 Aucune prime / vide · S14 Aucune prime / vide | Aucune prime renseignée dans le dossier. |
| AJ | AP | S01 0 / vide · S02 0 / vide · S03 0 / vide · S04 0 / vide · S05 0 / vide · S06 0 / vide · S07 0 / vide · S08 0 / vide · S09 0 / vide · S10 0 / vide · S11 0 / vide · S12 0 / vide · S13 0 / vide · S14 0 / vide | Aucune avance renseignée dans le dossier. Skello écrit un zéro. |
| AK | AQ | S01 Aucune avance / vide · S02 Aucune avance / vide · S03 Aucune avance / vide · S04 Aucune avance / vide · S05 Aucune avance / vide · S06 Aucune avance / vide · S07 Aucune avance / vide · S08 Aucune avance / vide · S09 Aucune avance / vide · S10 Aucune avance / vide · S11 Aucune avance / vide · S12 Aucune avance / vide · S13 Aucune avance / vide · S14 Aucune avance / vide | Aucune avance renseignée dans le dossier. |
| AL | AR | S01 264 / vide · S02 44 / vide · S04 396 / vide · S05 308 / vide · S07 352 / vide · S08 220 / vide · S09 88 / vide · S11 88 / vide · S12 88 / vide · S13 264 / vide | Valeur de paie indisponible tant que les prises ne sont pas confirmées. |
| AM | AS | S01 6 / vide · S02 1 / vide · S04 9 / vide · S05 7 / vide · S07 8 / vide · S08 5 / vide · S09 2 / vide · S11 2 / vide · S12 2 / vide · S13 6 / vide | Skello présente les prises calculées. Validation du service requise dans le rejeu Gusto. |
| AO | AU | S01 0 / vide · S02 1 / vide · S04 1 / vide · S05 1 / vide · S07 0 / vide · S08 1 / vide · S09 4 / vide · S11 0 / vide · S12 0 / vide · S13 0 / vide | Repas à indemniser non définitifs tant que les prises ne sont pas confirmées. |

### Fiche employés et heures par semaine ISO

La fiche Skello contient des heures de planning hebdomadaires. La fiche Gusto affiche les heures retenues et les absences assimilées. Dans ce rejeu sans pointage, elles reposent sur le planning. La synthèse contient séparément les heures supplémentaires ou complémentaires.

| Dossier | S49 S/G | S50 S/G | S51 S/G | S52 S/G | S53 S/G |
|---|---:|---:|---:|---:|---:|
| S01 | 35 / 35 | 0 / vide | 0 / vide | 0 / vide | vide / vide |
| S02 | 6,5 / 6,5 | 0 / 0 | 0 / vide | 0 / vide | vide / vide |
| S03 | 0 / vide | 0 / vide | 0 / vide | 0 / vide | vide / vide |
| S04 | 39 / 39 | 0 / vide | 0 / vide | 0 / vide | vide / vide |
| S05 | 39 / 39 | 0 / vide | 0 / vide | 0 / vide | vide / vide |
| S06 | 0 / 0 | 0 / 0 | 0 / vide | 0 / vide | vide / vide |
| S07 | 35 / 35 | 0 / vide | 0 / vide | 0 / vide | vide / vide |
| S08 | 21 / 21 | 0 / vide | 0 / vide | 0 / vide | vide / vide |
| S09 | 7 / 7 | 0 / 0 | 0 / vide | 0 / vide | vide / vide |
| S10 | 0 / 0 | 0 / 0 | 0 / vide | 0 / vide | vide / vide |
| S11 | 8,5 / 8,5 | 0 / vide | 0 / vide | 0 / vide | vide / vide |
| S12 | 10,5 / 10,5 | 0 / vide | 0 / vide | 0 / vide | vide / vide |
| S13 | 35 / 35 | 0 / vide | 0 / vide | 0 / vide | vide / vide |
| S14 | 0 / 0 | 0 / 0 | 0 / vide | 0 / vide | vide / vide |

Tranches hebdomadaires S:W dont la source et Gusto donnent un nombre. Les valeurs sont des heures.

| Tranche | Cellules comparables | Écarts entre nombres |
|---|---:|---|
| Sup. 10 % | 14 | Aucun |
| Sup. 20 % | 14 | Aucun |
| Sup. 50 % | 14 | Aucun |
| Compl. 10 % | 2 | Aucun |
| Compl. 25 % | 2 | Aucun |

### Détails, ligne par ligne

103 lignes appariées. 0 groupes ont des lignes en excès ou manquantes. Appariement par dossier, date, type, motif pour les absences, et ordre des services pour la journée.

| Champ | Cellules égales ou vides des deux côtés | Écarts | Observation |
|---|---:|---:|---|
| D Type de contrat | 103 | 0 | Unité et valeur comparables. |
| E Temps contractuel | 103 | 0 | Unité et valeur comparables. |
| F Heures / jours | 0 | 103 | Unité affichée par libellé. |
| G Etablissement principal | 0 | 103 | Établissement anonymisé. |
| H N° semaine | 103 | 0 | Unité et valeur comparables. |
| I Date | 103 | 0 | Unité et valeur comparables. |
| J Travail / Absence | 103 | 0 | Unité et valeur comparables. |
| K Nom du poste / type d’absence | 49 | 54 | Poste de travail anonymisé. Motifs conservés. |
| L Shift / absence effectué à | 0 | 103 | Établissement anonymisé. |
| M Début | 54 | 49 | Une absence entière est libellée « toute la journée » chez Skello. |
| N Fin | 54 | 49 | Une absence entière Gusto couvre la fin de journée. |
| O Pause (h) | 54 | 49 | Les absences ne portent aucune pause de travail. |
| P Retard (h) | 0 | 103 | Source badge brute indisponible, Skello peut écrire zéro. |
| Q Note | 103 | 0 | Aucune note nominative reprise. |
| R Heures Travaillées (h) | 54 | 49 | Unité et valeur comparables. |
| S Jours Travaillés (j) | 54 | 49 | Jour réparti entre les services. Le total de journée est comparable. |
| T Absences indemnisées par l’employeur (h) | 8 | 95 | Valorisation du motif sur les jours ou heures de référence. |
| U Absences indemnisées par un tiers (h) | 0 | 103 | Valorisation du motif sur les jours ou heures de référence. |
| V Absences non indemnisées (h) | 0 | 103 | Valorisation du motif sur les jours ou heures de référence. |
| W Avenant (Type) | 103 | 0 | Unité et valeur comparables. |
| X Avenant (h en+/-) | 103 | 0 | Unité et valeur comparables. |
| Y Heures Jour Férié (h) | 54 | 49 | Zéro et absence de donnée distincts. |
| Z Heures de Nuit (0.0%) (de 22:00h à 07:00h) | 48 | 55 | Fenêtre de nuit et traitement des dates hors mois utiles à la semaine. |
| AA Heures du dimanche 50% (de 00:00h à 24:00h) | 54 | 49 | Ventilation civile après minuit et assiette de pause. |
| AB Montant Repas Pris (44.0€/repas) | 0 | 103 | Montant indisponible sans consommation confirmée. |
| AC Avantages Nature | 0 | 103 | Consommation calculée par Skello, en attente de confirmation chez Gusto. |
| AD Repas Dûs | 32 | 71 | Skello affecte les repas à chaque service, Gusto reporte le total journalier sur une ligne. |

Repas dus comparés par dossier et jour sur décembre. 0 différences sur 66 journées avec un service ou une absence.

### Absences Employés et Solde Congés

- S06 · ecole - cfa du 2026-12-01 au 2026-12-04 · 28 / 28 h · 4 / 4 j.
- S09 · conge paye du 2026-12-30 au 2026-12-31 · 11,67 / 11,6667 h · 2 / 2 j.
- Les 14 fiches Skello contiennent des soldes de clôture. Ils sont des résultats du mois exporté. Ils n’ont pas été chargés comme ouvertures natives du même mois. Le rejeu montre donc ces champs indisponibles. L’essai distinct du compteur utilise un solde d’ouverture antérieur.

## État des fichiers sur develop

Le dépôt comportait déjà 61 fichiers concernés à l’ouverture, dont 11 fichiers non suivis. La liste ci-dessous reprend l’ensemble des changements de la branche de travail.

Les suppressions héritées retirent le questionnaire RH et son service, le modèle et les tests de brouillon et le contrôle de complétude du Rapport RH. Cette reprise retire la liste restrictive des deux motifs configurables, ses tirets de présentation, le sélecteur d’activation générale de la Pointeuse et son aide associée.

| État | Fichier |
|---|---|
| Modifié | `client/public/locales/en/planning.json` |
| Modifié | `client/public/locales/fr/planning.json` |
| Modifié | `client/src/components/dashboard/admin/restaurants/hr-configuration.admin.component.js` |
| Modifié | `client/src/components/dashboard/admin/restaurants/import-skello.admin.component.js` |
| Modifié | `client/src/components/dashboard/employees/days-off.employees.component.js` |
| Supprimé | `client/src/components/dashboard/employees/hr-questionnaire.employees.component.js` |
| Supprimé | `client/src/components/dashboard/employees/hr-questionnaire.mjs` |
| Modifié | `client/src/components/dashboard/employees/hr-rule-help.mjs` |
| Modifié | `client/src/components/dashboard/employees/personnel-report-input.employees.component.js` |
| Modifié | `client/src/components/dashboard/employees/personnel-report.employees.component.js` |
| Modifié | `client/src/components/dashboard/employees/personnel-report.utils.mjs` |
| Modifié | `client/src/components/dashboard/employees/planning.employees.component.js` |
| Modifié | `client/src/components/dashboard/employees/shift-editor.employees.component.js` |
| Modifié | `client/src/components/dashboard/employees/shift-editor.utils.mjs` |
| Modifié | `client/src/components/dashboard/my-space/days-off.my-space.component.js` |
| Modifié | `client/src/components/dashboard/time-clock/kiosk.time-clock.component.js` |
| Modifié | `client/src/components/dashboard/time-clock/register-management.time-clock.component.js` |
| Modifié | `client/src/components/dashboard/time-clock/register-services.time-clock.component.js` |
| Modifié | `client/src/components/dashboard/time-clock/register.time-clock.component.js` |
| Modifié | `client/src/pages/dashboard/employees/reports.page.js` |
| Modifié | `client/tests/hr-rule-help.test.mjs` |
| Modifié | `client/tests/personnel-report.test.mjs` |
| Modifié | `client/tests/skello-workforce.test.mjs` |
| Modifié | `server/docs/personnel-report.md` |
| Modifié | `server/models/employee.model.js` |
| Supprimé | `server/models/hr-configuration-draft.model.js` |
| Modifié | `server/models/personnel-report-input.model.js` |
| Modifié | `server/models/time-clock-session.model.js` |
| Modifié | `server/routes/admin/hr-configuration.routes.js` |
| Modifié | `server/routes/employees.routes.js` |
| Modifié | `server/routes/time-clock.routes.js` |
| Supprimé | `server/services/employees/hr-configuration-draft.service.js` |
| Modifié | `server/services/employees/hr-configuration-format.service.js` |
| Modifié | `server/services/employees/hr-configuration-import.service.js` |
| Modifié | `server/services/employees/hr-convention-model.service.js` |
| Supprimé | `server/services/employees/hr-payroll-readiness.service.js` |
| Modifié | `server/services/employees/personnel-report-counters.service.js` |
| Modifié | `server/services/employees/personnel-report-ledgers.service.js` |
| Modifié | `server/services/employees/personnel-report-overtime.service.js` |
| Modifié | `server/services/employees/personnel-report-pay.service.js` |
| Modifié | `server/services/employees/personnel-report.service.js` |
| Modifié | `server/services/employees/planning-absence.service.js` |
| Modifié | `server/services/employees/planning-actions.service.js` |
| Modifié | `server/services/employees/skello-workbook.service.js` |
| Modifié | `server/services/employees/time-clock-payroll.service.js` |
| Modifié | `server/services/employees/time-clock-register.service.js` |
| Modifié | `server/services/excel/render-personnel-report-workbook.service.js` |
| Supprimé | `server/tests/employees/hr-configuration-draft.test.js` |
| Modifié | `server/tests/employees/hr-configuration.test.js` |
| Modifié | `server/tests/employees/personnel-report.test.js` |
| Modifié | `server/tests/employees/planning-absence.test.js` |
| Modifié | `server/tests/employees/time-clock-mission.test.js` |
| Ajouté | `client/src/components/dashboard/_shared/setting-help.dashboard.component.js` |
| Ajouté | `client/src/components/dashboard/employees/personnel-rule-fields.mjs` |
| Ajouté | `client/src/components/dashboard/employees/personnel-settings-help.mjs` |
| Ajouté | `client/src/components/dashboard/employees/personnel-settings.employees.component.js` |
| Ajouté | `client/src/components/dashboard/employees/use-absence-options.js` |
| Ajouté | `client/src/pages/dashboard/employees/settings.page.js` |
| Ajouté | `server/docs/audit-rapports-rh-decembre-2026.md` |
| Ajouté | `server/services/employees/hr-leave-backfill.service.js` |
| Ajouté | `server/services/employees/hr-settings.service.js` |
| Ajouté | `server/services/employees/planning-absence-policy.service.js` |
| Ajouté | `server/services/employees/taken-meals.service.js` |
| Ajouté | `server/tests/employees/hr-settings.test.js` |
