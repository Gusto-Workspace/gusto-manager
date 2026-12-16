import { useState } from "react";
import { Eye, Monitor, Smartphone } from "lucide-react";
import { useTranslation } from "next-i18next";
import { categoriesForMenuPreview, formatAmount, parseEuros, titleForFormula } from "@/_assets/utils/menus.mjs";
import styles from "./menus.module.css";

export default function MenuPreview({ draft, restaurantName, inline = false }) {
  const { t, i18n } = useTranslation("menus");
  const [mobile, setMobile] = useState(false);
  const money = (input) => formatAmount(parseEuros(input), i18n.language);
  const singlePrice = draft.kind === "single" ? money(draft.singlePrice) : "";

  return <aside id={inline ? undefined : "menu-preview"} className={inline ? "" : styles.preview}>
    {!inline && <header className={styles.previewHead}>
      <h2 className={styles.sectionTitle}><Eye size={18} aria-hidden="true" />{t("previewTitle")}</h2>
      <div className={styles.previewControls}>
        <button type="button" aria-label={t("previewDesktop")} title={t("previewDesktop")} aria-pressed={!mobile} onClick={() => setMobile(false)}><Monitor size={17} /></button>
        <button type="button" aria-label={t("previewMobile")} title={t("previewMobile")} aria-pressed={mobile} onClick={() => setMobile(true)}><Smartphone size={17} /></button>
      </div>
    </header>}
    <div className={styles.previewFrame}>
      <div className={`${styles.paper} ${mobile ? styles.paperMobile : ""}`}>
        {restaurantName && <p className={styles.restaurantMark}>{restaurantName}</p>}
        {draft.name.trim() && <h2>{draft.name}</h2>}
        {draft.description && <p className={styles.paperDescription}>{draft.description}</p>}
        {(draft.name.trim() || draft.description) && <div className={styles.paperRule} aria-hidden="true" />}
        {singlePrice && <p className={styles.paperPrice}>{singlePrice}</p>}
        {draft.kind === "formulas" && draft.formulas.length > 0 && <section className={styles.paperRates}>
          <h3 className="sr-only">{t("paperFormulas")}</h3>
          {draft.formulas.map((formula) => <div key={formula._id} className={styles.paperFormula}>
            <div><span>{titleForFormula(formula, draft.categories)}</span><strong>{money(formula.price)}</strong></div>
            {formula.description && <p className={styles.paperDescription}>{formula.description}</p>}
          </div>)}
        </section>}
        {categoriesForMenuPreview(draft).map((cat) => <section key={cat._id} className={styles.paperSection}>
          {cat.name && <h3>{cat.name}</h3>}
          {cat.description && <p className={styles.paperDescription}>{cat.description}</p>}
          {cat.dishes.map((dish, index) => {
            const supplement = money(dish.supplement);
            return <div key={dish._id} className={styles.paperDish}>
              <div>{dish.name}{supplement && <small> (+{supplement})</small>}</div>
              {dish.description && <p className={styles.paperDescription}>{dish.description}</p>}
              {cat.dishes[index + 1] && <span className={styles.paperSeparator}>{t(dish.separatorAfter === "and" ? "andPaper" : "orPaper")}</span>}
            </div>;
          })}
        </section>)}
        <p className={styles.paperFinish}>{t("paperFinish")}</p>
      </div>
    </div>
    {!inline && <p className={styles.caption}>{t("previewNote")}</p>}
  </aside>;
}
