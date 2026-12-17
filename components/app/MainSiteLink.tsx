"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { useMainSiteHref } from "@/hooks/useMainSiteHref";

/** A plain link to a page of the main site that still works from the claim. subdomain. */
export function MainSiteLink({ href, ...rest }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  return <Link href={useMainSiteHref(href)} {...rest} />;
}
