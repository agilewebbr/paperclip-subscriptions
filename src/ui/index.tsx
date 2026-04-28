import { useState, useEffect } from "react";
import { usePluginData, usePluginAction } from "@paperclipai/plugin-sdk/ui";
import type { PluginPageProps, PluginWidgetProps, PluginSidebarProps } from "@paperclipai/plugin-sdk/ui";

interface Subscription {
  id: string;
  name: string;
  biller: string;
  amountCents: number;
  currency: string;
  startDate?: string;
  notes?: string;
  createdAt: string;
}

interface DetectedProvider {
  provider: string;
  amountUsd: string;
}

const BILLERS: Record<string, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  openrouter: "OpenRouter",
  other: "Other",
};

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

function nextBillingDateObj(startDate: string | undefined): Date {
  if (!startDate) return new Date(9999, 0, 1);
  const day = new Date(startDate + "T12:00:00Z").getUTCDate();
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  let next = new Date(year, month, day);
  if (next <= now) next = new Date(year, month + 1, day);
  return next;
}

function nextBillingDate(startDate: string | undefined): string {
  if (!startDate) return "—";
  return nextBillingDateObj(startDate).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function billingDayLabel(startDate: string | undefined): string {
  if (!startDate) return "";
  const day = new Date(startDate + "T12:00:00Z").getUTCDate();
  return `day ${day}`;
}

function daysUntil(startDate: string | undefined): number {
  if (!startDate) return 999;
  const next = nextBillingDateObj(startDate);
  const now = new Date();
  return Math.ceil((next.getTime() - now.getTime()) / 86400000);
}

const inputStyle: React.CSSProperties = {
  padding: "6px 10px",
  border: "1px solid var(--border)",
  borderRadius: 4,
  fontSize: 13,
  background: "var(--background)",
  color: "var(--foreground)",
};

const btnPrimary: React.CSSProperties = {
  padding: "6px 12px",
  background: "var(--foreground)",
  color: "var(--background)",
  border: "none",
  borderRadius: 6,
  cursor: "pointer",
  fontSize: 13,
};

const btnSecondary: React.CSSProperties = {
  padding: "6px 12px",
  background: "var(--background)",
  color: "var(--foreground)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  cursor: "pointer",
  fontSize: 13,
};

const panelStyle: React.CSSProperties = {
  background: "var(--muted)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  padding: 16,
};

function TrashIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  );
}

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div style={{ ...panelStyle, flex: 1 }}>
      <p style={{ margin: "0 0 4px", fontSize: 11, color: "var(--muted-foreground)", textTransform: "uppercase", letterSpacing: "0.06em" }}>{label}</p>
      <p style={{ margin: 0, fontSize: 22, fontWeight: 700, color: "var(--foreground)" }}>{value}</p>
      {sub && <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--muted-foreground)" }}>{sub}</p>}
    </div>
  );
}

export function SubscriptionsPage({ context }: PluginPageProps) {
  const companyId = context.companyId!;
  const { data, loading, refresh } = usePluginData<{ subscriptions: Subscription[]; totalCents: number }>(
    "list",
    { companyId },
  );
  const addAction = usePluginAction("add");
  const removeAction = usePluginAction("remove");
  const updateAction = usePluginAction("update");
  const recordMonthAction = usePluginAction("recordMonth");

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: "", biller: "anthropic", amountUsd: "", startDate: todayISO(), notes: "" });
  const [detected, setDetected] = useState<DetectedProvider[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: "", biller: "anthropic", amountUsd: "", startDate: todayISO(), notes: "" });
  const [apiSpendCents, setApiSpendCents] = useState<number | null>(null);

  const subs = data?.subscriptions ?? [];
  const totalCents = data?.totalCents ?? 0;
  const activeSubs = subs.filter((s) => s.amountCents > 0);

  useEffect(() => {
    if (loading) return;

    const yearMonth = new Date().toISOString().slice(0, 7);
    recordMonthAction({ companyId, yearMonth }).catch(() => {});

    fetch(`/api/companies/${companyId}/costs/by-provider`)
      .then((res) => res.json())
      .then((rows: Array<{ provider: string }>) => {
        const existingBillers = new Set(subs.map((s) => s.biller));
        const newProviders = [...new Set(rows.map((r) => r.provider))]
          .filter((p) => p in BILLERS && !existingBillers.has(p))
          .map((p) => ({ provider: p, amountUsd: "" }));
        setDetected(newProviders);
      })
      .catch(() => {});

    fetch(`/api/companies/${companyId}/costs/summary`)
      .then((res) => res.json())
      .then((summary: { spendCents: number }) => setApiSpendCents(summary.spendCents ?? 0))
      .catch(() => {});
  }, [loading]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleAdd = async () => {
    await addAction({
      companyId,
      name: form.name,
      biller: form.biller,
      amountCents: Math.round(parseFloat(form.amountUsd) * 100),
      currency: "USD",
      startDate: form.startDate || todayISO(),
      notes: form.notes || undefined,
    });
    setShowForm(false);
    setForm({ name: "", biller: "anthropic", amountUsd: "", startDate: todayISO(), notes: "" });
    refresh();
  };

  const handleRemove = async (id: string) => {
    await removeAction({ companyId, id });
    refresh();
  };

  const handleConfirmDetected = async (provider: string) => {
    const entry = detected.find((d) => d.provider === provider);
    if (!entry) return;
    await addAction({
      companyId,
      name: BILLERS[provider] ?? provider,
      biller: provider,
      amountCents: Math.round(parseFloat(entry.amountUsd || "0") * 100),
      currency: "USD",
      startDate: todayISO(),
    });
    setDetected((prev) => prev.filter((d) => d.provider !== provider));
    refresh();
  };

  const handleDismissDetected = async (provider: string) => {
    await addAction({
      companyId,
      name: BILLERS[provider] ?? provider,
      biller: provider,
      amountCents: 0,
      currency: "USD",
      startDate: todayISO(),
    });
    setDetected((prev) => prev.filter((d) => d.provider !== provider));
    refresh();
  };

  const handleUpdate = async () => {
    if (!editingId) return;
    await updateAction({
      companyId,
      id: editingId,
      name: editForm.name,
      biller: editForm.biller,
      amountCents: Math.round(parseFloat(editForm.amountUsd) * 100),
      currency: "USD",
      startDate: editForm.startDate || todayISO(),
      notes: editForm.notes || undefined,
    });
    setEditingId(null);
    refresh();
  };

  const handleEditClick = (s: Subscription) => {
    setShowForm(false);
    setEditingId(s.id);
    setEditForm({
      name: s.name,
      biller: s.biller,
      amountUsd: s.amountCents > 0 ? (s.amountCents / 100).toFixed(2) : "",
      startDate: s.startDate ?? todayISO(),
      notes: s.notes ?? "",
    });
  };

  // Derived stats
  const avgCents = activeSubs.length > 0 ? Math.round(totalCents / activeSubs.length) : 0;
  const sortedByRenewal = [...activeSubs].sort((a, b) =>
    nextBillingDateObj(a.startDate).getTime() - nextBillingDateObj(b.startDate).getTime()
  );
  const nextRenewal = sortedByRenewal[0];
  const nextRenewalDays = nextRenewal ? daysUntil(nextRenewal.startDate) : null;

  // Provider breakdown
  const providerTotals: Record<string, number> = {};
  for (const s of activeSubs) {
    providerTotals[s.biller] = (providerTotals[s.biller] ?? 0) + s.amountCents;
  }
  const providerList = Object.entries(providerTotals).sort((a, b) => b[1] - a[1]);

  if (loading) {
    return <p style={{ padding: 16, color: "var(--muted-foreground)" }}>Loading…</p>;
  }

  return (
    <div style={{ padding: 24, fontFamily: "sans-serif", color: "var(--foreground)" }}>

      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>Subscriptions</h2>
        <button onClick={() => setShowForm(true)} style={btnPrimary}>+ Add</button>
      </div>

      {/* Stat cards */}
      <div style={{ display: "flex", gap: 12, marginBottom: 20 }}>
        <StatCard
          label="Monthly total"
          value={formatCents(totalCents)}
        />
        <StatCard
          label="Annual projection"
          value={formatCents(totalCents * 12)}
        />
        <StatCard
          label="Active subscriptions"
          value={String(activeSubs.length)}
          sub={activeSubs.length > 0 ? `${formatCents(avgCents)} avg each` : "none configured"}
        />
        <StatCard
          label="Next renewal"
          value={nextRenewal ? nextBillingDate(nextRenewal.startDate) : "—"}
          sub={nextRenewalDays != null ? (nextRenewalDays <= 7 ? `⚠ in ${nextRenewalDays} day(s)` : `in ${nextRenewalDays} days`) : undefined}
        />
      </div>

      {/* Auto-detect banner */}
      {detected.length > 0 && (
        <div style={{ ...panelStyle, marginBottom: 16 }}>
          <p style={{ margin: "0 0 10px", fontSize: 13, fontWeight: 600 }}>
            New subscription detected — confirm the monthly amount:
          </p>
          {detected.map((d) => (
            <div key={d.provider} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
              <span style={{ fontSize: 13, flex: "0 0 110px" }}>{BILLERS[d.provider] ?? d.provider}</span>
              <input
                type="number"
                placeholder="USD/month"
                value={d.amountUsd}
                onChange={(e) =>
                  setDetected((prev) =>
                    prev.map((x) => x.provider === d.provider ? { ...x, amountUsd: e.target.value } : x)
                  )
                }
                style={{ ...inputStyle, flex: 1 }}
              />
              <button
                onClick={() => handleConfirmDetected(d.provider)}
                disabled={!d.amountUsd}
                style={{ ...btnPrimary, padding: "5px 12px", borderRadius: 4, fontSize: 12 }}
              >
                Confirm
              </button>
              <button
                onClick={() => handleDismissDetected(d.provider)}
                title="Add without amount — configure later"
                style={{ ...btnSecondary, padding: "5px 10px", borderRadius: 4, fontSize: 12 }}
              >
                Skip
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Add / Edit form — shared layout, toggled by showForm or editingId */}
      {(showForm || editingId) && (() => {
        const isEdit = !!editingId;
        const f = isEdit ? editForm : form;
        const setF = isEdit
          ? (vals: typeof editForm) => setEditForm(vals)
          : (vals: typeof form) => setForm(vals);
        return (
          <div style={{ ...panelStyle, marginBottom: 16 }}>
            <p style={{ margin: "0 0 12px", fontSize: 13, fontWeight: 600, color: "var(--foreground)" }}>
              {isEdit ? "Edit subscription" : "New subscription"}
            </p>
            <div style={{ display: "grid", gap: 8 }}>
              <input
                placeholder="Subscription name (e.g. Claude MAX Pro, OpenAI Team)"
                value={f.name}
                onChange={(e) => setF({ ...f, name: e.target.value })}
                style={inputStyle}
              />
              <select
                value={f.biller}
                onChange={(e) => setF({ ...f, biller: e.target.value })}
                style={inputStyle}
              >
                {Object.entries(BILLERS).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <input
                  type="number"
                  placeholder="Amount in USD (e.g. 100)"
                  value={f.amountUsd}
                  onChange={(e) => setF({ ...f, amountUsd: e.target.value })}
                  style={inputStyle}
                />
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  <input
                    type="date"
                    value={f.startDate}
                    onChange={(e) => setF({ ...f, startDate: e.target.value })}
                    style={inputStyle}
                    title="Start date — sets the billing day of the cycle"
                  />
                  <span style={{ fontSize: 11, color: "var(--muted-foreground)", paddingLeft: 2 }}>
                    Start date (defines billing cycle)
                  </span>
                </div>
              </div>
              <input
                placeholder="Notes (optional)"
                value={f.notes}
                onChange={(e) => setF({ ...f, notes: e.target.value })}
                style={inputStyle}
              />
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  onClick={isEdit ? handleUpdate : handleAdd}
                  disabled={!f.name || !f.amountUsd}
                  style={{ ...btnPrimary, borderRadius: 4 }}
                >
                  {isEdit ? "Save changes" : "Save"}
                </button>
                <button
                  onClick={() => { setShowForm(false); setEditingId(null); }}
                  style={{ ...btnSecondary, borderRadius: 4 }}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Subscriptions table */}
      {subs.length === 0 ? (
        <p style={{ color: "var(--muted-foreground)", fontSize: 14 }}>No subscriptions added yet.</p>
      ) : (
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14, marginBottom: 24 }}>
          <thead>
            <tr style={{ borderBottom: "2px solid var(--border)", textAlign: "left" }}>
              <th style={{ padding: "8px 0", fontWeight: 600 }}>Name</th>
              <th style={{ padding: "8px 0", fontWeight: 600 }}>Provider</th>
              <th style={{ padding: "8px 0", fontWeight: 600 }}>Amount/month</th>
              <th style={{ padding: "8px 0", fontWeight: 600, whiteSpace: "nowrap" }}>Renewal</th>
              <th style={{ padding: "8px 0", textAlign: "right" }}></th>
            </tr>
          </thead>
          <tbody>
            {subs.map((s) => (
              <tr key={s.id} style={{ borderBottom: "1px solid var(--border)", background: editingId === s.id ? "var(--muted)" : undefined }}>
                <td style={{ padding: "10px 0" }}>
                  <span style={{ fontWeight: 500 }}>{s.name}</span>
                  {s.notes && <span style={{ color: "var(--muted-foreground)", fontSize: 12, marginLeft: 6 }}>({s.notes})</span>}
                </td>
                <td style={{ padding: "10px 0", color: "var(--muted-foreground)" }}>{BILLERS[s.biller] ?? s.biller}</td>
                <td style={{ padding: "10px 0" }}>
                  <span style={{ fontWeight: 500, color: s.amountCents === 0 ? "var(--muted-foreground)" : "var(--foreground)" }}>
                    {s.amountCents === 0 ? "not configured" : formatCents(s.amountCents)}
                  </span>
                </td>
                <td style={{ padding: "10px 0" }}>
                  {s.startDate ? (
                    <span title={`Start: ${s.startDate} · ${billingDayLabel(s.startDate)} of each month`} style={{ fontSize: 13, color: "var(--muted-foreground)", cursor: "default" }}>
                      {nextBillingDate(s.startDate)}
                      <span style={{ fontSize: 11, marginLeft: 4 }}>({billingDayLabel(s.startDate)})</span>
                    </span>
                  ) : (
                    <span style={{ color: "var(--muted-foreground)", fontSize: 12 }}>—</span>
                  )}
                </td>
                <td style={{ padding: "10px 0", textAlign: "right" }}>
                  <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
                    {editingId !== s.id && (
                      <button
                        onClick={() => handleEditClick(s)}
                        title="Edit"
                        style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--muted-foreground)", background: "none", border: "none", cursor: "pointer", fontSize: 12, padding: "4px 6px" }}
                      >
                        <PencilIcon />
                      </button>
                    )}
                    <button
                      onClick={() => handleRemove(s.id)}
                      title="Delete"
                      style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--destructive)", background: "none", border: "none", cursor: "pointer", fontSize: 12, padding: "4px 6px" }}
                    >
                      <TrashIcon />
                    </button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* Analytics panels */}
      {subs.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>

          {/* Panel 1: Upcoming renewals */}
          <div style={panelStyle}>
            <p style={{ margin: "0 0 12px", fontSize: 11, fontWeight: 600, color: "var(--muted-foreground)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
              Upcoming renewals
            </p>
            {sortedByRenewal.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: "var(--muted-foreground)" }}>—</p>
            ) : (
              sortedByRenewal.map((s) => {
                const days = daysUntil(s.startDate);
                const urgent = days <= 7;
                return (
                  <div key={s.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10 }}>
                    <div>
                      <p style={{ margin: 0, fontSize: 13, fontWeight: 500 }}>{s.name}</p>
                      <p style={{ margin: 0, fontSize: 11, color: urgent ? "oklch(0.7 0.18 50)" : "var(--muted-foreground)" }}>
                        {urgent ? `⚠ in ${days} day(s)` : `in ${days} days`}
                      </p>
                    </div>
                    <span style={{ fontSize: 13, color: "var(--muted-foreground)", whiteSpace: "nowrap", marginLeft: 8 }}>
                      {nextBillingDate(s.startDate)}
                    </span>
                  </div>
                );
              })
            )}
          </div>

          {/* Panel 2: By provider */}
          <div style={panelStyle}>
            <p style={{ margin: "0 0 12px", fontSize: 11, fontWeight: 600, color: "var(--muted-foreground)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
              By provider
            </p>
            {providerList.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: "var(--muted-foreground)" }}>—</p>
            ) : (
              providerList.map(([biller, cents]) => {
                const pct = totalCents > 0 ? Math.round((cents / totalCents) * 100) : 0;
                return (
                  <div key={biller} style={{ marginBottom: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                      <span style={{ fontSize: 12, fontWeight: 500 }}>{BILLERS[biller] ?? biller}</span>
                      <span style={{ fontSize: 12, color: "var(--muted-foreground)" }}>{formatCents(cents)} · {pct}%</span>
                    </div>
                    <div style={{ height: 6, borderRadius: 3, background: "var(--border)", overflow: "hidden" }}>
                      <div style={{ height: "100%", width: `${pct}%`, background: "var(--foreground)", borderRadius: 3 }} />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Panel 3: Subscriptions vs API */}
          <div style={panelStyle}>
            <p style={{ margin: "0 0 12px", fontSize: 11, fontWeight: 600, color: "var(--muted-foreground)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
              Subscriptions vs API
            </p>
            {apiSpendCents === null ? (
              <p style={{ margin: 0, fontSize: 13, color: "var(--muted-foreground)" }}>Loading…</p>
            ) : (
              (() => {
                const combined = totalCents + apiSpendCents;
                const subPct = combined > 0 ? Math.round((totalCents / combined) * 100) : 0;
                const apiPct = combined > 0 ? 100 - subPct : 0;
                return (
                  <>
                    <div style={{ marginBottom: 12 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                        <span style={{ fontSize: 12, fontWeight: 500 }}>Fixed subscriptions</span>
                        <span style={{ fontSize: 12, color: "var(--muted-foreground)" }}>{formatCents(totalCents)} · {subPct}%</span>
                      </div>
                      <div style={{ height: 6, borderRadius: 3, background: "var(--border)", overflow: "hidden" }}>
                        <div style={{ height: "100%", width: `${subPct}%`, background: "var(--foreground)", borderRadius: 3 }} />
                      </div>
                    </div>
                    <div style={{ marginBottom: 12 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                        <span style={{ fontSize: 12, fontWeight: 500 }}>API usage</span>
                        <span style={{ fontSize: 12, color: "var(--muted-foreground)" }}>{formatCents(apiSpendCents)} · {apiPct}%</span>
                      </div>
                      <div style={{ height: 6, borderRadius: 3, background: "var(--border)", overflow: "hidden" }}>
                        <div style={{ height: "100%", width: `${apiPct}%`, background: "var(--muted-foreground)", borderRadius: 3 }} />
                      </div>
                    </div>
                    <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10, display: "flex", justifyContent: "space-between" }}>
                      <span style={{ fontSize: 12, fontWeight: 600 }}>Total</span>
                      <span style={{ fontSize: 12, fontWeight: 600 }}>{formatCents(combined)}</span>
                    </div>
                  </>
                );
              })()
            )}
          </div>

        </div>
      )}
    </div>
  );
}

export function SubscriptionsWidget({ context }: PluginWidgetProps) {
  const companyId = context.companyId;
  const prefix = context.companyPrefix;
  const { data, loading } = usePluginData<{ subscriptions: Subscription[]; totalCents: number }>(
    "list",
    { companyId },
  );

  if (!companyId) return null;

  return (
    <div style={{ padding: 16 }}>
      <p style={{ margin: "0 0 4px", fontSize: 12, color: "var(--muted-foreground)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
        Subscriptions / month
      </p>
      {loading ? (
        <p style={{ margin: 0, fontSize: 22, fontWeight: 600 }}>—</p>
      ) : (
        <p style={{ margin: 0, fontSize: 22, fontWeight: 600 }}>{formatCents(data?.totalCents ?? 0)}</p>
      )}
      <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--muted-foreground)" }}>
        {data?.subscriptions?.length ?? 0} subscription(s) configured
      </p>
      {prefix && (
        <a
          href={`/${prefix}/subscriptions`}
          style={{ display: "block", marginTop: 10, fontSize: 12, color: "var(--muted-foreground)", textDecoration: "underline" }}
        >
          Manage subscriptions →
        </a>
      )}
    </div>
  );
}

export function SubscriptionsSidebarItem({ context }: PluginSidebarProps) {
  const prefix = context.companyPrefix;
  if (!prefix) return null;

  const href = `/${prefix}/subscriptions`;
  const isActive = typeof window !== "undefined" && window.location.pathname === href;

  return (
    <a
      href={href}
      aria-current={isActive ? "page" : undefined}
      className={[
        "flex items-center gap-2.5 px-3 py-2 text-[13px] font-medium transition-colors",
        isActive
          ? "bg-accent text-foreground"
          : "text-foreground/80 hover:bg-accent/50 hover:text-foreground",
      ].join(" ")}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="shrink-0"
      >
        <rect width="20" height="14" x="2" y="5" rx="2" />
        <line x1="2" x2="22" y1="10" y2="10" />
      </svg>
      <span className="truncate">Subscriptions</span>
    </a>
  );
}
