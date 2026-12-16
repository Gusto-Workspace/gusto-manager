import { useState } from "react";
import { BookOpen, Euro, Layers3, Plus, Search, Trash2, X } from "lucide-react";
import { useTranslation } from "next-i18next";
import { copiedDish, newMenuId, removeCategory, repairPairs, titleForFormula } from "@/_assets/utils/menus.mjs";
import { IconButton, MenuButton, MenuDialog, MenuInput, MoveButtons, Panel, SortableMenuItems, SortableMenuRow } from "./menus-ui";
import styles from "./menus.module.css";

function CategoryPicker({ card, onClose, onAdd }) {
  const { t } = useTranslation("menus");
  const [name, setName] = useState("");
  function submit(event) {
    event.preventDefault();
    if (name.trim()) onAdd(name.trim());
  }
  return <MenuDialog title={t("addCategory")} onClose={onClose}>
    <p className={styles.muted}>{t("suggestionsLabel")}</p>
    <div className={styles.chips}>{t("suggestions", { returnObjects: true }).map((label) =>
      <button type="button" className={styles.chip} key={label} onClick={() => onAdd(label)}>{label}</button>,
    )}</div>
    {card.length > 0 && <>
      <p className={styles.muted}>{t("cardCategories")}</p>
      <div className={styles.chips}>{card.map((cat) =>
        <button type="button" className={styles.chip} key={cat._id} onClick={() => onAdd(cat.name, cat.description)}>{cat.name}</button>,
      )}</div>
    </>}
    <form onSubmit={submit} className={styles.dialogForm}>
      <MenuInput label={t("customCategory")} value={name} onChange={(event) => setName(event.target.value)} />
      <div className={styles.actions}><MenuButton onClick={onClose}>{t("cancel")}</MenuButton>
        <MenuButton primary type="submit" disabled={!name.trim()}>{t("add")}</MenuButton></div>
    </form>
  </MenuDialog>;
}

const fold = (text) => String(text ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

function DishPicker({ card, onClose, onAdd }) {
  const { t } = useTranslation("menus");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState({});
  const needle = fold(query.trim());
  const selection = Object.values(picked);
  const groups = card.flatMap((cat) => [
    { id: cat._id, label: cat.name, dishes: cat.dishes ?? [] },
    ...(cat.subCategories || []).map((sub) => ({
      id: sub._id, label: `${cat.name} / ${sub.name}`, dishes: sub.dishes ?? [],
    })),
  ]).map((group) => ({
    ...group, dishes: group.dishes.filter((dish) => fold(`${group.label} ${dish.name} ${dish.description ?? ""}`).includes(needle)),
  })).filter((group) => group.dishes.length > 0);

  function toggle(dish) {
    setPicked((current) => {
      const next = { ...current };
      if (next[dish._id]) delete next[dish._id];
      else next[dish._id] = dish;
      return next;
    });
  }

  return <MenuDialog drawer title={t("addFromCard")} onClose={onClose}>
    <p className={styles.muted}>{t("copyExplanation")}</p>
    <div className={styles.search}>
      <Search size={16} aria-hidden="true" />
      <MenuInput label={t("dishSearch")} labelHidden placeholder={t("dishSearch")} value={query} onChange={(event) => setQuery(event.target.value)} />
    </div>
    <div className={styles.catalogResults}>
      {!groups.length && <p className={styles.muted}>{t("noDishResults")}</p>}
      {groups.map((group) => <section key={group.id}>
        <h3>{group.label}</h3>
        {group.dishes.map((dish) => <label key={dish._id} className={styles.catalogItem}>
          <input type="checkbox" checked={Boolean(picked[dish._id])} onChange={() => toggle(dish)} />
          <span><strong>{dish.name}</strong>{dish.description && <span className={styles.muted}>{dish.description}</span>}</span>
        </label>)}
      </section>)}
    </div>
    <div className={styles.drawerFooter}>
      <span className={styles.muted} role="status">{t("picked", { count: selection.length })}</span>
      <MenuButton onClick={onClose}>{t("cancel")}</MenuButton>
      <MenuButton primary disabled={!selection.length} onClick={() => onAdd(selection)}>{t("addSelection")}</MenuButton>
    </div>
  </MenuDialog>;
}

function InlineDescription({ label, placeholder, value, onChange, error }) {
  const [editing, setEditing] = useState(false);
  return editing ? <MenuInput label={label} labelHidden placeholder={placeholder} multiline rows={2}
    className={styles.descriptionEditor} value={value} error={error} autoFocus
    onBlur={() => setEditing(false)} onChange={(event) => onChange(event.target.value)} />
    : <div className={styles.descriptionDisplay}>
      <button type="button" className={styles.descriptionText} aria-label={value ? label : undefined}
        onClick={() => setEditing(true)}>
        {value || <><Plus size={14} aria-hidden="true" />{placeholder}</>}
      </button>
      {error && <span className={styles.fieldError}>{error}</span>}
    </div>;
}

function DishRow({ dish, cat, index, error, focused, onChange, onMove, onDelete }) {
  const { t } = useTranslation("menus");
  const [showSupplement, setShowSupplement] = useState(false);
  return <SortableMenuRow id={dish._id} label={t("dragDish")} className={styles.dishWrap}>
    {(handle) => <>
      <div className={styles.dish}>
        {handle}
        <div className={styles.dishName}>
          <MenuInput label={t("dishName")} labelHidden placeholder={t("dishName")} value={dish.name} autoFocus={focused}
            error={error("name")} onChange={(event) => onChange("name", event.target.value)} />
        </div>
        <div className={styles.rowTools}>
          <MoveButtons items={cat.dishes} index={index} onMove={onMove} />
          <IconButton icon={Euro} label={t("addSupplement")} onClick={() => setShowSupplement(true)} />
          <IconButton icon={Trash2} danger label={t("deleteDish")} onClick={onDelete} />
        </div>
        <div className={styles.dishDetails}>
          <InlineDescription label={t("dishDescription")} placeholder={t("descriptionOptional")}
            value={dish.description} error={error("description")} onChange={(value) => onChange("description", value)} />
          {(showSupplement || dish.supplement !== "") && <div className={styles.supplement}>
            <MenuInput label={t("supplement")} labelHidden inputMode="decimal" placeholder="0,00" value={dish.supplement}
              suffix="€" autoFocus={showSupplement} error={error("supplementMinor")}
              onChange={(event) => onChange("supplement", event.target.value)} />
            <IconButton icon={X} label={t("removeSupplement")} onClick={() => { onChange("supplement", ""); setShowSupplement(false); }} />
          </div>}
        </div>
      </div>
      {cat.dishes[index + 1] && <div className={styles.separator}>
        <div aria-label={t("separator")} role="group">
          {["or", "and"].map((kind) => <button type="button" key={kind} aria-pressed={dish.separatorAfter === kind}
            onClick={() => onChange("separatorAfter", kind)}>{t(kind)}</button>)}
        </div>
      </div>}
    </>}
  </SortableMenuRow>;
}

export default function MenuComposition({ draft, card, update, error }) {
  const { t } = useTranslation("menus");
  const [modal, setModal] = useState(null);
  const [focusDish, setFocusDish] = useState(null);
  const close = () => setModal(null);
  const setCategories = (categories) => update((previous) => ({ ...previous, categories }));
  const editCategory = (id, change) => update((previous) => ({
    ...previous, categories: previous.categories.map((cat) => cat._id === id ? change(cat) : cat),
  }));
  const assignDishes = (id, dishes) => editCategory(id, (cat) => ({ ...cat, dishes: repairPairs(cat.dishes, dishes) }));
  const addDishes = (id, dishes) => editCategory(id, (cat) => ({ ...cat, dishes: repairPairs(cat.dishes, [...cat.dishes, ...dishes]) }));
  const modalFormulas = modal?.type === "remove" ? draft.formulas.filter((f) => f.categoryIds.includes(modal.id)) : [];

  return <Panel icon={Layers3} title={t("composition")}>
    {error("categories") && <p className={styles.fieldError}>{error("categories")}</p>}
    {draft.categories.length === 0 && <p className={styles.emptyComposition}>{t("emptyComposition")}</p>}
    <SortableMenuItems items={draft.categories} onReorder={setCategories}>
      {draft.categories.map((cat, index) => {
        const path = `categories.${index}`;
        return <SortableMenuRow key={cat._id} id={cat._id} label={t("dragCategory")} className={styles.category}>
          {(handle) => <>
            <div className={styles.categoryHead}>
              {handle}
              <MenuInput label={t("categoryName")} labelHidden placeholder={t("categoryName")} value={cat.name}
                error={error(`${path}.name`)} onChange={(event) => editCategory(cat._id, (item) => ({ ...item, name: event.target.value }))} />
              <div className={styles.rowTools}>
                <MoveButtons items={draft.categories} index={index} onMove={setCategories} />
                <IconButton icon={Trash2} danger label={t("deleteCategory")} onClick={() => {
                  if (draft.formulas.some((f) => f.categoryIds.includes(cat._id))) setModal({ type: "remove", id: cat._id });
                  else update((previous) => removeCategory(previous, cat._id));
                }} />
              </div>
            </div>
            <div className={styles.categoryBody}>
              <InlineDescription label={t("categoryDescription")} placeholder={t("categoryDescriptionOptional")}
                value={cat.description} error={error(`${path}.description`)}
                onChange={(value) => editCategory(cat._id, (item) => ({ ...item, description: value }))} />
              <SortableMenuItems items={cat.dishes} onReorder={(next) => assignDishes(cat._id, next)}>
                {cat.dishes.map((dish, dishIndex) => <DishRow key={dish._id} cat={cat} dish={dish} index={dishIndex}
                  focused={focusDish === dish._id} error={(field) => error(`${path}.dishes.${dishIndex}.${field}`)}
                  onMove={(next) => assignDishes(cat._id, next)} onDelete={() => assignDishes(cat._id, cat.dishes.filter((item) => item._id !== dish._id))}
                  onChange={(field, value) => editCategory(cat._id, (item) => ({
                    ...item, dishes: item.dishes.map((current) => current._id === dish._id ? { ...current, [field]: value } : current),
                  }))} />)}
              </SortableMenuItems>
              <div className={styles.dishActions}>
                <MenuButton onClick={() => {
                  const dish = copiedDish({});
                  setFocusDish(dish._id);
                  addDishes(cat._id, [dish]);
                }}><Plus size={15} />{t("addDish")}</MenuButton>
                <MenuButton onClick={() => setModal({ type: "card", id: cat._id })}><BookOpen size={16} aria-hidden="true" />{t("fromCard")}</MenuButton>
              </div>
            </div>
          </>}
        </SortableMenuRow>;
      })}
    </SortableMenuItems>
    <button className={styles.addDashed} type="button" onClick={() => setModal({ type: "category" })}>
      <Plus size={18} aria-hidden="true" />{t("addCategory")}
    </button>
    {modal?.type === "category" && <CategoryPicker card={card} onClose={close} onAdd={(name, details = "") => {
      setCategories([...draft.categories, { _id: newMenuId(), name, description: details, dishes: [] }]);
      close();
    }} />}
    {modal?.type === "card" && <DishPicker card={card} onClose={close} onAdd={(dishes) => {
      addDishes(modal.id, dishes.map((dish) => copiedDish(dish)));
      close();
    }} />}
    {modal?.type === "remove" && <MenuDialog title={t("deleteCategory")} onClose={close}>
      <p>{t("removeLinkedCategory")}</p>
      <ul className={styles.formulaWarnings}>{modalFormulas.map((formula) =>
        <li key={formula._id}>{titleForFormula(formula, draft.categories) || t("untitledFormula")}</li>,
      )}</ul>
      <div className={styles.actions}><MenuButton onClick={close}>{t("cancel")}</MenuButton>
        <MenuButton primary onClick={() => { update((previous) => removeCategory(previous, modal.id)); close(); }}>{t("deleteCategory")}</MenuButton></div>
    </MenuDialog>}
  </Panel>;
}
