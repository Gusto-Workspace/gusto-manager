import { useEffect, useRef } from "react";
import { ChevronDown, ChevronUp, GripVertical, X } from "lucide-react";
import { useTranslation } from "next-i18next";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { menuRequestError, reorderById } from "@/_assets/utils/menus.mjs";
import styles from "./menus.module.css";

export function MenuButton({ primary, className = "", type = "button", ...props }) {
  return <button type={type} className={`${styles.button} ${primary ? styles.primary : ""} ${className}`} {...props} />;
}

export function IconButton({ icon: Icon, label, danger, ...props }) {
  return <MenuButton className={`${styles.iconButton} ${danger ? styles.danger : ""}`} title={label} aria-label={label} {...props}>
    <Icon size={16} aria-hidden="true" />
  </MenuButton>;
}

export function Panel({ icon: Icon, title, children }) {
  return <section className={styles.panel}>
    <h2 className={styles.sectionTitle}><Icon size={19} aria-hidden="true" />{title}</h2>
    {children}
  </section>;
}

export function MenuInput({ label, labelHidden, multiline, error, className = "", suffix, ...props }) {
  const Control = multiline ? "textarea" : "input";
  return <label className={`${styles.field} ${className}`}>
    <span className={labelHidden ? "sr-only" : ""}>{label}</span>
    {suffix ? <span className={styles.inputWithSuffix}>
      <Control className={styles.input} aria-invalid={Boolean(error)} {...props} />
      <span aria-hidden="true">{suffix}</span>
    </span> : <Control className={styles.input} aria-invalid={Boolean(error)} {...props} />}
    {error && <span className={styles.fieldError}>{error}</span>}
  </label>;
}

export function MenuDialog({ title, children, onClose, drawer = false }) {
  const ref = useRef(null);
  const { t } = useTranslation("menus");
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} aria-label={title} className={drawer ? styles.drawer : styles.dialog}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={styles.dialogContent}>
      <header className={styles.dialogHead}>
        <h2>{title}</h2><IconButton icon={X} label={t("close")} onClick={onClose} />
      </header>
      {children}
    </div>
  </dialog>;
}

export function SortableMenuItems({ items, onReorder, children, disabled = false, strategy = verticalListSortingStrategy, modifiers }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  return <DndContext sensors={sensors} modifiers={modifiers} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
    if (disabled || !over) return;
    const next = reorderById(items, active.id, over.id);
    if (next !== items) onReorder(next);
  }}>
    <SortableContext items={items.map((item) => item._id ?? item.id)} strategy={strategy}>{children}</SortableContext>
  </DndContext>;
}

export function SortableMenuRow({ id, label, className, disabled, children }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id, disabled });
  return <div ref={setNodeRef} className={className}
    style={{ transform: CSS.Translate.toString(transform), transition, position: "relative", zIndex: isDragging ? 1 : undefined }}>
    {children(<button ref={setActivatorNodeRef} type="button" className={styles.handle} disabled={disabled}
      {...attributes} {...listeners} aria-label={label} title={label}><GripVertical size={17} aria-hidden="true" /></button>)}
  </div>;
}

export function MoveButtons({ items, index, onMove, disabled = false }) {
  const { t } = useTranslation("menus");
  const id = (item) => item._id ?? item.id;
  return <>
    <IconButton icon={ChevronUp} label={t("up")} disabled={disabled || index === 0}
      onClick={() => onMove(reorderById(items, id(items[index]), id(items[index - 1])))} />
    <IconButton icon={ChevronDown} label={t("down")} disabled={disabled || index === items.length - 1}
      onClick={() => onMove(reorderById(items, id(items[index]), id(items[index + 1])))} />
  </>;
}

export function localMenuError(error, t) {
  const issue = menuRequestError(error);
  const key = {
    NETWORK: "networkError", REVISION_CONFLICT: "conflict",
    IDEMPOTENCY_CONFLICT: "idempotencyConflict", MENU_NOT_FOUND: "notFound", INVALID_MENU: "serverValidation",
  }[issue.code];
  return { ...issue, text: key ? t(key) : issue.message ?? t("requestError") };
}
