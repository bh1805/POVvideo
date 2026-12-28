"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { LogOut } from "lucide-react";
import { ROLE_BADGE_CLASS, ROLE_NAV_LINKS } from "@/lib/constants";
import { createClient } from "@/lib/supabase/client";
import type { UserRole } from "@/lib/types";

interface TopNavProps {
  email: string;
  role: UserRole;
}

export function TopNav({ email, role }: TopNavProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const links = ROLE_NAV_LINKS[role];

  async function handleSignOut() {
    setSigningOut(true);
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
      router.replace("/login");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <header className="sticky top-0 z-30 border-b border-zinc-800/90 bg-zinc-950/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href={links[0]?.href ?? "/"}
            className="flex items-center gap-2.5 text-zinc-100 transition-opacity hover:opacity-90"
          >
            <div className="flex h-7 w-7 items-center justify-center rounded border border-zinc-700 bg-zinc-900">
              <div className="h-2.5 w-2.5 rounded-[2px] border-2 border-zinc-200" />
            </div>
            <span className="font-mono text-xs font-semibold uppercase tracking-[0.16em]">
              POV Ops
            </span>
          </Link>

          <nav aria-label="Primary" className="flex items-center gap-1">
            {links.map((item) => {
              const active =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? "bg-zinc-800 text-zinc-100"
                      : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden items-center gap-2.5 sm:flex">
            <span className="font-mono text-xs text-zinc-400">{email}</span>
            <span
              className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider ${ROLE_BADGE_CLASS[role]}`}
            >
              {role}
            </span>
          </div>

          <button
            id="sign-out-btn"
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>{signingOut ? "Exiting..." : "Sign Out"}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
