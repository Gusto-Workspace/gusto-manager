import { useEffect, useState } from "react";
import axios from "axios";
import { getAuthConfig } from "../time-clock/time-clock.utils";

export default function useAbsenceOptions(restaurantId, personal = false) {
  const endpoint = restaurantId && `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/employees/absence-options`;
  const key = endpoint && `${endpoint}:${personal}`;
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!endpoint) return;
    const controller = new AbortController();
    axios.get(endpoint, getAuthConfig({ signal: controller.signal, params: personal ? { scope: "personal" } : {} }))
      .then(({ data }) => { if (!controller.signal.aborted) setResult({ key, types: data.types }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ key, error: true }); });
    return () => controller.abort();
  }, [attempt, endpoint, key, personal]);
  function retry() {
    setResult(null);
    setAttempt((previous) => previous + 1);
  }
  return { ...(result?.key === key && result), retry };
}
