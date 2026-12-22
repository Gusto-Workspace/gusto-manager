import { useEffect, useState } from "react";
import axios from "axios";
import { getAdminAuthConfig } from "../_shared/utils/admin-auth.utils";

// Keep only the last successful response per mounted view.
export function useSmsRead(path, params, enabled = true) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState({});
  const query = new URLSearchParams(params).toString();
  const key = path + "?" + query;
  const current = result.key === key && result.revision === revision;
  useEffect(() => {
    if (!enabled || current) return;
    const controller = new AbortController();
    const finish = (payload) => {
      if (!controller.signal.aborted) setResult({ key, revision, ...payload });
    };
    axios
      .get(
        process.env.NEXT_PUBLIC_API_URL + "/admin/sms/" + key,
        getAdminAuthConfig({ signal: controller.signal }),
      )
      .then(({ data }) => finish({ data }))
      .catch((error) =>
        finish({
          error: error.response?.data?.message || "Chargement impossible.",
        }),
      );
    return () => controller.abort();
  }, [enabled, current, key, revision]);
  return {
    update: (fn) => setResult((prev) => ({ ...prev, data: fn(prev.data) })),
    data: current ? result.data : null,
    error: current ? result.error : null,
    loading: enabled && !current,
    reload: () => setRevision((v) => v + 1),
  };
}
