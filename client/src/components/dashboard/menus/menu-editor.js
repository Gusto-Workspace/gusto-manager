import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next";
import { Check, Eye, Info } from "lucide-react";
import CatalogHeader from "../_shared/catalog-header.dashboard.component";
import { menusApi } from "@/_assets/utils/menus-api";
import { emptyDraft, menuDraft, newMenuId, saveMenuDraft } from "@/_assets/utils/menus.mjs";
import { localMenuError, MenuButton, MenuDialog, MenuInput, Panel } from "./menus-ui";
import MenuComposition from "./menu-composition";
import MenuPricing from "./menu-pricing";
import MenuPreview from "./menu-preview";
import styles from "./menus.module.css";

const listPath = "/dashboard/menus";

export default function MenuEditor({ restaurant, menuId, menuList }) {
  const { t } = useTranslation("menus");
  const router = useRouter();
  const api = useMemo(() => menusApi(restaurant._id), [restaurant._id]);
  const menu = menuList.list?.menus.find(({ id }) => id === menuId);
  const [draft, setDraft] = useState(() => menuId ? (menu ? menuDraft(menu) : null) : emptyDraft());
  const [revision, setRevision] = useState(menu?.revision);
  const [saveError, setSaveError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [confirm, setConfirm] = useState(null);
  const [serverRecord, setServerRecord] = useState(null);
  const [loadingServer, setLoadingServer] = useState(false);
  const [saving, setSaving] = useState(false);
  const baseline = useRef(JSON.stringify(draft));
  const bypass = useRef(false);
  const lock = useRef(false);
  const key = useRef(null);
  const dirty = draft !== null && JSON.stringify(draft) !== baseline.current;

  useEffect(() => {
    if (!menu || dirty || (revision !== undefined && menu.revision <= revision)) return;
    const state = menuDraft(menu);
    baseline.current = JSON.stringify(state);
    setDraft(state);
    setRevision(menu.revision);
  }, [menu, dirty, revision]);

  useEffect(() => {
    if (!dirty) return;
    function beforeUnload(event) {
      if (bypass.current) return;
      event.preventDefault();
      event.returnValue = "";
    }
    function protectRoute(url) {
      if (bypass.current || url.split("#")[0] === router.asPath.split("#")[0]) return;
      if (window.confirm(t("discardText"))) return;
      const error = Object.assign(new Error(t("discardCancelled")), { cancelled: true });
      router.events.emit("routeChangeError", error, url, { shallow: false });
      throw error;
    }
    window.addEventListener("beforeunload", beforeUnload);
    router.events.on("routeChangeStart", protectRoute);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      router.events.off("routeChangeStart", protectRoute);
    };
  }, [dirty, router, t]);

  function exit() {
    bypass.current = true;
    void router.push(listPath).catch(() => { bypass.current = false; });
  }

  function cancel() {
    if (lock.current) return;
    if (dirty) setConfirm("exit");
    else exit();
  }

  function update(change) {
    setFieldErrors({});
    setDraft(change);
  }

  function fieldError(path) {
    const clientError = fieldErrors[path];
    if (clientError) return t(clientError);
    if (saveError?.fields.some((field) => field.path === path)) return t("invalidField");
    return undefined;
  }

  async function save(confirmed = false) {
    if (!draft || lock.current) return;
    if (menuId && !dirty) return exit();
    const losingPricing = draft.kind === "formulas" ? !!draft.singlePrice.trim() : draft.formulas.some((formula) =>
      formula.categoryIds.length || formula.price.trim() || formula.nameOverride.trim() || formula.description.trim());
    if (!confirmed && losingPricing) return setConfirm("pricing");
    setConfirm(null);
    setSaveError(null);
    lock.current = true;
    setSaving(true);
    try {
      if (!key.current) key.current = newMenuId();
      const response = await saveMenuDraft(api, draft, { id: menuId, revision, key: key.current });
      if (response.errors) {
        setFieldErrors(response.errors);
        const first = Object.keys(response.errors)[0];
        requestAnimationFrame(() => {
          const invalid = document.querySelector('[aria-invalid="true"]');
          if (invalid) invalid.focus();
          else document.getElementById(first.startsWith("pricing") ? "menu-editor-pricing" : "menu-editor-errors")
            ?.scrollIntoView({ block: "nearest" });
        });
      } else {
        baseline.current = JSON.stringify(draft);
        await menuList.refresh(true);
        exit();
      }
    } catch (failure) {
      setSaveError(localMenuError(failure, t));
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  async function openServer() {
    setLoadingServer(true);
    try {
      setServerRecord(await api.get(menuId));
    } catch (failure) {
      setSaveError((previous) => ({ ...previous, comparisonError: localMenuError(failure, t).text }));
    } finally {
      setLoadingServer(false);
    }
  }

  function acceptRevision(keepDraft) {
    const current = menuDraft(serverRecord.menu);
    baseline.current = JSON.stringify(current);
    if (!keepDraft) setDraft(current);
    setRevision(serverRecord.menu.revision);
    setServerRecord(null);
    setSaveError(null);
    setFieldErrors({});
  }

  const subtitle = menuId ? t("editTitle") : t("newMenu");
  const errorBlock = saveError || Object.keys(fieldErrors).length > 0;
  return <section className={styles.module}>
    <CatalogHeader title={t("menus")} subtitle={subtitle} onBack={cancel} backLabel={t("back")}
      actions={draft && <div className={styles.actions}>
        <a className={`${styles.button} ${styles.jumpPreview}`} href="#menu-preview"><Eye size={16} />{t("preview")}</a>
        <MenuButton onClick={cancel} disabled={saving}>{t("cancel")}</MenuButton>
        <MenuButton primary onClick={() => save()} disabled={saving}><Check size={17} />{saving ? t("saving") : t("saveMenu")}</MenuButton>
      </div>} />
    {!draft ? <div role="alert" className={styles.alert}>
      <p>{menuList.error ? localMenuError(menuList.error, t).text : t("notFound")}</p>
      <MenuButton onClick={() => void menuList.refresh()}>{t("retry")}</MenuButton>
    </div> : <>
      {errorBlock && <div id="menu-editor-errors" role="alert" className={styles.alert}>
        {saveError ? <><p>{saveError.text}</p>
          {saveError.comparisonError && <p>{saveError.comparisonError}</p>}
          {saveError.code === "REVISION_CONFLICT" && <MenuButton disabled={loadingServer} onClick={openServer}>{t("viewServer")}</MenuButton>}
        </> : <p>{fieldError("content") || t("checkFields")}</p>}
      </div>}
      <div className={styles.workspace}>
        <div className={styles.editorColumn}>
          <fieldset disabled={saving} className={styles.editorFields}>
            <Panel icon={Info} title={t("general")}>
              <MenuInput label={t("menuName")} value={draft.name} placeholder={t("menuNamePlaceholder")} error={fieldError("name")}
                onChange={(event) => update((previous) => ({ ...previous, name: event.target.value }))} />
              <MenuInput label={t("descriptionOptional")} value={draft.description} multiline rows={3}
                placeholder={t("generalDescriptionPlaceholder")} error={fieldError("description")}
                onChange={(event) => update((previous) => ({ ...previous, description: event.target.value }))} />
              <label className={styles.toggle}><input type="checkbox" checked={draft.visible}
                onChange={(event) => update((previous) => ({ ...previous, visible: event.target.checked }))} />
                <span>{t("visibleOnSite")}</span>
              </label>
            </Panel>
            <MenuComposition draft={draft} card={restaurant.dish_categories ?? []} update={update} error={fieldError} />
            <div id="menu-editor-pricing"><MenuPricing draft={draft} update={update} error={fieldError} /></div>
          </fieldset>
          <footer className={styles.editorFooter}>
            <span className={styles.muted}>{t(dirty ? "dirty" : "clean")}</span>
            <div className={styles.actions}>
              <MenuButton onClick={cancel} disabled={saving}>{t("cancel")}</MenuButton>
              <MenuButton primary onClick={() => save()} disabled={saving}><Check size={16} />{saving ? t("saving") : t("saveMenu")}</MenuButton>
            </div>
          </footer>
        </div>
        <MenuPreview draft={draft} restaurantName={restaurant.name} />
      </div>
    </>}
    {confirm && <MenuDialog title={t(confirm === "exit" ? "discardTitle" : "losePricingTitle")} onClose={() => setConfirm(null)}>
      <p>{t(confirm === "exit" ? "discardText" : "losePricingText")}</p>
      <div className={styles.actions}>
        <MenuButton onClick={() => setConfirm(null)}>{t("continueEditing")}</MenuButton>
        <MenuButton primary onClick={confirm === "exit" ? exit : () => save(true)}>{t(confirm === "exit" ? "discard" : "saveMenu")}</MenuButton>
      </div>
    </MenuDialog>}
    {serverRecord && <MenuDialog title={t("serverTitle")} onClose={() => setServerRecord(null)}>
      <p>{t("serverExplanation")}</p>
      <MenuPreview inline draft={menuDraft(serverRecord.menu)} restaurantName={restaurant.name} />
      <div className={styles.actions}>
        <MenuButton onClick={() => acceptRevision(false)}>{t("replaceDraft")}</MenuButton>
        <MenuButton primary onClick={() => acceptRevision(true)}>{t("keepDraftAndRevision")}</MenuButton>
      </div>
    </MenuDialog>}
  </section>;
}
