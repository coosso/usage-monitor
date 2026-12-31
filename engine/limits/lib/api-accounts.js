import { isApiQuota } from "./quota-groups.js";

export const apiVendorOf = (p) => p.apiVendorId ?? p.id;

export function validCredentialId(vendor, id) {
  const prefix = `api-${vendor}-`;
  return id === vendor || (typeof id === "string" && id.startsWith(prefix) && /^[a-z0-9]{1,24}$/.test(id.slice(prefix.length)));
}

export function withApiAccounts(providers, config) {
  if (!config) return providers;
  const configured = Object.entries(config.entries ?? {});
  return providers.flatMap((provider) => {
    if (!isApiQuota(provider)) return [provider];
    const vendor = provider.id;
    const entries = configured.filter(([id, meta]) => meta?.vendor === vendor && validCredentialId(vendor, id));
    const asAccount = (id, meta) => {
      const accountName = typeof meta?.name === "string" ? meta.name : "";
      return {
        ...provider, id, apiVendorId: vendor, vendorName: provider.name, accountName,
        name: accountName ? `${provider.name} · ${accountName}` : provider.name,
      };
    };
    return [asAccount(vendor, entries.find(([id]) => id === vendor)?.[1]),
      ...entries.filter(([id]) => id !== vendor).map(([id, meta]) => asAccount(id, meta))];
  });
}

export const saveApiAccount = (config, id, vendor, name) => ({ entries: { ...config?.entries, [id]: { vendor, name } } });

export function removeApiAccount(config, id) {
  const entries = { ...config?.entries };
  delete entries[id];
  return { entries };
}
