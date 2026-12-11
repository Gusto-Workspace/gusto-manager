export function accountProfileKey(user) {
  return user?.id && ["owner", "employee"].includes(user.role) ? `${user.role}:${user.id}` : null;
}

export function selectAccountProfile(data, role) {
  if (!data) return null;
  const result = {};
  for (const field of ["firstname", "lastname", "email", role === "owner" ? "phoneNumber" : "phone"]) {
    if (data[field] !== undefined) result[field] = data[field];
  }
  if (data.profilePicture !== undefined) result.profilePicture = data.profilePicture?.url ? { url: data.profilePicture.url } : null;
  return result;
}

export function accountProfileReducer(state, action) {
  if (action.type === "clear") return null;
  if (action.type === "loading") return { key: action.key, request: action.request, data: null, error: false };
  if (state?.key !== action.key) return state;
  if (action.type === "saved") return { ...state, request: null, data: action.data, error: false };
  if (state.request !== action.request) return state;
  if (action.type === "loaded") return { ...state, data: action.data, error: false };
  if (action.type === "error") return { ...state, error: action.error };
  return state;
}

export function profileFromToken(current, claims) {
  const profile = { ...current };
  for (const field of ["firstname", "lastname", "email", claims.role === "owner" ? "phoneNumber" : "phone"]) {
    if (claims[field] !== undefined) profile[field] = claims[field];
  }
  if (claims.profilePictureUrl !== undefined) {
    profile.profilePicture = claims.profilePictureUrl ? { url: claims.profilePictureUrl } : null;
  }
  return profile;
}
