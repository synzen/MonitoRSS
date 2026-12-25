export async function getNetworkPolicy(serviceHost: string): Promise<{ enforced: boolean; cacheKey: string } | null> {
  try {
    const response = await fetch(`${serviceHost.replace(/\/$/, "")}/network-policy`, {
      headers: { "api-key": process.env.USER_FEEDS_FEED_REQUESTS_API_KEY || "" },
    });
    if (!response.ok) return null;
    const policy = (await response.json()) as { enforced?: unknown; cacheKey?: unknown };
    if (typeof policy.enforced !== "boolean" || typeof policy.cacheKey !== "string") return null;
    return { enforced: policy.enforced, cacheKey: policy.cacheKey };
  } catch {
    return null;
  }
}

export async function fetchExternalContent(
  url: string,
  serviceHost: string,
  legacyFetch: () => Promise<{ body: string | null; statusCode?: number }>,
): Promise<{ body: string | null; statusCode?: number }> {
  try {
    const base = serviceHost.replace(/\/$/, "");
    const headers = {
      "content-type": "application/json",
      "api-key": process.env.USER_FEEDS_FEED_REQUESTS_API_KEY || "",
    };
    const policy = await getNetworkPolicy(serviceHost);
    if (!policy) return { body: null };
    if (!policy.enforced) return await legacyFetch();
    const response = await fetch(`${base}/external-content`, {
      method: "POST",
      headers,
      body: JSON.stringify({ url }),
    });
    if (!response.ok) return { body: null };
    return (await response.json()) as { body: string | null; statusCode?: number };
  } catch {
    return { body: null };
  }
}
