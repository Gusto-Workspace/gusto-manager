import { useEffect, useState } from "react";
import axios from "axios";
import TimeClockSummaryComponent from "../time-clock/summary.time-clock.component";
import PersonnelReportInputDialog from "../employees/personnel-report-input.employees.component";

export default function TimeClockMySpaceComponent({ restaurantId }) {
  const [forfait, setForfait] = useState(false);
  const [declaring, setDeclaring] = useState(false);
  const [saved, setSaved] = useState(false);
  const endpoint = `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/employees/day-forfait/me`;
  useEffect(() => {
    const controller = new AbortController();
    axios.get(endpoint, { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setForfait(Boolean(data.active));
    }).catch(() => {
      if (!controller.signal.aborted) setForfait(false);
    });
    return () => controller.abort();
  }, [endpoint]);
  return (
    <>
      {forfait && <section className="grid gap-3 justify-items-start rounded-2xl border border-darkBlue/10 bg-white p-4 midTablet:p-5">
        <h2 className="font-semibold">Forfait en jours</h2>
        <button type="button" className="min-h-10 rounded-lg border border-darkBlue/20 px-3 text-sm font-semibold hover:bg-lightGrey"
          onClick={() => { setSaved(false); setDeclaring(true); }}>Déclarer une journée ou demi-journée</button>
        {saved && <p role="status" className="text-sm">Déclaration enregistrée.</p>}
      </section>}
      {declaring && <PersonnelReportInputDialog personal kind="dayEntry" baseUrl={endpoint}
        onClose={() => setDeclaring(false)} onSaved={() => { setDeclaring(false); setSaved(true); }} />}
      <TimeClockSummaryComponent
        restaurantId={restaurantId}
        selfView={true}
        title="Mes horaires pointés"
        subtitle="Consultez vos heures, vos pauses et l'état actuel de votre journée."
      />
    </>
  );
}
