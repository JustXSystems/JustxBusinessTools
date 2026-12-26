"use client";

import { useCallback, useState } from "react";
import { api } from "@/lib/api";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { CollapsibleSection } from "@/components/common/CollapsibleSection";

type PendingMember = {
  id: number;
  email: string;
  employeeId?: string | null;
  name: string | null;
  phone: string | null;
  role: string;
  status: string;
  createdAt: string;
};

export function TeamRequestsPanel() {
  const [members, setMembers] = useState<PendingMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [roles, setRoles] = useState<Record<number, "staff" | "viewer">>({});
  const [rejectNotes, setRejectNotes] = useState<Record<number, string>>({});

  const reload = useCallback(async () => {
    try {
      const data = await api<{ members: PendingMember[] }>("/profile/team/pending");
      setMembers(data.members);
      setRoles((prev) => {
        const next = { ...prev };
        for (const m of data.members) {
          if (!next[m.id]) next[m.id] = "staff";
        }
        return next;
      });
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load join requests");
    } finally {
      setLoading(false);
    }
  }, []);

  useLiveRefresh(reload, { intervalMs: 45_000 });

  async function approve(id: number) {
    const role = roles[id] ?? "staff";
    setBusyId(id);
    setMessage("");
    setError("");
    try {
      await api(`/profile/team/${id}/approve`, {
        method: "POST",
        body: JSON.stringify({ role }),
      });
      setMessage(`Approved as ${role}. They can sign in now.`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approve failed");
    } finally {
      setBusyId(null);
    }
  }

  async function reject(id: number) {
    setBusyId(id);
    setMessage("");
    setError("");
    try {
      const note = (rejectNotes[id] ?? "").trim();
      await api(`/profile/team/${id}/reject`, {
        method: "POST",
        body: JSON.stringify({ note: note || undefined }),
      });
      setMessage("Join request declined.");
      setRejectNotes((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reject failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <CollapsibleSection
      className="profile-page-section"
      title="Team requests"
      hint="Approve people who registered against your GSTIN"
      badge={loading ? undefined : members.length ? `${members.length} pending` : "None pending"}
      badgeTone={members.length ? "warn" : "default"}
      defaultOpen
    >
      <p className="section-note">
        People who registered against your GSTIN (or were invited as Staff/Viewer) wait here until you
        approve them. Justxsystems admins can also approve these from Access Fabric / Users.
      </p>
      {loading ? <p className="muted">Loading…</p> : null}
      {error ? <div className="error-banner">{error}</div> : null}
      {message ? <p className="muted">{message}</p> : null}
      {!loading && members.length === 0 ? (
        <p className="muted">No pending join requests.</p>
      ) : null}
      <div className="admin-stack" style={{ gap: 12 }}>
        {members.map((m) => (
          <div key={m.id} className="admin-stack" style={{ gap: 8 }}>
            <div className="flex-row-wrap" style={{ alignItems: "flex-end", gap: 10 }}>
              <div className="min-w-240" style={{ flex: 1 }}>
                <strong>{m.name || m.email}</strong>
                <p className="muted" style={{ margin: "4px 0 0" }}>
                  {m.employeeId ? `${m.employeeId} · ` : ""}
                  {m.email}
                  {m.phone ? ` · ${m.phone}` : ""}
                </p>
              </div>
              <label className="field" style={{ minWidth: 140, margin: 0 }}>
                <span>Role</span>
                <select
                  value={roles[m.id] ?? "staff"}
                  onChange={(e) =>
                    setRoles((prev) => ({ ...prev, [m.id]: e.target.value as "staff" | "viewer" }))
                  }
                  disabled={busyId === m.id}
                >
                  <option value="staff">Staff</option>
                  <option value="viewer">Viewer</option>
                </select>
              </label>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busyId === m.id}
                onClick={() => void approve(m.id)}
              >
                Approve
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busyId === m.id}
                onClick={() => void reject(m.id)}
              >
                Reject
              </button>
            </div>
            <label className="field" style={{ margin: 0 }}>
              <span>Reject note (optional)</span>
              <input
                value={rejectNotes[m.id] ?? ""}
                onChange={(e) =>
                  setRejectNotes((prev) => ({ ...prev, [m.id]: e.target.value }))
                }
                placeholder="Shared with the requester if you reject"
                disabled={busyId === m.id}
              />
            </label>
          </div>
        ))}
      </div>
    </CollapsibleSection>
  );
}
