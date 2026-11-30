const stripe = require("stripe")(process.env.STRIPE_API_SECRET_KEY);

async function listAllStripeSubscriptions(options = {}) {
  const subscriptions = [];
  let startingAfter = null;
  let hasMore = true;

  while (hasMore) {
    const response = await stripe.subscriptions.list({
      limit: 100,
      ...options,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });

    subscriptions.push(...(response?.data || []));
    hasMore = Boolean(response?.has_more && response?.data?.length);
    startingAfter = hasMore
      ? response.data[response.data.length - 1].id
      : null;
  }

  return subscriptions;
}

async function listAllStripeInvoices(options = {}) {
  const invoices = [];
  let startingAfter = null;
  let hasMore = true;

  while (hasMore) {
    const response = await stripe.invoices.list({
      limit: 100,
      ...options,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });

    invoices.push(...(response?.data || []));
    hasMore = Boolean(response?.has_more && response?.data?.length);
    startingAfter = hasMore
      ? response.data[response.data.length - 1].id
      : null;
  }

  return invoices;
}

function cachedStripeRead(read, ttl = 15000) {
  let entry;
  return {
    get() {
      if (entry && Date.now() < entry.expiresAt) return entry.result;
      const current = { expiresAt: Infinity };
      entry = current;
      current.result = Promise.resolve().then(read).then((result) => {
        current.expiresAt = Date.now() + ttl;
        return result;
      }, (error) => {
        if (entry === current) entry = undefined;
        throw error;
      });
      return current.result;
    },
    invalidate() { entry = undefined; },
  };
}

module.exports = {
  listAllStripeSubscriptions,
  listAllStripeInvoices,
  cachedStripeRead,
};
