"use client";

import type { ComponentProps } from "react";
import { LinkBtn } from "@/components/app/ui";
import { useMainSiteHref } from "@/hooks/useMainSiteHref";

/** A LinkBtn to a page of the main site that still works from the claim. subdomain. */
export function MainSiteLinkBtn({ href, ...rest }: ComponentProps<typeof LinkBtn>) {
  return <LinkBtn href={useMainSiteHref(href)} {...rest} />;
}
