import axios from "axios";

export const removalWarning =
  "Les capacités maximales des créneaux situés en dehors des nouveaux horaires de réservation seront supprimées.";

export async function previewHours(url, body, signal) {
  const { data } = await axios.post(url + "/preview", body, {
    signal,
    headers: { Authorization: "Bearer " + localStorage.getItem("token") },
  });
  return data;
}

export function hoursError(error) {
  return error.response?.data?.code === "RESERVATION_HOURS_CONFLICT"
    ? error.response.data.message
    : "Impossible de vérifier ou d’enregistrer les horaires. Réessaie.";
}
