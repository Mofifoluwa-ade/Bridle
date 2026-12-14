"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useRail } from "@/components/app/ChainRail";

/** Opens the docs on the page for the chain the app is on. */
export default function AppDocsRedirect() {
  const { rail, ready } = useRail();
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    router.replace(rail === "stellar" ? "/docs#stellar" : "/docs");
  }, [ready, rail, router]);
  return null;
}
