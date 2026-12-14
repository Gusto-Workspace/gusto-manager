import { useState, useContext, useEffect, useRef } from "react";
import { useRouter } from "next/router";
import Image from "next/image";

// I18N
import { useTranslation } from "next-i18next";

// AXIOS
import axios from "axios";

// CONTEXT
import { GlobalContext } from "@/contexts/global.context";

// SVG
import {
  DragMultiSvg,
  DeleteSvg,
  EditSvg,
  NewsSvg,
  NoImageSvg,
  NoVisibleSvg,
} from "../../_shared/_svgs/_index";
import {
  CatalogActionButton,
  default as CatalogHeaderDashboardComponent,
} from "../_shared/catalog-header.dashboard.component";

import { createPortal } from "react-dom";
import { DndContext, DragOverlay, closestCenter } from "@dnd-kit/core";
import { restrictToWindowEdges } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

function SortableArticle({ item, className, children }) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } =
    useSortable({id:item._id});
  const handle = <DragMultiSvg width={18} height={18} />;
  return (
    <>
      <article ref={setNodeRef} className={"relative " + className}
        style={{transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0 : 1}}>
        <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners}
          aria-label={"Déplacer " + item.title} className="absolute left-2 top-2 p-3 touch-none cursor-grab active:cursor-grabbing">
          {handle}
        </button>
        {children}
      </article>
      {isDragging && createPortal(
        <DragOverlay modifiers={[restrictToWindowEdges]} dropAnimation={null}
          style={{ maxHeight: "100dvh", maxWidth: "100vw", pointerEvents: "none" }}>
          <article aria-hidden="true" inert="" className={"relative h-full overflow-hidden " + className}>
            <span className="absolute left-2 top-2 p-3">{handle}</span>
            {children}
          </article>
        </DragOverlay>,
        document.body,
      )}
    </>
  );
}

export default function ListNewsComponent(props) {
  const { t } = useTranslation("news");
  const router = useRouter();
  const { restaurantContext } = useContext(GlobalContext);
  const [order, setOrder] = useState(null);
  const saving = useRef(false);
  const queued = useRef(null);
  const [orderError, setOrderError] = useState("");
  const articles = new Map((props.news || []).map((item) => [item._id, item]));
  // Seul l'ordre est local. Les mises à jour de contenu restent visibles.
  const ids = order?.length === articles.size && order.every((id) => articles.has(id))
    ? order : [...articles.keys()];
  async function reorder({active, over}) {
    if (!over || active.id === over.id || !articles.has(active.id) || !articles.has(over.id)) return;
    const restaurantId = restaurantContext.restaurantData._id;
    queued.current = arrayMove(ids, ids.indexOf(active.id), ids.indexOf(over.id));
    setOrder(queued.current);
    setOrderError("");
    if (saving.current) return;
    saving.current = true;
    let confirmed = ids;
    try {
      while (queued.current) {
        const next = queued.current;
        queued.current = null;
        const { data } = await axios.put(
          `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/news/order`,
          { ids: next },
        );
        confirmed = data.news.map((item) => item._id);
        const savedIds = confirmed;
        restaurantContext.setRestaurantData((prev) => {
          if (prev?._id !== restaurantId) return prev;
          const current = new Map(prev.news.map((item) => [item._id, item]));
          if (current.size !== savedIds.length || savedIds.some((id) => !current.has(id))) return prev;
          return { ...prev, news: savedIds.map((id) => current.get(id)) };
        });
      }
      setOrder(confirmed);
    } catch {
      queued.current = null;
      setOrder(confirmed);
      setOrderError("Classement non enregistré. Le dernier ordre confirmé a été restauré.");
    } finally {
      saving.current = false;
    }
  }
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const next = Math.min(...(props.news || []).map((item) => Date.parse(item.scheduledAt)).filter((date) => date > now));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(2147483647, Math.max(0, next - Date.now())));
    return () => clearTimeout(timer);
  }, [now, props.news]);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [selectedNews, setSelectedNews] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    if (!isDeleteModalOpen) return;

    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
    };
  }, [isDeleteModalOpen]);

  const cardCls =
    "rounded-2xl border border-darkBlue/10 bg-white/50 px-4 py-3 tablet:px-5 tablet:py-4 shadow-[0_18px_45px_rgba(19,30,54,0.06)] hover:shadow-[0_22px_55px_rgba(19,30,54,0.10)] transition-shadow flex flex-col gap-3";
  const btnPrimary =
    "inline-flex min-w-[120px] items-center justify-center rounded-xl bg-blue text-white text-sm font-medium px-4 py-2.5 shadow-sm hover:bg-blue/90 transition disabled:opacity-60 disabled:cursor-not-allowed";
  const btnSecondary =
    "inline-flex min-w-[120px] items-center justify-center rounded-xl border border-red bg-red text-white text-sm font-medium px-4 py-2.5 shadow-sm hover:bg-red/90 transition disabled:opacity-60 disabled:cursor-not-allowed";
  const iconPill =
    "inline-flex items-center justify-center h-8 w-8 rounded-full border transition-colors";
  const actionLabelCls = "text-[11px] text-darkBlue/70";

  function handleAddClick() {
    router.push(`/dashboard/news/add`);
  }

  function handleEditClick(news) {
    router.push(`/dashboard/news/add?newsId=${news._id}`);
  }

  function handleDeleteClick(news) {
    setSelectedNews(news);
    setIsDeleteModalOpen(true);
  }

  function closeDeleteModal() {
    setSelectedNews(null);
    setIsDeleteModalOpen(false);
  }

  function handleDeleteConfirm() {
    if (!selectedNews) return;
    setIsDeleting(true);

    axios
      .delete(
        `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantContext?.restaurantData?._id}/news/${selectedNews._id}`,
      )
      .then((response) => {
        restaurantContext.setRestaurantData((prev) => ({
          ...prev,
          news: response.data.restaurant.news,
        }));
        closeDeleteModal();
      })
      .catch((error) => {
        console.error("Error deleting news:", error);
      })
      .finally(() => {
        setIsDeleting(false);
      });
  }

  function handleVisibilityToggle(data) {
    const updatedVisibility = data.visible === false || Date.parse(data.scheduledAt) > now;

    axios
      .put(
        `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantContext?.restaurantData?._id}/news/${data._id}`,
        { visible: updatedVisibility },
      )
      .then((response) => {
        restaurantContext.setRestaurantData((prev) => ({
          ...prev,
          news: response.data.restaurant.news,
        }));
      })
      .catch((error) => {
        console.error("Error updating category visibility:", error);
      });
  }

  const hasNews = Array.isArray(props?.news) && props.news.length > 0;
  const totalNews = props?.news?.length || 0;

  return (
    <section className="flex flex-col gap-6">
      <hr className="opacity-20" />

      <CatalogHeaderDashboardComponent
        icon={
          <NewsSvg
            width={30}
            height={30}
            className="min-h-[30px] min-w-[30px]"
            strokeColor="#131E3690"
          />
        }
        title={t("titles.main")}
        subtitle={`${totalNews} ${
          totalNews > 1 || totalNews === 0 ? "actualités" : "actualité"
        }`}
        actions={
          <CatalogActionButton
            label={t("buttons.add")}
            onClick={handleAddClick}
          />
        }
      />

      {/* Liste / Empty state */}
      {!hasNews ? (
        <div className={cardCls}>
          <div className="flex flex-col items-center gap-2 text-center text-darkBlue/70 py-4">
            <NewsSvg
              width={36}
              height={36}
              className="opacity-30 mb-1"
              strokeColor="#131E3690"
            />
            <p className="text-sm">{t("Aucun article pour le moment")}</p>
          </div>
        </div>
      ) : (
        <DndContext collisionDetection={closestCenter} onDragEnd={reorder}>
          {orderError && <p role="alert" className="text-red">{orderError}</p>}
          <SortableContext items={ids}>
        <div className="grid grid-cols-1 midTablet:grid-cols-2 desktop:grid-cols-3 gap-6">
          {ids.map((id) => {
            const data = articles.get(id);
            const scheduled = Date.parse(data.scheduledAt) > now;
            const isVisible = data.visible !== false && !scheduled;

            return (
              <SortableArticle key={data._id} item={data} className={cardCls}>
                {/* Header carte : titre + badge + séparateur */}
                <div className="flex flex-col items-center gap-2">
                  <h2 className="text-base tablet:text-lg font-semibold text-darkBlue text-center text-balance min-h-[40px] flex items-center justify-center px-9">
                    {data.title}
                  </h2>

                  <div className="inline-flex items-center gap-1 rounded-full border border-darkBlue/10 bg-white px-3 py-0.5 text-[11px]">
                    <span
                      className={`inline-block h-1.5 w-1.5 rounded-full ${
                        isVisible ? "bg-[#4ead7a]" : "bg-darkBlue/30"
                      }`}
                    />
                    <span className="text-darkBlue/70">
                      {scheduled
                        ? "Programmée le " + new Date(data.scheduledAt).toLocaleString("fr-FR", {
                            timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short",
                          }) + " (Paris)"
                        : isVisible ? "En ligne" : "Hors ligne"}
                    </span>
                  </div>

                  <hr className="border-0 h-px bg-darkBlue/10 w-full" />
                </div>

                {/* Contenu */}
                <div className="flex flex-col gap-3">
                  <div
                    dangerouslySetInnerHTML={{ __html: data.description }}
                    className="prose prose-sm max-w-none text-darkBlue/80 h-[210px] overflow-y-auto hide-scrollbar"
                  />

                  <div className="flex flex-col gap-2">
                    {data.image ? (
                      <div className="relative w-full h-[210px] rounded-xl overflow-hidden border border-darkBlue/10 bg-white">
                        <Image
                          src={data.image}
                          alt={data.title || "Image de l'actualité"}
                          draggable={false}
                          fill
                          sizes="(max-width: 768px) 100vw, 33vw"
                          className="object-cover object-center"
                          unoptimized
                        />
                      </div>
                    ) : (
                      <div className="h-[210px] flex items-center justify-center rounded-xl border border-dashed border-darkBlue/10 bg-white/80">
                        <NoImageSvg
                          width={64}
                          height={64}
                          className="opacity-20"
                        />
                      </div>
                    )}
                  </div>
                </div>

                <hr className="border-0 h-px bg-darkBlue/10 w-full" />

                {/* Actions */}
                <div className="flex w-full justify-between gap-1 pt-1">
                  {/* Visibilité */}
                  <button
                    type="button"
                    onClick={() => handleVisibilityToggle(data)}
                    className="flex flex-col items-center gap-1 flex-1 px-1 py-1"
                  >
                    <div
                      className={`${iconPill} ${
                        isVisible
                          ? "bg-[#4ead7a1a] border-[#4ead7a80]"
                          : "bg-darkBlue/5 border-darkBlue/15"
                      }`}
                    >
                      <NoVisibleSvg
                        width={15}
                        height={15}
                        strokeColor={isVisible ? "#167a47" : "#6b7280"}
                        fillColor={isVisible ? "#167a47" : "#6b7280"}
                      />
                    </div>
                    <span className={actionLabelCls}>
                      {isVisible ? "Mettre hors ligne" : "Publier maintenant"}
                    </span>
                  </button>

                  {/* Supprimer */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteClick(data);
                    }}
                    className="flex flex-col items-center gap-1 flex-1 px-1 py-1"
                  >
                    <div
                      className={`${iconPill} bg-[#ef44441a] border-[#ef444480] hover:bg-[#ef444433]`}
                    >
                      <DeleteSvg
                        width={15}
                        height={15}
                        strokeColor="#b91c1c"
                        fillColor="#b91c1c"
                      />
                    </div>
                    <span className={actionLabelCls}>Supprimer</span>
                  </button>

                  {/* Modifier */}
                  <button
                    type="button"
                    onClick={() => handleEditClick(data)}
                    className="flex flex-col items-center gap-1 flex-1 px-1 py-1"
                  >
                    <div
                      className={`${iconPill} bg-[#4f46e51a] border-[#4f46e580] hover:bg-[#4f46e533]`}
                    >
                      <EditSvg
                        width={15}
                        height={15}
                        strokeColor="#4f46e5"
                        fillColor="#4f46e5"
                      />
                    </div>
                    <span className={actionLabelCls}>{t("buttons.edit")}</span>
                  </button>
                </div>
              </SortableArticle>
            );
          })}
        </div>
          </SortableContext>
        </DndContext>
      )}

      {/* Modal suppression */}
      {isDeleteModalOpen && (
        <div className="fixed inset-0 z-[260] flex items-center justify-center">
          <div
            onClick={!isDeleting ? closeDeleteModal : undefined}
            className="fixed inset-0 bg-black/30"
          />
          <div className="relative z-10 w-[90%] max-w-[420px] rounded-2xl border border-darkBlue/10 bg-white px-5 py-5 shadow-[0_18px_45px_rgba(19,30,54,0.25)] flex flex-col gap-4">
            <h2 className="text-lg font-semibold text-darkBlue text-center">
              {t("buttons.deleteNews")}
            </h2>

            <p className="text-sm text-darkBlue/80 text-center">
              {t("buttons.confirmDelete", {
                newsTitle: selectedNews?.title,
              })}
            </p>

            <div className="flex gap-3 justify-center pt-1">
              <button
                className={btnPrimary}
                onClick={handleDeleteConfirm}
                disabled={isDeleting}
              >
                {isDeleting ? t("buttons.loading") : t("buttons.yes")}
              </button>

              <button
                className={btnSecondary}
                onClick={closeDeleteModal}
                disabled={isDeleting}
              >
                {t("buttons.no")}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
