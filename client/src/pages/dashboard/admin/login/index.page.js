import Head from "next/head";
import { useEffect } from "react";
import { useRouter } from "next/router";
import { serverSideTranslations } from "next-i18next/serverSideTranslations";
import FormAdminComponent from "@/components/dashboard/admin/_shared/form/form.admin.component";
import { adminLoginDestination } from "@/components/dashboard/admin/_shared/utils/admin-auth.utils";

export default function AdminLoginPage() {
  const router = useRouter();

  useEffect(() => {
    const token = localStorage.getItem("admin-token");

    if (token && router.isReady) {
      router.replace(adminLoginDestination(router.query));
    }
  }, [router]);

  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const y = window.pageYOffset || 0;

    const prev = {
      overscroll: html.style.overscrollBehaviorY,
      overflow: body.style.overflow,
      position: body.style.position,
      top: body.style.top,
      width: body.style.width,
    };

    html.style.overscrollBehaviorY = "none";
    body.style.overflow = "hidden";
    body.style.position = "fixed";
    body.style.top = `-${y}px`;
    body.style.width = "100%";

    return () => {
      html.style.overscrollBehaviorY = prev.overscroll;
      body.style.overflow = prev.overflow;
      body.style.position = prev.position;
      body.style.top = prev.top;
      body.style.width = prev.width;
      window.scrollTo(0, y);
    };
  }, []);

  return (
    <>
      <Head>
        <title>Gusto Manager</title>
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, viewport-fit=cover"
        />
      </Head>

      <div
        className="
          fixed inset-0 h-[100svh] overscroll-none
          bg-[url('/img/bg-2.webp')] bg-cover bg-center
          flex items-center justify-center
        "
      >
        <FormAdminComponent />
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
