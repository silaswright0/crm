"use client";

import { useEffect } from "react";
import { clearIssuedMcpToken } from "@/lib/actions";

export function ForgetIssuedToken() {
  useEffect(() => {
    void clearIssuedMcpToken();
  }, []);
  return null;
}
