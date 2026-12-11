import { hrExamples } from "./hr-rule-help.mjs";

export const settingsHelp = {
  convention: "HCR préremplit les tranches de majoration et les références de congés. Vérifiez les valeurs avant d’enregistrer.",
  workdays: "Ces jours servent à répartir les heures contractuelles sur la semaine et à valoriser les absences. Le réglage s’applique à l’établissement. L’unité de décompte des congés se règle dans Compteurs.",
  plannedPause: "Le Planning propose une pause lorsque la durée d’un nouveau service atteint le seuil. Le planificateur choisit de l’ajouter. Une pause déjà saisie et au moins aussi longue reste en place. Les pauses pointées restent visibles dans la Pointeuse.",
  employerCharges: "Le Planning utilise ce pourcentage pour estimer le coût chargé des heures prévues. La base est le taux brut renseigné ou le salaire mensuel divisé par son volume déclaré. Laissez vide pour masquer l’estimation.",
  paidBreaks: "Activé, la pause retenue reste comprise dans les heures à rémunérer. Désactivé, elle est déduite. La pause pointée reste visible.",
  lateArrival: "Pour une arrivée en retard, la Pointeuse peut proposer l’heure pointée ou l’heure du planning. Validez l’heure retenue avant son utilisation dans le Rapport RH.",
  overtime: "Les tranches calculent les heures supplémentaires et complémentaires dans le Rapport RH. Sans règle enregistrée, le rapport laisse les majorations à renseigner.",
  source: "Choisissez les heures du planning, celles des pointages validés, ou le planning corrigé par les pointages validés.",
  fullTime: "Les heures supplémentaires sont les heures effectuées au-delà de la durée légale du travail par un salarié à temps plein. Gusto applique les tranches hebdomadaires et les taux affichés ici.",
  partTime: "Les heures complémentaires concernent les salariés à temps partiel qui travaillent au-delà du volume prévu par leur contrat. La première tranche se calcule en pourcentage de ce volume.",
  structural: "Les heures supplémentaires structurelles sont les heures supplémentaires régulièrement prévues dans le contrat du salarié.",
  structuralProration: "Gusto répartit les heures structurelles de chaque semaine sur les jours de travail de référence et additionne les parts des jours compris dans la période.",
  night: "Gusto compte les heures dans cette plage. Saisissez un taux pour calculer la majoration, ou 0 pour suivre uniquement le volume.",
  sunday: "Le taux s’applique aux heures du dimanche. Laissez vide si le taux reste à déterminer.",
  holiday: "Activé, le Rapport RH compte les heures des jours fériés. Saisissez un taux pour les majorer. Désactivé, ce calcul est masqué.",
  meals: "Activé, Gusto calcule les repas dus selon la règle choisie. Sans règle de repas, le Rapport RH laisse les valeurs concernées à renseigner.",
  mealMode: "Choisissez comment le restaurant prend les repas en charge. Le Rapport RH présente les quantités ou le montant correspondant au mode.",
  mealScope: "Cette règle peut s’appliquer à tous les salariés du restaurant ou à une sélection. Elle s’applique aux repas dus et aux repas pris.",
  mealBasis: "Choisissez un calcul par service, par jour travaillé, selon des conditions d’horaire ou de durée, ou un forfait pour un mois complet.",
  mealCriteria: "Une plage doit être croisée par un service. La durée totale du jour doit dépasser le minimum et rester sous le maximum lorsqu’ils sont renseignés.",
  mealTaken: "Gusto propose une quantité lorsque le service recoupe la plage, pauses exclues. Confirmez ou corrigez-la en traitant le service.",
  leaveCounter: "Activé, Gusto suit les jours acquis, pris et restants. Désactivé, le calcul du compteur s’arrête pour les nouvelles périodes.",
  leaveUnit: "Les jours ouvrables couvrent généralement six jours par semaine. Les jours ouvrés suivent les jours de travail de référence.",
  leavePeriod: "Ce mois marque le renouvellement du cycle dans lequel Gusto cumule les jours acquis.",
  leaveHolidays: "Activé, les jours fériés nationaux sont écartés du décompte des congés. Désactivé, ils suivent la règle des autres jours.",
  leaveCarry: "Activé, les jours reportables des périodes précédentes restent au solde. Désactivé, Gusto cesse de les reporter au prochain cycle.",
  hoursCounter: "Activé, le solde de récupération tient compte des heures calculées et des mouvements saisis dans les fiches salariés.",
  hoursEnhanced: "Activé, le solde de récupération bonifie les heures selon leur majoration. Désactivé, il conserve leur durée réelle.",
  absencePayer: "Ce choix classe le motif et indique qui indemnise les heures d’absence dans le Rapport RH. Laissez à renseigner si le payeur dépend du dossier.",
  absenceEnabled: "Un motif désactivé disparaît des nouvelles saisies. Les demandes, les absences enregistrées et les droits restent conservés. Réactivez le motif avant de saisir une nouvelle absence.",
  absenceRequestable: "Pour respecter le cadre légal, certaines absences doivent pouvoir être demandées par l’employé. Ce réglage détermine si le motif est proposé dans Mon espace.",
  absenceMeals: "Indiquez le nombre de repas maintenus au titre de l’indemnité compensatrice pour les jours d’absence concernés. Saisissez 0 si aucun repas n’est maintenu.",
  absenceLeave: "Activé, ce motif est assimilé pour le calcul des congés acquis. La maladie suit son calcul propre.",
  absenceOvertime: "Ce réglage détermine si les heures liées à l’absence qui entraînent un dépassement du volume hebdomadaire sont comptées au taux normal ou dans les tranches majorées du Rapport RH.",
  clockBoundary: "Choisissez l’heure du pointage ou celle du planning. La proposition reste vérifiable dans la Pointeuse avant validation.",
  clockRound: "Arrondit une heure pointée au multiple le plus proche. Les heures reprises du planning restent telles quelles.",
  clockPause: "Retenez la pause pointée, la pause du planning en l’absence de pointage, ou au minimum la pause prévue.",
  clockTablet: "Les salariés pointent sur une tablette associée au restaurant. Les pointages conservés hors connexion sont envoyés au retour du réseau.",
};

export const settingsExamples = {
  source: hrExamples.overtime.source,
  paidBreaks: "Pour un service de 8 h avec 30 min de pause retenue, Gusto compte 8 h à rémunérer si l’option est activée et 7 h 30 si elle est désactivée.",
  hoursEnhanced: hrExamples.hoursRules.enhanced,
  mealTaken: "Si une plage à 1 repas est réglée de 11 h 30 à 14 h 30, un service de 12 h à 14 h sans pause donne une proposition de 1 repas.",
};

export function overtimeHelpExamples({ ordinary, firstEnd, secondEnd, firstRate, secondRate, lastRate,
  complementBand, complementFirstRate, complementLastRate }) {
  const examples = {};
  if (!Number.isFinite(ordinary) || ordinary < 1) return examples;
  const base = Math.round(ordinary * 60);
  const first = Math.round(firstEnd * 60);
  const second = Math.round(secondEnd * 60);
  const worked = Math.min(base + 7 * 60, 48 * 60);
  if (base < worked && first > base && second > first && second <= 168 * 60 &&
      [firstRate, secondRate, lastRate].every(Number.isFinite)) {
    examples.fullTime = { base, worked, bands: [
      [Math.min(worked, first) - base, firstRate],
      [Math.max(0, Math.min(worked, second) - first), secondRate],
      [Math.max(0, worked - second), lastRate],
    ] };
    // Keep the structural example in the first tranche so one rounded monthly amount applies.
    const weekly = Math.min(4 * 60, first - base, worked - base);
    examples.structural = { base, weekly, contract: base + weekly, monthly: Math.round(weekly * 52 / 12) };
  }
  const partTimeContract = 20 * 60;
  const partTimeExtra = 4 * 60;
  if (partTimeContract + partTimeExtra < base && Number.isFinite(complementBand) && complementBand >= 0 && complementBand <= 100 &&
      [complementFirstRate, complementLastRate].every(Number.isFinite)) {
    const first = Math.min(partTimeExtra, Math.round(partTimeContract * complementBand / 100));
    examples.partTime = { base: partTimeContract, worked: partTimeContract + partTimeExtra, bands: [
      [first, complementFirstRate], [partTimeExtra - first, complementLastRate],
    ] };
  }
  return examples;
}
