import { useContext, useEffect, useState } from "react";
import Head from "next/head";

// I18N
import { i18n } from "next-i18next";
import { serverSideTranslations } from "next-i18next/serverSideTranslations";
import { useTranslation } from "next-i18next";

// CONTEXT
import { GlobalContext } from "@/contexts/global.context";

// COMPONENTS
import NavComponent from "@/components/_shared/nav/nav.component";
import SettingsComponent from "@/components/_shared/settings/settings.component";
import DashboardComponent from "@/components/dashboard/dashboard/dashboard.component";
import { getEmployeeDashboardOptions } from "@/_assets/utils/dashboard-access";

// SVG
import { AnalyticsSvg } from "@/components/_shared/_svgs/analytics.svg";

export default function DashboardPage(props) {
  const { t } = useTranslation("");
  const { restaurantContext } = useContext(GlobalContext);
  const restaurantId = restaurantContext?.restaurantData?._id;
  const hasReservationsModule =
    restaurantContext?.restaurantData?.options?.reservations;
  const hasTakeAwayModule =
    restaurantContext?.restaurantData?.options?.take_away;
  const dataLoading = restaurantContext.dataLoading;
  const ensureReservationsDay = restaurantContext.ensureReservationsDay;
  const ensureReservationsMonth = restaurantContext.ensureReservationsMonth;
  const ensureTakeAwayOrdersMonth = restaurantContext.ensureTakeAwayOrdersMonth;
  const userConnected = restaurantContext.userConnected;
  const employeeOptions =
    userConnected?.role === "employee"
      ? getEmployeeDashboardOptions(
          restaurantContext.restaurantData,
          userConnected,
        )
      : null;
  const canPreloadTakeAway = Boolean(
    hasTakeAwayModule &&
      (userConnected?.role === "owner" ||
        (userConnected?.role === "employee" && employeeOptions?.take_away)),
  );
  const [dashboardReservationsReadyFor, setDashboardReservationsReadyFor] =
    useState("");
  const dashboardReservationsReady =
    String(dashboardReservationsReadyFor) === String(restaurantId || "");

  useEffect(() => {
    if (!restaurantId) return;
    if (!hasReservationsModule) return;

    let cancelled = false;
    setDashboardReservationsReadyFor("");

    Promise.resolve(
      ensureReservationsDay?.(new Date(), {
        restaurantId,
      }),
    ).finally(() => {
      if (!cancelled) setDashboardReservationsReadyFor(String(restaurantId));
    });

    return () => {
      cancelled = true;
    };
  }, [restaurantId, hasReservationsModule, ensureReservationsDay]);

  useEffect(() => {
    if (!restaurantId) return;
    if (!hasReservationsModule) return;
    if (dataLoading || !dashboardReservationsReady) return;

    const prefetchCurrentMonth = () => {
      ensureReservationsMonth?.(new Date(), {
        restaurantId,
        activate: false,
        prefetchAdjacent: true,
      });
    };

    if (typeof window.requestIdleCallback === "function") {
      const idleId = window.requestIdleCallback(prefetchCurrentMonth, {
        timeout: 1500,
      });
      return () => window.cancelIdleCallback?.(idleId);
    }

    const timeoutId = window.setTimeout(prefetchCurrentMonth, 0);
    return () => window.clearTimeout(timeoutId);
  }, [
    dashboardReservationsReady,
    dataLoading,
    ensureReservationsMonth,
    restaurantId,
    hasReservationsModule,
  ]);

  useEffect(() => {
    if (!restaurantId || !canPreloadTakeAway || dataLoading) return;
    if (hasReservationsModule && !dashboardReservationsReady) return;

    const prefetchCurrentTakeAwayMonth = () => {
      Promise.resolve(
        ensureTakeAwayOrdersMonth?.(new Date(), {
          restaurantId,
          activate: false,
          prefetchAdjacent: false,
        }),
      ).catch(() => {});
    };

    if (typeof window.requestIdleCallback === "function") {
      const idleId = window.requestIdleCallback(prefetchCurrentTakeAwayMonth, {
        timeout: 1500,
      });
      return () => window.cancelIdleCallback?.(idleId);
    }

    const timeoutId = window.setTimeout(prefetchCurrentTakeAwayMonth, 0);
    return () => window.clearTimeout(timeoutId);
  }, [
    canPreloadTakeAway,
    dashboardReservationsReady,
    dataLoading,
    ensureTakeAwayOrdersMonth,
    hasReservationsModule,
    restaurantId,
  ]);

  let title;
  let description;

  switch (i18n.language) {
    case "en":
      title = "Gusto Manager";
      description = "";
      break;
    default:
      title = "Gusto Manager";
      description = "";
  }

  if (!restaurantContext.isAuth) return null;

  return (
    <>
      <Head>
        <title>{title}</title>

        {/* <>
          {description && <meta name="description" content={description} />}
          {title && <meta property="og:title" content={title} />}
          {description && (
            <meta property="og:description" content={description} />
          )}
          <meta
            property="og:url"
            content="https://lespetitsbilingues-newham.com/"
          />
          <meta property="og:type" content="website" />
          <meta property="og:image" content="/img/open-graph.jpg" />
          <meta property="og:image:width" content="1200" />
          <meta property="og:image:height" content="630" />
        </> */}
      </Head>

      <div>
        <div className="flex">
          <NavComponent />

          <div className="tablet:ml-[88px] bg-lightGrey text-darkBlue flex-1 px-2 p-6 mobile:p-6 mobile:px-6 flex flex-col gap-6 min-h-screen">
            <SettingsComponent
              dataLoading={restaurantContext.dataLoading}
              setDataLoading={restaurantContext.setDataLoading}
              closeEditing={restaurantContext.closeEditing}
              setRestaurantData={restaurantContext.setRestaurantData}
              restaurantData={restaurantContext.restaurantData}
            />

            <hr className="opacity-20" />

            <div className="flex justify-between">
              <div className="flex gap-2 items-center">
                <AnalyticsSvg width={30} height={30} strokeColor="#131E3690" />

                <h1 className="pl-2 py-1 text-xl tablet:text-2xl">
                  {t("index:titles.main")}
                </h1>
              </div>
            </div>

            <DashboardComponent
              key={restaurantId}
              menuList={restaurantContext.menuList}
              restaurantData={restaurantContext.restaurantData}
              dataLoading={restaurantContext.dataLoading}
              reservationsList={restaurantContext.reservationsList}
              canReadReservations={Boolean(hasReservationsModule && (
                userConnected?.role === "owner" ||
                (employeeOptions?.dashboard && employeeOptions?.reservations)
              ))}
            />
          </div>
        </div>
      </div>
    </>
  );
}

export async function getStaticProps({ locale }) {
  return {
    props: {
      ...(await serverSideTranslations(locale, [
        "common",
        "index",
        "transactions",
      ])),
    },
  };
}
