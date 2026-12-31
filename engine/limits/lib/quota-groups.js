export const QUOTA_GROUP = {
  API_PLAN: "api-plan",
  API_MODEL: "api-model",
};

/** An account read with an API key, not through an agent's own sign-in. */
export const isApiQuota = (provider) => Object.values(QUOTA_GROUP).includes(provider?.quotaGroup);
