"use client";

import { useEffect, useState } from "react";
import { mainSiteHref } from "@/lib/claimUrl";

/** `path` on the main site, leaving the claim. subdomain. Starts as `path` so server and first render agree. */
export function useMainSiteHref(path: string): string {
  const [href, setHref] = useState(path);
  useEffect(() => setHref(mainSiteHref(path)), [path]);
  return href;
}
