import { useContext } from "react";
import Head from "next/head";

// I18N
import { i18n } from "next-i18next";
import { serverSideTranslations } from "next-i18next/serverSideTranslations";

// CONTEXT
import { GlobalContext } from "@/contexts/global.context";

// COMPONENTS
import NavAdminComponent from "@/components/dashboard/admin/_shared/nav/nav.admin.component";
import ListSubscriptionsAdminComponent from "@/components/dashboard/admin/subscriptions/list-subscriptions.admin.component";

export default function SubscriptionsPage(props) {
  const { adminContext } = useContext(GlobalContext);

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

  if (!adminContext.isAuth) return null;

  return (
    <>
      <Head>
        <title>{title}</title>
      </Head>

      <div className="flex">
        <NavAdminComponent />

        <div className="tablet:ml-[88px] bg-lightGrey text-darkBlue min-w-0 flex-1 px-2 p-6 mobile:p-6 mobile:px-6 flex flex-col gap-6 min-h-screen">
          <ListSubscriptionsAdminComponent
            loading={adminContext.ownersSubscriptionsLoading}
            ownersSubscriptionsList={adminContext.ownersSubscriptionsList}
            pagination={adminContext.ownersSubscriptionsPagination}
            query={adminContext.ownersSubscriptionsQuery}
            counts={adminContext.ownersSubscriptionsCounts}
            attentionInvoices={adminContext.ownersSubscriptionsInvoices}
            loadError={adminContext.ownersSubscriptionsError}
            refreshSubscriptions={adminContext.fetchOwnersSubscriptionsList}
            canChangePayer={adminContext.canManageClients}
            canStop={adminContext.isSuperAdmin}
          />
        </div>
      </div>
    </>
  );
}

export async function getStaticProps({ locale }) {
  return {
    props: {
      ...(await serverSideTranslations(locale, ["common", "admin"])),
    },
  };
}
