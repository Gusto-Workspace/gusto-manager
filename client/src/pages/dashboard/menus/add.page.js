import { useContext } from "react";
import Head from "next/head";

// I18N
import { serverSideTranslations } from "next-i18next/serverSideTranslations";

// CONTEXT
import { GlobalContext } from "@/contexts/global.context";

// COMPONENTS
import NavComponent from "@/components/_shared/nav/nav.component";
import SettingsComponent from "@/components/_shared/settings/settings.component";
import NoAvailableComponent from "@/components/_shared/options/no-available.options.component";
import { useRouter } from "next/router";
import MenuEditor from "@/components/dashboard/menus/menu-editor";

export default function AddMenuPage() {
  const { restaurantContext } = useContext(GlobalContext);
  const router = useRouter();
  const { restaurantData: restaurant, menuList } = restaurantContext;

  return (
    <>
      <Head>
        <title>Gusto Manager</title>
      </Head>

      <div>
        <div className="flex">
          <NavComponent />

          <div className="tablet:ml-[88px] bg-lightGrey text-darkBlue flex-1 min-w-0 px-2 p-6 mobile:p-6 mobile:px-6 flex flex-col gap-6 min-h-screen">
            <SettingsComponent
              dataLoading={restaurantContext.dataLoading}
              setDataLoading={restaurantContext.setDataLoading}
              closeEditing={restaurantContext.closeEditing}
              setRestaurantData={restaurantContext.setRestaurantData}
              restaurantData={restaurantContext.restaurantData}
            />

            {restaurantContext.dataLoading || !router.isReady || (router.query.menuId && menuList.loading) ? (
              <NoAvailableComponent dataLoading />
            ) : restaurantContext.isAuth && (
              menuList.enabled && menuList.error?.response?.status !== 403 ? (
                <MenuEditor key={`${restaurant._id}:${String(router.query.menuId || "")}`}
                  restaurant={restaurant} menuId={router.query.menuId} menuList={menuList} />
              ) : (
                <NoAvailableComponent dataLoading={restaurantContext.dataLoading} />
              )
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
      ...(await serverSideTranslations(locale, ["common", "menus"])),
    },
  };
}
