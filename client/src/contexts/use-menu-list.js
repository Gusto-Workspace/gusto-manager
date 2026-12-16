import { useCallback, useEffect, useMemo, useState } from "react";
import { menusApi } from "@/_assets/utils/menus-api";

function canReadMenus(restaurant, user) {
  if (!restaurant?._id || restaurant.options?.menus !== true || !user?.id) return false;
  if (user.role === "owner") return true;
  if (user.role !== "employee") return false;

  const employee = restaurant.employees?.find((employee) => String(employee?._id) === String(user.id));
  const profile = employee?.restaurantProfiles?.find(({ restaurant: profileRestaurant }) =>
    String(profileRestaurant?._id || profileRestaurant) === String(restaurant._id),
  );
  return profile?.options?.menus === true;
}

export default function useMenuList(restaurant, user, loadMenus) {
  const restaurantId = canReadMenus(restaurant, user) ? String(restaurant._id) : null;
  const userKey = user?.id && `${user.role}:${user.id}`;
  const scope = useMemo(() => restaurantId && userKey
    ? { api: menusApi(restaurantId), active: false, request: null }
    : null, [restaurantId, userKey]);
  const [result, setResult] = useState(null);

  const refresh = useCallback((afterWrite = false) => {
    if (!scope?.active) return Promise.resolve();
    if (scope.request && !afterWrite) return scope.request.promise;

    scope.request?.controller.abort();
    const request = { controller: new AbortController() };
    scope.request = request;
    setResult((previous) => ({ scope, list: previous?.scope === scope ? previous.list : null, error: null }));

    request.promise = scope.api.list(request.controller.signal).then((list) => {
      if (!request.controller.signal.aborted) {
        setResult((previous) => previous?.scope === scope ? { scope, list, error: null } : previous);
      }
    }).catch((error) => {
      if (!request.controller.signal.aborted) {
        setResult((previous) => previous?.scope === scope
          ? { ...previous, list: error.response?.status === 403 ? null : previous.list, error }
          : previous);
      }
    }).finally(() => {
      if (scope.request === request) scope.request = null;
    });

    return request.promise;
  }, [scope]);

  useEffect(() => {
    if (!scope) {
      setResult(null);
      return;
    }

    scope.active = true;
    return () => {
      scope.active = false;
      scope.request?.controller.abort();
      scope.request = null;
    };
  }, [scope]);

  useEffect(() => {
    if (!scope || !loadMenus) return;
    void refresh();
    function reloadWhenVisible() {
      if (document.visibilityState === "visible") void refresh();
    }
    document.addEventListener("visibilitychange", reloadWhenVisible);
    return () => document.removeEventListener("visibilitychange", reloadWhenVisible);
  }, [scope, loadMenus, refresh]);

  const current = result?.scope === scope ? result : null;
  const loading = !!scope && !current?.list && !current?.error;
  return { enabled: !!scope, loading, list: current?.list, error: current?.error, refresh };
}
