export function getAdminToken() {
  if (typeof window === "undefined") return "";
  return localStorage.getItem("admin-token") || "";
}

export function getAdminAuthConfig(config = {}) {
  const token = getAdminToken();

  if (!token) {
    return { ...config };
  }

  return {
    ...config,
    headers: {
      ...(config.headers || {}),
      Authorization: `Bearer ${token}`,
    },
  };
}

export function subscriptionLinkQuery({ subscription, invoice } = {}) {
  if (typeof subscription !== "string" || !/^sub_[a-zA-Z0-9_]+$/.test(subscription)) return {};
  return {
    subscription,
    ...(typeof invoice === "string" && /^in_[a-zA-Z0-9_]+$/.test(invoice) && { invoice }),
  };
}

export function adminLoginDestination(query) {
  const target = subscriptionLinkQuery(query);
  return target.subscription ? { pathname: "/dashboard/admin/subscriptions", query: target } : "/dashboard/admin";
}
