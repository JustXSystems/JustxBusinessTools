"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth/AuthProvider";
import { ErpInstallKitCard } from "@/components/subscription/ErpInstallKitCard";
import { api } from "@/lib/api";
import {
  INSTALLER_KIT_API,
  formatProductLabel,
  formatStageLabel,
  type InstallerSession,
} from "@/lib/installer-kit-helpers";

const STEPS = [
  {
    num: "01",
    title: "Ultra-Slim Download (~12 KB)",
    desc: "Downloads a tiny OS-native launcher bound to your active IMS, BOS, or Suite subscription via a 24-hour SHA-256 bootstrap token.",
  },
  {
    num: "02",
    title: "Auto-Start Interactive Wizard",
    desc: "Opening the kit bootstraps Node automatically (no manual prerequisites), verifies Ed25519 signatures, and opens a live browser wizard.",
  },
  {
    num: "03",
    title: "Streaming Pull & Docker Bringup",
    desc: "Pulls verified ERP & MySQL 8.4 containers, generates cryptographic secrets & .env, and brings up the full server stack automatically.",
  },
  {
    num: "04",
    title: "Zero-Touch Activation & Launch",
    desc: "Auto-activates your On-Premise license, creates Break-Glass Admin & desktop shortcuts, and opens your live ERP immediately.",
  },
];

export default function InstallKitPortalPage() {
  const { user, loading } = useAuth();
  const [sessions, setSessions] = useState<InstallerSession[]>([]);

  useEffect(() => {
    if (!user) return;
    api<{ sessions: InstallerSession[] }>(INSTALLER_KIT_API.sessions)
      .then((d) => setSessions(d.sessions ?? []))
      .catch(() => setSessions([]));
  }, [user]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-500">
            Justxsystems Deployment Control Plane
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            ERP Slim Online Installation Kit
          </h1>
        </div>
        <Link
          href="/subscription"
          className="rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          &larr; Back to Subscription
        </Link>
      </div>

      {!loading && !user ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Sign in with your organization Owner or Admin account to download your personalized ERP Installation Kit.
          </p>
          <Link
            href="/login"
            className="inline-flex rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500"
          >
            Sign In to JBT
          </Link>
        </div>
      ) : (
        <>
          <ErpInstallKitCard fullPage />

          {/* 4-Step Architecture Cards */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((st) => (
              <div
                key={st.num}
                className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-2 shadow-sm"
              >
                <span className="inline-flex rounded-lg bg-indigo-500/10 px-2.5 py-1 font-mono text-xs font-bold text-indigo-600 dark:text-indigo-300">
                  STEP {st.num}
                </span>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">{st.title}</h3>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">{st.desc}</p>
              </div>
            ))}
          </div>

          {/* Recent Installation Runs History */}
          {sessions.length > 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
              <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-3.5 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Recent Organization Installations
                </h2>
                <span className="text-xs text-slate-500">{sessions.length} run(s)</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 uppercase text-[10px]">
                    <tr>
                      <th className="px-4 py-2.5">Edition</th>
                      <th className="px-4 py-2.5">Target Host / OS</th>
                      <th className="px-4 py-2.5">Stage</th>
                      <th className="px-4 py-2.5">Progress</th>
                      <th className="px-4 py-2.5">Created</th>
                      <th className="px-4 py-2.5 text-right">ERP URL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {sessions.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                          {formatProductLabel(s.product)}
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                          {s.targetHostname || "Pending launch"}
                          {s.targetOs ? ` · ${s.targetOs}/${s.targetArch ?? ""}` : ""}
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                          {formatStageLabel(s.currentStage)}
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-slate-700 dark:text-slate-200">
                          {s.progressPct}% ({s.status})
                        </td>
                        <td className="px-4 py-3 text-slate-500">
                          {new Date(s.createdAt).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {s.installedUrl ? (
                            <a
                              href={s.installedUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
                            >
                              Open ERP &rarr;
                            </a>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
