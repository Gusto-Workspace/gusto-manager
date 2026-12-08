const hcr = {
  version: "hcr-2026-12-08.1",
  label: "Hôtels, Cafés et Restaurants (HCR)",
  idcc: "1979",
  checkedOn: "2026-12-08",
  families: {
    clockRules: {
      gusto: { earlyIn: "clocked", lateIn: "clocked", earlyOut: "clocked", lateOut: "clocked", roundMinutes: 0, pause: "plannedFallback" },
      description: "Horaires pointés, sans arrondi. Pause pointée ou, à défaut, pause prévue. La validation des pointages reste disponible.",
    },
    overtime: {
      reference: { ordinary: 35, firstEnd: 39, firstRate: 10, secondEnd: 43, secondRate: 20, lastRate: 50,
        complementBand: 10, complementFirstRate: 10, complementLastRate: 25 },
      gusto: { countHolidays: true },
      description: "Les tranches proposées concernent le décompte hebdomadaire. Vérifiez vos accords, les heures prévues aux contrats et les absences à compter.",
      detail: "Les tranches peuvent différer en cas d’aménagement du temps de travail sur plusieurs semaines. Le repos de nuit HCR (plage 22 h–7 h), le repos lié aux heures supplémentaires et les droits propres à chaque jour férié se traitent séparément en paie. Gusto applique une même liste d’absences au temps plein et au temps partiel. Vérifiez le traitement des congés payés, des dimanches et la limite des heures complémentaires.",
      links: [
        ["Tranches HCR", "https://www.legifrance.gouv.fr/conv_coll/article/KALIARTI000005826386"],
        ["Aménagement du temps de travail sur plusieurs semaines", "https://www.legifrance.gouv.fr/conv_coll/article/KALIARTI000030068673"],
        ["Temps partiel et contreparties", "https://bretagne.dreets.gouv.fr/sites/bretagne.dreets.gouv.fr/IMG/pdf/plaquette_hcr_rr_2026-2.pdf"],
        ["Congé payé et décompte hebdomadaire", "https://www.courdecassation.fr/toutes-les-actualites/2025/09/10/communique-conge-paye-et-decompte-des-heures-supplementaires"],
        ["Jours fériés HCR", "https://www.legifrance.gouv.fr/conv_coll/id/KALIARTI000022070660"],
      ],
    },
    hoursRules: {
      description: "Si vous suivez un solde d’heures à récupérer, indiquez le premier lundi du suivi et le traitement des majorations. Les soldes déjà acquis se reprennent dans la fiche de chaque salarié.",
    },
    leaveRules: {
      reference: { referenceMonth: 6, assimilated: ["paid_leave", "work_accident", "commuting_accident", "maternity_leave",
        "paternity_leave", "adoption_leave", "family_event"] },
      description: "Le cycle proposé commence en juin en l’absence d’accord applicable. Choisissez vos jours de décompte, le mois de démarrage et le traitement des jours fériés et des reports.",
      detail: "Gusto applique le taux réduit à la maladie non professionnelle. Les jours fériés habituellement chômés, les reports pour maladie et les périodes assimilées sous conditions doivent être vérifiés pour votre établissement.",
      links: [
        ["Début de la période d’acquisition", "https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000033453122"],
        ["Périodes assimilées", "https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000026799911"],
        ["Accident de trajet et acquisition des congés", "https://www.legifrance.gouv.fr/juri/id/JURITEXT000026157141"],
        ["Maladie et report", "https://www.service-public.gouv.fr/particuliers/vosdroits/F37482"],
        ["Congés pour événements familiaux", "https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000041979670"],
      ],
    },
    absenceRules: {
      description: "Vérifiez les motifs réellement utilisés. Le payeur affiché dépend notamment de l’ancienneté, des indemnités journalières et de la subrogation. Confirmez le maintien éventuel des repas par motif.",
      links: [["Indemnité de congés payés", "https://www.service-public.gouv.fr/particuliers/vosdroits/F33359"]],
    },
    rules: {
      description: "Indiquez comment l’établissement fournit ou indemnise les repas. En HCR, vérifiez l’ouverture à la clientèle pendant les repas et la présence du salarié à ces horaires.",
      detail: "La valeur du repas fourni suit le minimum garanti à la date concernée. Il est de 4,39 € à compter du 1er décembre 2026 dans le périmètre du décret. Vérifiez le barème à la date de prise d’effet. Les modes et les plages de Gusto doivent être adaptés à la situation de l’établissement.",
      links: [
        ["Obligation de nourriture en HCR", "https://bretagne.dreets.gouv.fr/sites/bretagne.dreets.gouv.fr/IMG/pdf/plaquette_hcr_rr_2026-2.pdf"],
        ["Barème de l’avantage en nature", "https://www.urssaf.fr/accueil/employeur/cotisations/avantages-en-nature.html"],
        ["Minimum garanti au 1er décembre 2026", "https://www.legifrance.gouv.fr/jorf/article_jo/JORFARTI000055144010"],
      ],
    },
  },
};

// Published versions stay available so a saved draft can resume with the same references.
const models = { [hcr.version]: hcr };
const hrModel = (version) => Object.hasOwn(models, version) ? models[version] : null;

function modelField(model, kind, key) {
  const { reference = {}, gusto = {} } = model?.families[kind] || {};
  if (Object.hasOwn(reference, key)) return { origin: "reference", value: reference[key] };
  if (Object.hasOwn(gusto, key)) return { origin: "gusto", value: gusto[key] };
  return null;
}

module.exports = { currentHrModel: hcr, hrModel, modelField };
