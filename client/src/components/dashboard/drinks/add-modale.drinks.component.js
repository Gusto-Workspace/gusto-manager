// I18N
import { useTranslation } from "next-i18next";
import CatalogDeleteDialog from "../_shared/catalog-delete-dialog.dashboard.component";

export default function AddModaleDrinksComponent(props) {
  const { t } = useTranslation(["drinks", "common"]);

  function close() {
    props.setIsModalOpen(false);
    props.setEditingCategory(null);
    props.setIsDeleting(false);
    props.reset();
  }

  if (props.isDeleting) {
    return <CatalogDeleteDialog
      title={props.isSubCategory ? t("common:deleteConfirmation.subcategoryTitle") : t("buttons.deleteCategory")}
      name={props.editingCategory?.name}
      pending={props.isSubmitting}
      onCancel={close}
      onConfirm={() => props.onSubmit({})}
    />;
  }

  return (
    <div className="fixed inset-0 flex items-center justify-center z-[100]">
      <div
        onClick={() => {
          if (!props.isSubmitting) {
            props.setIsModalOpen(false);
            props.setEditingCategory(null);
            props.setIsDeleting(false);
            props.reset();
          }
        }}
        className="fixed inset-0 bg-black bg-opacity-20"
      />

      <div className="bg-white p-6 rounded-lg shadow-lg mx-6 w-[400px] z-10">
        <h2 className="text-xl font-semibold mb-6 text-center">
          {t(props.editingCategory ? "buttons.editCategory" : "buttons.addCategory")}
        </h2>

        <form
          onSubmit={props.handleSubmit(props.onSubmit)}
          className="flex flex-col gap-6"
        >
          <div className="flex flex-col gap-2">
            <label className="block font-semibold">
              {t("form.labels.categoryName")}
            </label>

            <input
              type="text"
              placeholder="-"
              defaultValue={props.editingCategory?.name || ""}
              disabled={props.isSubmitting}
              {...props.register("name", { required: true })}
              className={`w-full rounded-lg border p-2 text-base ${
                props.errors.name ? "border-red" : ""
              } ${props.isSubmitting ? "opacity-50 cursor-not-allowed" : ""}`}
            />

            <label className="block font-semibold">
              <span>{t("form.labels.description")}</span>
              <span className="text-xs opacity-50 ml-2 italic">
                {t("form.labels.optional")}
              </span>
            </label>

            <textarea
              placeholder="-"
              className={`h-[150px] w-full rounded-lg border p-2 text-base resize-none ${props.isSubmitting ? "opacity-50 cursor-not-allowed" : ""}`}
              {...props.register("description", { required: false })}
              disabled={props.isSubmitting}
            />
          </div>

          <div className="flex gap-4">
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-blue text-white flex items-center gap-2"
              disabled={props.isSubmitting}
            >
              {t(props.isSubmitting ? "buttons.loading" : "buttons.save")}
            </button>

            <button
              type="button"
              onClick={() => {
                if (!props.isSubmitting) {
                  props.setIsModalOpen(false);
                  props.setEditingCategory(null);
                  props.setIsDeleting(false);
                  props.reset();
                }
              }}
              className="px-4 py-2 rounded-lg text-white bg-red"
              disabled={props.isSubmitting}
            >
              {t("buttons.cancel")}
            </button>
          </div>
        </form>
      </div>

      {props.catAlreadyExist && (
        <div className="fixed inset-0 flex items-center bg-black bg-opacity-20 justify-center z-[101]">
          <div className="absolute bg-white h-[150px] w-[250px] z-[102] flex flex-col gap-4 items-center justify-center p-6 text-center rounded-xl">
            <p>{t("labels.catAlreadyExist")}</p>

            <button
              type="button"
              onClick={() => props.setCatAlreadyExist(false)}
              className="bg-blue px-4 py-1 text-white rounded"
            >
              OK
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
