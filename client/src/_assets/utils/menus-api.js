import axios from "axios";

export function menusApi(restaurantId) {
  const base = `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${encodeURIComponent(restaurantId)}/menus`;
  const path = (id) => `${base}/${encodeURIComponent(id)}`;
  const result = (request) => request.then(({ data }) => data);
  const keyed = (key) => ({ headers: { "Idempotency-Key": key } });
  return {
    list: (signal) => result(axios.get(base, { signal })),
    get: (id) => result(axios.get(path(id))),
    create: (menu, key) => result(axios.post(base, menu, keyed(key))),
    update: (id, menu, baseRevision) => result(axios.put(path(id), { menu, baseRevision })),
    duplicate: (id, sourceRevision, key, language) => result(axios.post(`${path(id)}/duplicate`, { sourceRevision }, {
      headers: { "Idempotency-Key": key, "Accept-Language": language },
    })),
    visibility: (id, visible, baseRevision) => result(axios.patch(`${path(id)}/visibility`, { visible, baseRevision })),
    remove: (id, baseRevision) => result(axios.delete(path(id), { data: { baseRevision } })),
    reorder: (orderedMenuIds, baseOrderRevision) => result(axios.put(`${base}/order`, { orderedMenuIds, baseOrderRevision })),
  };
}
