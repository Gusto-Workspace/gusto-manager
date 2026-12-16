import { cloneElement, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next";
import { rectSortingStrategy } from "@dnd-kit/sortable";
import { restrictToParentElement, restrictToWindowEdges } from "@dnd-kit/modifiers";
import { Copy, Eye } from "lucide-react";
import CatalogDeleteDialog from "../_shared/catalog-delete-dialog.dashboard.component";
import CatalogHeader, { CatalogActionButton } from "../_shared/catalog-header.dashboard.component";
import RestaurantMenuPrintAction from "../_shared/restaurant-menu-print-action.dashboard.component";
import { DeleteSvg, DragMultiSvg, MenuSvg, NoVisibleSvg, RightArrowSvg } from "../../_shared/_svgs/_index";
import { menusApi } from "@/_assets/utils/menus-api";
import { formatAmount, menuDraft, newMenuId } from "@/_assets/utils/menus.mjs";
import { IconButton, localMenuError, MenuButton, MenuDialog, SortableMenuItems, SortableMenuRow } from "./menus-ui";
import MenuPreview from "./menu-preview";
import styles from "./menus.module.css";

function MenuCardAction({ label, actionLabel, tone, disabled, onClick, children }) {
  return <button type="button" aria-label={actionLabel} title={actionLabel} disabled={disabled} onClick={onClick}
    className="flex min-w-0 flex-col items-center gap-1 px-1 py-1 text-[11px] text-darkBlue/70 transition disabled:opacity-45">
    <span aria-hidden="true" className={`inline-flex h-8 w-8 items-center justify-center rounded-full border ${tone}`}>{children}</span>
    <span className="text-center [overflow-wrap:anywhere]">{label}</span>
  </button>;
}

export default function MenuList({ restaurant, menuList }) {
  const { t, i18n } = useTranslation("menus");
  const router = useRouter();
  const api = useMemo(() => menusApi(restaurant._id), [restaurant._id]);
  const { list, refresh } = menuList;
  const [optimisticOrder, setOptimisticOrder] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState(null);
  const [preview, setPreview] = useState(null);
  const lock = useRef(false);
  const copyKeys = useRef(new Map());
  const live = useRef(true);
  const displayedError = error || (menuList.error && localMenuError(menuList.error, t));

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  async function perform(action, writesMenus = false) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try { await action(); }
    catch (failure) {
      if (live.current) setError(localMenuError(failure, t));
    } finally {
      if (writesMenus) await refresh(true);
      lock.current = false;
      if (live.current) {
        setOptimisticOrder(null);
        setBusy(false);
      }
    }
  }

  function changeOrder(menus) {
    if (!list.canReorder) return;
    void perform(async () => {
      setOptimisticOrder(menus);
      await api.reorder(menus.map(({ id }) => id), list.orderRevision);
    }, true);
  }

  function duplicate(menu) {
    void perform(async () => {
      const attempt = `${menu.id}:${menu.revision}`;
      if (!copyKeys.current.has(attempt)) copyKeys.current.set(attempt, newMenuId());
      await api.duplicate(menu.id, menu.revision, copyKeys.current.get(attempt), i18n.language);
      copyKeys.current.delete(attempt);
    }, true);
  }

  function toggleVisibility(menu) {
    void perform(() => api.visibility(menu.id, !menu.visible, menu.revision), true);
  }

  const close = () => setModal(null);
  const money = (minor) => formatAmount(minor, i18n.language);
  const newPath = "/dashboard/menus/add";
  const edit = (id) => void router.push({ pathname: newPath, query: { menuId: id } });

  return <section className="flex min-w-0 flex-col gap-6">
    <CatalogHeader icon={<MenuSvg width={30} height={30} fillColor="#131E3690" />} title={t("menus")}
      actions={<>
        <RestaurantMenuPrintAction website={restaurant.website} />
        <CatalogActionButton label={t("newMenu")} onClick={() => router.push(newPath)} />
      </>} />
    {displayedError && <div className={styles.alert} role="alert"><p>{displayedError.text}</p>
      <MenuButton disabled={busy} onClick={() => perform(refresh)}>{t("retry")}</MenuButton>
    </div>}
    {list && list.menus.length === 0 && <div className={styles.panel}>{t("emptyMenus")}</div>}
    {list && list.menus.length > 0 && <>
      {!list.canReorder && <p className={styles.muted}>{t("orderUnavailable")}</p>}
      <SortableMenuItems items={optimisticOrder ?? list.menus} onReorder={changeOrder} strategy={rectSortingStrategy}
        modifiers={[restrictToParentElement, restrictToWindowEdges]} disabled={busy || !list.canReorder}>
        <div className="grid grid-cols-1 gap-4 midTablet:grid-cols-2 desktop:grid-cols-3">{(optimisticOrder ?? list.menus).map((menu) =>
          <SortableMenuRow key={menu.id} id={menu.id} label={t("dragMenu")} disabled={busy || !list.canReorder}
            className="flex min-w-0 flex-col gap-3 rounded-2xl border border-darkBlue/10 bg-white/80 p-4 shadow-[0_18px_45px_rgba(19,30,54,0.06)] transition-shadow hover:shadow-[0_22px_55px_rgba(19,30,54,0.10)]">
            {(handle) => <>
              <div className="pointer-events-none absolute inset-x-4 top-4 flex items-start justify-between">
                {cloneElement(handle, { className: `${styles.handle} pointer-events-auto inline-flex h-8 w-8 items-center justify-center` },
                  <span aria-hidden="true"><DragMultiSvg width={18} height={18} fillColor="#737985" /></span>)}
                <IconButton className={`${styles.iconButton} pointer-events-auto`} icon={Eye} label={t("preview")} disabled={busy} onClick={() => setPreview(menuDraft(menu))} />
              </div>
              <div className="flex flex-1 flex-col items-center gap-2 px-2 text-center">
                <h2 className="mt-3 px-8 text-balance text-base font-medium [overflow-wrap:anywhere] tablet:text-lg">
                  {menu.name?.trim() ? menu.name : t("unnamedMenu")}
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full border border-darkBlue/10 bg-white px-3 py-0.5 text-[11px] text-darkBlue/70">
                  <span className={`h-1.5 w-1.5 rounded-full ${menu.visible ? "bg-[#4ead7a]" : "bg-darkBlue/30"}`} />
                  {t(menu.visible ? "visible" : "hidden")}
                </span>
                <div className="mt-auto w-full pt-2">
                  {menu.pricing.kind === "formulas" ?
                    <ul className="flex max-h-[110px] flex-col gap-1 overflow-y-auto rounded-xl border border-darkBlue/5 bg-white/90 px-3 py-2 text-sm text-darkBlue/80">
                      {menu.pricing.formulas.map((formula) =>
                        <li key={formula._id} className="flex items-baseline justify-between gap-2">
                          <span className="min-w-0 text-left [overflow-wrap:anywhere]">{formula.displayName}</span>
                          <span className="shrink-0 whitespace-nowrap text-darkBlue">{money(formula.amountMinor)}</span>
                        </li>)}
                    </ul> :
                    <div className="flex h-[110px] flex-col items-center justify-center rounded-xl border border-dashed border-darkBlue/15 bg-white/80 px-4 text-xs text-darkBlue/60">
                      {menu.pricing.amountMinor == null ? t("noPriceMenu") : <>
                        <span>{t("singlePriceMenu")}</span>
                        <span className="mt-2 text-lg font-normal text-darkBlue">{money(menu.pricing.amountMinor)}</span>
                      </>}
                    </div>}
                </div>
              </div>
              <hr className="mt-1 h-px border-0 bg-darkBlue/10" />
              <div className="grid grid-cols-4 gap-1 pt-1">
                <MenuCardAction label={t(menu.visible ? "visible" : "hidden")}
                  actionLabel={t(menu.visible ? "hideMenu" : "showMenu")}
                  tone={menu.visible ? "border-[#4ead7a80] bg-[#4ead7a1a]" : "border-darkBlue/15 bg-darkBlue/5"}
                  disabled={busy} onClick={() => toggleVisibility(menu)}>
                  <NoVisibleSvg width={14} height={14} strokeColor={menu.visible ? "#167a47" : "#6b7280"} fillColor={menu.visible ? "#167a47" : "#6b7280"} />
                </MenuCardAction>
                <MenuCardAction label={t("deleteMenuAction")} tone="border-[#ef444480] bg-[#ef44441a]"
                  disabled={busy} onClick={() => setModal({ menu })}>
                  <DeleteSvg width={14} height={14} strokeColor="#b91c1c" fillColor="#b91c1c" />
                </MenuCardAction>
                <MenuCardAction label={t("duplicate")} tone="border-blue/40 bg-blue/10 text-blue"
                  disabled={busy} onClick={() => duplicate(menu)}><Copy size={14} /></MenuCardAction>
                <MenuCardAction label={t("accessMenuAction")} tone="border-[#4f46e580] bg-[#4f46e51a]"
                  disabled={busy} onClick={() => edit(menu.id)}>
                  <RightArrowSvg width={14} height={14} strokeColor="#4f46e5" fillColor="#4f46e5" />
                </MenuCardAction>
              </div>
            </>}
          </SortableMenuRow>,
        )}</div>
      </SortableMenuItems>
    </>}
    {preview && <MenuDialog title={t("privatePreview")} onClose={() => setPreview(null)}>
      <MenuPreview inline draft={preview} restaurantName={restaurant.name} />
    </MenuDialog>}
    {modal && <CatalogDeleteDialog
      title={t("deleteMenu")}
      name={modal.menu.name?.trim() ? modal.menu.name : t("unnamedMenu")}
      onCancel={close}
      onConfirm={() => {
        const { menu } = modal;
        close();
        void perform(() => api.remove(menu.id, menu.revision), true);
      }}
    />}
  </section>;
}
