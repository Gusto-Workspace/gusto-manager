import { useContext } from "react";
import Head from "next/head";

// I18N
import { i18n } from "next-i18next";
import { serverSideTranslations } from "next-i18next/serverSideTranslations";
import { useTranslation } from "next-i18next";

// CONTEXT
import { GlobalContext } from "@/contexts/global.context";

// SVG
import { RestaurantSvg } from "@/components/_shared/_svgs/restaurant.svg";

// COMPONENTS
import NavComponent from "@/components/_shared/nav/nav.component";
import SettingsComponent from "@/components/_shared/settings/settings.component";
import HoursRestaurantComponent from "@/components/dashboard/restaurant/hours.restaurant.component";
import ContactRestaurantComponent from "@/components/dashboard/restaurant/contact.restaurant.component";
import NoAvailableComponent from "@/components/_shared/options/no-available.options.component";

export default function RestaurantPage(props) {
  const { t } = useTranslation("restaurant");
  const { restaurantContext } = useContext(GlobalContext);

  function handleUpdateData(updatedRestaurant, limitsChanged = false) {
    restaurantContext.setRestaurantData((current) => ({ ...current, ...updatedRestaurant }));
    if (limitsChanged === true) {
      restaurantContext.fetchRestaurantData(localStorage.getItem("token"), updatedRestaurant._id);
    }
  }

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

  const user = restaurantContext.userConnected;
  const isEmployee = user?.role === "employee";

  const restaurant = restaurantContext.restaurantData;

  let employeeHasRestaurantAccess = true;

  if (isEmployee && restaurant) {
    const employeeInRestaurant = restaurant.employees?.find(
      (emp) => String(emp._id) === String(user.id)
    );

    const profile = employeeInRestaurant?.restaurantProfiles?.find(
      (p) => String(p.restaurant) === String(restaurant._id)
    );

    employeeHasRestaurantAccess = profile?.options?.restaurant === true;
  }

  return (
    <>
      <Head>
        <title>{title}</title>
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

            {!employeeHasRestaurantAccess ? (
              <NoAvailableComponent
                dataLoading={restaurantContext.dataLoading}
                 />
            ) : (
              <>
                <hr className="opacity-20" />

                <div className="flex gap-2 items-center">
                  <RestaurantSvg width={30} height={30} fillColor="#131E3690" />

                  <h1 className="pl-2 py-1 text-xl tablet:text-2xl">
                    {t("title")}
                  </h1>
                </div>

                <div className="flex flex-col gap-6">
                  <ContactRestaurantComponent
                    restaurantData={restaurantContext.restaurantData}
                    restaurantId={restaurantContext.restaurantData?._id}
                    handleUpdateData={handleUpdateData}
                    dataLoading={restaurantContext.dataLoading}
                    closeEditing={restaurantContext.closeEditing}
                  />

                  <HoursRestaurantComponent
                    openingHours={
                      restaurantContext.restaurantData?.opening_hours
                    }
                    exceptionalClosures={
                      restaurantContext.restaurantData?.exceptional_closures
                    }
                    exceptionalOpenings={
                      restaurantContext.restaurantData?.reservationsSettings
                        ?.exceptional_openings
                    }
                    restaurantId={restaurantContext.restaurantData?._id}
                    dataLoading={restaurantContext.dataLoading}
                    closeEditing={restaurantContext.closeEditing}
                    handleUpdateData={handleUpdateData}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

export async function getStaticProps({ locale }) {
  return {
    props: {
      ...(await serverSideTranslations(locale, ["common", "restaurant"])),
    },
  };
}
