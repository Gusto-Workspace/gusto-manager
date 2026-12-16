import { Check, ChevronLeft, ChevronRight, Euro, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "next-i18next";
import { newMenuId } from "@/_assets/utils/menus.mjs";
import { IconButton, MenuButton, MenuInput, MoveButtons, Panel } from "./menus-ui";
import styles from "./menus.module.css";

const blankFormula = () => ({ _id: newMenuId(), categoryIds: [], nameOverride: "", description: "", price: "" });

export default function MenuPricing({ draft, update, error }) {
  const { t } = useTranslation("menus");
  const setFormulas = (formulas) => update((current) => ({ ...current, formulas }));
  const setField = (id, field, value) => update((current) => ({
    ...current, formulas: current.formulas.map((formula) => formula._id === id ? { ...formula, [field]: value } : formula),
  }));

  return <Panel icon={Euro} title={t("pricing")}>
    {error("pricing") && <p className={styles.fieldError}>{error("pricing")}</p>}
    {draft.kind === "single" ? <>
      <div className={styles.singlePrice}>
        <MenuInput label={t("singlePriceOptional")} value={draft.singlePrice} inputMode="decimal" placeholder="0,00"
          error={error("pricing.amountMinor")} onChange={(event) => update((previous) => ({ ...previous, singlePrice: event.target.value }))} />
        <span aria-hidden="true">€</span>
      </div>
      <p className={styles.priceHint}>{t("priceHint")}</p>
      <MenuButton className={styles.softButton} onClick={() => update((previous) => ({
        ...previous, kind: "formulas", formulas: previous.formulas.length ? previous.formulas : [blankFormula()],
      }))}><Plus size={17} />{t("useFormulas")}</MenuButton>
    </> : <>
      <p className={styles.pricingHint}>{t("formulasHint")}</p>
      {draft.formulas.map((formula, index) => {
        const path = `pricing.formulas.${index}`;
        return <section className={styles.formula} key={formula._id}>
          <div className={styles.formulaHead}>
            <h3>{t("formulaNumber", { number: index + 1 })}</h3>
            <div className={styles.rowTools}>
              <MoveButtons items={draft.formulas} index={index} onMove={setFormulas} />
              <IconButton icon={Trash2} danger label={t("removeFormula")} onClick={() => setFormulas(draft.formulas.filter(({ _id }) => _id !== formula._id))} />
            </div>
          </div>
          <div className={styles.chips} aria-label={t("formulaCategories")} role="group">
            {!draft.categories.length && <span className={styles.muted}>{t("addCategoryFirst")}</span>}
            {draft.categories.map((cat) => {
              const picked = formula.categoryIds.includes(cat._id);
              return <button key={cat._id} type="button" aria-pressed={picked} className={styles.chip}
                onClick={() => setField(formula._id, "categoryIds", picked
                  ? formula.categoryIds.filter((id) => id !== cat._id) : [...formula.categoryIds, cat._id])}>
                {picked && <Check size={16} aria-hidden="true" />}
                {cat.name || t("unnamedCategory")}
              </button>;
            })}
          </div>
          {error(`${path}.categoryIds`) && <p className={styles.fieldError}>{error(`${path}.categoryIds`)}</p>}
          <MenuInput label={t("formulaPrice")} className={styles.formulaPrice} suffix="€" placeholder="0,00"
            inputMode="decimal" value={formula.price} error={error(`${path}.amountMinor`)}
            onChange={(event) => setField(formula._id, "price", event.target.value)} />
          <details className={styles.formulaDetails}>
            <summary><ChevronRight size={15} aria-hidden="true" />{t("formulaCustomization")}
              {(formula.nameOverride.trim() || formula.description.trim()) && <span className={styles.customized}>{t("customizationActive")}</span>}
            </summary>
            <div className={styles.formulaFields}>
              <MenuInput label={t("overrideName")} labelHidden placeholder={t("overrideName")} value={formula.nameOverride}
                error={error(`${path}.nameOverride`)}
                onChange={(event) => setField(formula._id, "nameOverride", event.target.value)} />
              <MenuInput label={t("formulaDescription")} labelHidden placeholder={t("formulaDescription")} multiline rows={2}
                value={formula.description} error={error(`${path}.description`)}
                onChange={(event) => setField(formula._id, "description", event.target.value)} />
            </div>
          </details>
        </section>;
      })}
      <button type="button" className={styles.addDashed} onClick={() => setFormulas([...draft.formulas, blankFormula()])}>
        <Plus size={18} aria-hidden="true" />{t("addFormula")}
      </button>
      <MenuButton className={styles.backToSingle} onClick={() => update((previous) => ({ ...previous, kind: "single" }))}>
        <ChevronLeft size={17} aria-hidden="true" />{t("useSingle")}
      </MenuButton>
    </>}
  </Panel>;
}
