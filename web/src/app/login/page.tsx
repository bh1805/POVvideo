import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ROLE_HOME, isUserRole } from "@/lib/constants";
import { createClient } from "@/lib/supabase/server";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("role, active")
      .eq("id", user.id)
      .maybeSingle();

    if (profile && profile.active && isUserRole(profile.role)) {
      redirect(ROLE_HOME[profile.role]);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-zinc-950 px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-md border border-zinc-800 bg-zinc-900">
            <div className="h-3.5 w-3.5 rounded-sm border-2 border-zinc-200" />
          </div>
          <div>
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-zinc-100">
              POV Data Ops
            </p>
            <p className="text-xs text-zinc-500">
              Egocentric Robotics Video Pipeline
            </p>
          </div>
        </div>

        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-6">
          <h1 className="text-lg font-semibold tracking-tight text-zinc-100">
            Sign in
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Use your operator account to access your assigned workspace.
          </p>

          <Suspense
            fallback={
              <div className="mt-6 h-40 animate-pulse rounded-md bg-zinc-800/50" />
            }
          >
            <LoginForm />
          </Suspense>
        </div>

        <div className="mt-6 flex flex-col items-center gap-2 text-center font-mono text-[11px] text-zinc-600">
          <p>Phase 2 Internal Ops Console</p>
          <Link
            href="/showcase"
            className="text-zinc-400 transition-colors hover:text-zinc-200"
          >
            Robotics lab? View public dataset showcase →
          </Link>
        </div>
      </div>
    </main>
  );
}
