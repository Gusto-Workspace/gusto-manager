import { useContext } from "react";
import Head from "next/head";
import SettingsComponent from "@/components/_shared/settings/settings.component";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next";
import { serverSideTranslations } from "next-i18next/serverSideTranslations";
import { GlobalContext } from "@/contexts/global.context";
import NavComponent from "@/components/_shared/nav/nav.component";
import NoAvailableComponent from "@/components/_shared/options/no-available.options.component";
import DocumentsMySpaceComponent from "@/components/dashboard/my-space/documents.my-space.component";
import PlanningMySpaceComponent, { usePersonalPlanning } from "@/components/dashboard/my-space/planning.my-space.component";
import DaysOffMySpaceComponent from "@/components/dashboard/my-space/days-off.my-space.component";
import TrainingSessionsMySpaceComponent from "@/components/dashboard/my-space/training-sessions.my-space.component";
import TimeClockMySpaceComponent from "@/components/dashboard/my-space/time-clock.my-space.component";
import { resolvePersonalSection } from "@/components/dashboard/my-space/my-space-planning.utils.mjs";

const card = "rounded-2xl border border-darkBlue/10 bg-white p-4 midTablet:p-5";

function EmployeeWorkspace({ context, query, section }) {
  const { t } = useTranslation("myspace");
  const user = context.userConnected;
  const restaurant = context.restaurantData;
  const employeeId = user.id;
  const restaurantId = restaurant._id;
  const schedule = usePersonalPlanning({
    employeeId: section === "planning" ? employeeId : null,
    restaurantId, planningRevision: context.planningRevision,
  });
  return <>
    {section === "planning" && <PlanningMySpaceComponent schedule={schedule}
      initialPlanningDate={query.planningDate} />}
    {section === "requests" && <DaysOffMySpaceComponent employeeId={employeeId} restaurantId={restaurantId} />}
    {section === "documents" && <DocumentsMySpaceComponent employeeId={employeeId} restaurantId={restaurantId} />}
    {section === "hours" && (restaurant.options?.employees ? <TimeClockMySpaceComponent restaurantId={restaurantId} /> :
      <p className={card} role="status">{t("workspace.unavailable")}</p>)}
    {section === "training" && (restaurant.options?.health_control_plan ? <TrainingSessionsMySpaceComponent employeeId={employeeId}
      restaurantId={restaurantId} /> : <p className={card} role="status">{t("workspace.unavailable")}</p>)}
  </>;
}

export default function MySpacePage() {
  const { t } = useTranslation("myspace");
  const { restaurantContext: context } = useContext(GlobalContext);
  const { query, asPath } = useRouter();
  const user = context.userConnected;
  if (!context.isAuth) return null;
  if (user && user.role !== "employee") return <NoAvailableComponent dataLoading={context.dataLoading} mySpace />;
  const section = resolvePersonalSection({ ...query, leave: query.leave || asPath.endsWith("#my-leave-requests") });
  const restaurant = context.restaurantData;
  return <>
    <Head><title>{t("workspace.title")} | Gusto Manager</title></Head>
    <NavComponent />
    <div className="min-h-screen bg-[#f5f4f9] text-darkBlue tablet:ml-[88px]">
      <div className="px-2 tablet:px-4"><SettingsComponent dataLoading={context.dataLoading} setDataLoading={context.setDataLoading}
        closeEditing={context.closeEditing} setRestaurantData={context.setRestaurantData} restaurantData={restaurant} /></div>
      <main className="grid w-full min-w-0 content-start gap-5 px-4 py-5 midTablet:px-6 tablet:pb-8">
        {context.dataLoading || !user ? <p role="status" className={card}>{t("workspace.loading")}</p>
          : !restaurant?._id ? <p role="status" className={card}>{t("workspace.selectRestaurant")}</p>
          : <EmployeeWorkspace key={`${restaurant._id}:${user.id}`} context={context} query={query} section={section} />}
      </main>
    </div>
  </>;
}

export async function getStaticProps({ locale }) {
  return { props: { ...(await serverSideTranslations(locale, ["common", "myspace", "planning"])) } };
}
