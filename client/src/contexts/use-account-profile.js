import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import axios from "axios";
import { accountProfileKey, accountProfileReducer, profileFromToken, selectAccountProfile } from "./account-profile-cache.mjs";

export default function useAccountProfile(user) {
  const [state, dispatch] = useReducer(accountProfileReducer, null);
  const [attempt, setAttempt] = useState(0);
  const requestId = useRef(0);
  const key = accountProfileKey(user);
  const role = user?.role;

  useEffect(() => {
    if (!key) { dispatch({ type: "clear" }); return; }
    const token = localStorage.getItem("token");
    if (!token) return;
    const controller = new AbortController();
    const request = ++requestId.current;
    dispatch({ type: "loading", key, request });
    const path = role === "owner" ? "/owner/get-data" : "/employees/me";
    axios.get(`${process.env.NEXT_PUBLIC_API_URL}${path}`, { signal: controller.signal, headers: { Authorization: `Bearer ${token}` } })
      .then(({ data }) => {
        if (!controller.signal.aborted) {
          const profile = selectAccountProfile(role === "owner" ? data.owner : data.employee, role);
          dispatch(profile ? { type: "loaded", key, request, data: profile } : { type: "error", key, request, error: true });
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) dispatch({ type: "error", key, request, error: error.response?.status || true });
      });
    return () => controller.abort();
  }, [key, role, attempt]);

  const updateAccountProfile = useCallback((claims) => {
    const savedKey = accountProfileKey(claims);
    if (!savedKey || savedKey !== key || state?.key !== savedKey || !state.data) return;
    dispatch({ type: "saved", key: savedKey, data: profileFromToken(state.data, claims) });
  }, [key, state]);
  const retryAccountProfile = useCallback(() => setAttempt((value) => value + 1), []);
  return { accountProfile: state?.key === key ? state.data : null,
    accountProfileError: state?.key === key ? state.error : false, retryAccountProfile, updateAccountProfile };
}
