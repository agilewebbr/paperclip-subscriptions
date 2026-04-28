import { definePlugin, runWorker } from "@paperclipai/plugin-sdk";
import { randomUUID } from "crypto";

interface Subscription {
  id: string;
  name: string;
  biller: string;
  amountCents: number;
  currency: string;
  startDate: string; // YYYY-MM-DD — used to determine billing day-of-month
  notes?: string;
  createdAt: string;
}

interface RecordedEntry {
  subscriptionId: string;
  amountCents: number;
  biller: string;
  name: string;
  currency: string;
}

interface RecordedMonthData {
  recorded: true;
  entries: RecordedEntry[];
}

type RecordedMonthsState = Record<string, RecordedMonthData | boolean>;

const STATE_KEY = "subscriptions";
const RECORDED_MONTHS_KEY = "recorded-months";

function monthOccurredAt(yearMonth: string): string {
  const [year, month] = yearMonth.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1, 12, 0, 0)).toISOString();
}

const plugin = definePlugin({
  async setup(ctx) {
    ctx.data.register("list", async (params) => {
      const companyId = params["companyId"] as string;
      const subs = (await ctx.state.get({
        scopeKind: "company",
        scopeId: companyId,
        stateKey: STATE_KEY,
      })) as Subscription[] | null ?? [];
      const totalCents = subs.reduce((s, x) => s + x.amountCents, 0);
      return { subscriptions: subs, totalCents };
    });

    ctx.actions.register("add", async (params) => {
      const companyId = params["companyId"] as string;
      const subs = (await ctx.state.get({
        scopeKind: "company",
        scopeId: companyId,
        stateKey: STATE_KEY,
      })) as Subscription[] | null ?? [];

      const newSub: Subscription = {
        id: randomUUID(),
        name: params["name"] as string,
        biller: params["biller"] as string,
        amountCents: Math.round(params["amountCents"] as number),
        currency: (params["currency"] as string | undefined) ?? "USD",
        startDate: (params["startDate"] as string | undefined) ?? new Date().toISOString().slice(0, 10),
        notes: params["notes"] as string | undefined,
        createdAt: new Date().toISOString(),
      };

      await ctx.state.set(
        { scopeKind: "company", scopeId: companyId, stateKey: STATE_KEY },
        [...subs, newSub],
      );

      return { subscription: newSub };
    });

    ctx.actions.register("update", async (params) => {
      const companyId = params["companyId"] as string;
      const id = params["id"] as string;
      const subs = (await ctx.state.get({
        scopeKind: "company",
        scopeId: companyId,
        stateKey: STATE_KEY,
      })) as Subscription[] | null ?? [];

      const sub = subs.find((s) => s.id === id);
      if (!sub) return { ok: false };

      const newAmountCents = params["amountCents"] !== undefined
        ? Math.round(params["amountCents"] as number)
        : sub.amountCents;

      const updatedSub: Subscription = {
        ...sub,
        name: (params["name"] as string | undefined) ?? sub.name,
        biller: (params["biller"] as string | undefined) ?? sub.biller,
        startDate: (params["startDate"] as string | undefined) ?? sub.startDate,
        notes: params["notes"] !== undefined ? (params["notes"] as string | undefined) : sub.notes,
        amountCents: newAmountCents,
      };

      await ctx.state.set(
        { scopeKind: "company", scopeId: companyId, stateKey: STATE_KEY },
        subs.map((s) => s.id === id ? updatedSub : s),
      );

      // If the month was already recorded, issue a credit for the old amount
      // and a debit for the new amount so finance reflects the change.
      if (sub && sub.amountCents !== newAmountCents && sub.amountCents > 0) {
        const yearMonth = new Date().toISOString().slice(0, 7);
        const recordedMonths = (await ctx.state.get({
          scopeKind: "company",
          scopeId: companyId,
          stateKey: RECORDED_MONTHS_KEY,
        })) as RecordedMonthsState | null ?? {};

        const monthData = recordedMonths[yearMonth];
        if (monthData && typeof monthData === "object" && monthData.recorded) {
          const entry = monthData.entries.find((e) => e.subscriptionId === id);
          if (entry) {
            const occurredAt = monthOccurredAt(yearMonth);
            await ctx.finance.createEvent({
              companyId,
              eventKind: "platform_fee",
              biller: entry.biller,
              amountCents: entry.amountCents,
              direction: "credit",
              currency: entry.currency,
              description: `${entry.name} — amount correction`,
              occurredAt,
            });
            if (newAmountCents > 0) {
              await ctx.finance.createEvent({
                companyId,
                eventKind: "platform_fee",
                biller: updatedSub.biller,
                amountCents: newAmountCents,
                direction: "debit",
                currency: updatedSub.currency,
                description: `${updatedSub.name} — monthly subscription`,
                occurredAt,
              });
            }
            const updatedEntries = monthData.entries.map((e) =>
              e.subscriptionId === id
                ? { ...e, amountCents: newAmountCents, biller: updatedSub.biller, name: updatedSub.name }
                : e,
            );
            await ctx.state.set(
              { scopeKind: "company", scopeId: companyId, stateKey: RECORDED_MONTHS_KEY },
              { ...recordedMonths, [yearMonth]: { recorded: true, entries: updatedEntries } },
            );
          }
        }
      }

      return { ok: true };
    });

    ctx.actions.register("recordMonth", async (params) => {
      const companyId = params["companyId"] as string;
      const yearMonth = params["yearMonth"] as string; // e.g. "2026-04"

      if (!/^\d{4}-\d{2}$/.test(yearMonth)) {
        throw new Error(`Invalid yearMonth format: ${yearMonth}`);
      }

      const subs = (await ctx.state.get({
        scopeKind: "company",
        scopeId: companyId,
        stateKey: STATE_KEY,
      })) as Subscription[] | null ?? [];

      const recordedMonths = (await ctx.state.get({
        scopeKind: "company",
        scopeId: companyId,
        stateKey: RECORDED_MONTHS_KEY,
      })) as RecordedMonthsState | null ?? {};

      // Note: check-then-write is not atomic; concurrent calls could duplicate
      // events. In practice this is triggered once per page load from a single
      // user session, making simultaneous invocation extremely unlikely.
      const existing = recordedMonths[yearMonth];
      if (existing && (existing === true || (typeof existing === "object" && existing.recorded))) {
        return { skipped: true, recorded: 0 };
      }

      const occurredAt = monthOccurredAt(yearMonth);
      const entries: RecordedEntry[] = [];

      for (const sub of subs) {
        if (sub.amountCents > 0) {
          await ctx.finance.createEvent({
            companyId,
            eventKind: "platform_fee",
            biller: sub.biller,
            amountCents: sub.amountCents,
            direction: "debit",
            currency: sub.currency,
            description: `${sub.name} — monthly subscription`,
            occurredAt,
          });
          entries.push({
            subscriptionId: sub.id,
            amountCents: sub.amountCents,
            biller: sub.biller,
            name: sub.name,
            currency: sub.currency,
          });
        }
      }

      // Only mark the month as recorded if at least one event was created.
      // If there were no subscriptions yet, leave it open so the next page
      // load retries after the user adds subscriptions.
      if (entries.length > 0) {
        await ctx.state.set(
          { scopeKind: "company", scopeId: companyId, stateKey: RECORDED_MONTHS_KEY },
          { ...recordedMonths, [yearMonth]: { recorded: true, entries } },
        );
      }

      return { skipped: false, recorded: entries.length };
    });

    ctx.actions.register("remove", async (params) => {
      const companyId = params["companyId"] as string;
      const id = params["id"] as string;
      const subs = (await ctx.state.get({
        scopeKind: "company",
        scopeId: companyId,
        stateKey: STATE_KEY,
      })) as Subscription[] | null ?? [];

      const sub = subs.find((s) => s.id === id);
      await ctx.state.set(
        { scopeKind: "company", scopeId: companyId, stateKey: STATE_KEY },
        subs.filter((s) => s.id !== id),
      );

      // If the current month was already recorded, create a credit to reverse
      // this subscription's debit so the finance view stays accurate.
      if (sub && sub.amountCents > 0) {
        const yearMonth = new Date().toISOString().slice(0, 7);
        const recordedMonths = (await ctx.state.get({
          scopeKind: "company",
          scopeId: companyId,
          stateKey: RECORDED_MONTHS_KEY,
        })) as RecordedMonthsState | null ?? {};

        const monthData = recordedMonths[yearMonth];
        if (monthData && typeof monthData === "object" && monthData.recorded) {
          const entry = monthData.entries.find((e) => e.subscriptionId === id);
          if (entry) {
            const occurredAt = monthOccurredAt(yearMonth);
            await ctx.finance.createEvent({
              companyId,
              eventKind: "platform_fee",
              biller: entry.biller,
              amountCents: entry.amountCents,
              direction: "credit",
              currency: entry.currency,
              description: `${entry.name} — subscription removed`,
              occurredAt,
            });
            const updatedEntries = monthData.entries.filter((e) => e.subscriptionId !== id);
            await ctx.state.set(
              { scopeKind: "company", scopeId: companyId, stateKey: RECORDED_MONTHS_KEY },
              { ...recordedMonths, [yearMonth]: { recorded: true, entries: updatedEntries } },
            );
          }
        }
      }

      return { ok: true };
    });
  },

  async onHealth() {
    return { status: "ok" };
  },
});

export default plugin;
runWorker(plugin, import.meta.url);
