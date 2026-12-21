import type { KpiData } from "@/components/ShopKpiCards";
import { fmtTHB, addDays } from "@/lib/types";
import { fmtDate } from "@/lib/dates";

export type Insight = {
  tone: "bad" | "warn" | "info" | "good";
  title: string;
  /** Short lines, each shown on its own row. */
  detail: string[];
  /** Items such as days or products, shown as a bullet list. */
  list?: string[];
  /** Steps to take, one per line. */
  action?: string[];
};

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pc = (n: number) => `${n.toFixed(1)}%`;
const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/**
 * Plain rules over the dashboard figures -- no AI, so nothing to pay for.
 * Each finding says what was seen and what to do about it, worst first.
 */
export function shopInsights(d: KpiData): Insight[] {
  const out: Insight[] = [];
  if (d.revenue <= 0 && d.expenseTotal <= 0) return out;

  const gp = d.haveProfit ? d.grossProfit : d.revenue - d.cost;
  const gm = d.revenue ? (gp / d.revenue) * 100 : 0;
  const shops = d.branches.filter((b) => b.revenue > 0);

  // ---- Missing sales days (yesterday back; today may not be imported yet)
  const lastDay = d.to < d.today ? d.to : addDays(d.today, -1);
  if (lastDay >= d.from) {
    const byDate = new Map(d.days.map((x) => [x.date, x]));
    for (const b of d.branches) {
      const missing: string[] = [];
      for (let day = d.from; day <= lastDay; day = addDays(day, 1)) {
        if (!byDate.get(day)?.byBranch[b.slug]) missing.push(day);
      }
      if (missing.length > 0 && missing.length < d.span) {
        out.push({
          tone: "warn",
          title: `${b.name}: no sales for ${missing.length} day${missing.length > 1 ? "s" : ""}`,
          detail: ["Every total here is lower than it really was.", "Missing days:"],
          list: [...missing.slice(0, 6).map(fmtDate), ...(missing.length > 6 ? [`…and ${missing.length - 6} more`] : [])],
          action: ["Import the Silom report for those dates (Import sales).", "Or check if the shop was closed."],
        });
      }
    }
  }

  // ---- Bottom line
  if (d.revenue > 0) {
    const netPct = (d.net / d.revenue) * 100;
    const top = d.expenseCats[0];
    if (d.net < 0) {
      out.push({
        tone: "bad",
        title: `Losing ${fmtTHB(-d.net)} after expenses`,
        detail: [
          `Gross profit: ${pc(gm)} of revenue`,
          `Expenses: ${pc((d.expenseTotal / d.revenue) * 100)} of revenue`,
          ...(top ? [`Biggest cost: ${top.label} (${fmtTHB(top.value)})`] : []),
        ],
        action: top ? [`Start with ${top.label}.`, "Tap Expenses to see each line.", "Cut or delay what isn't needed."] : undefined,
      });
    } else {
      out.push({
        tone: netPct >= 15 ? "good" : "info",
        title: `Keeping ${pc(netPct)} of revenue after expenses`,
        detail: [`${fmtTHB(d.net)} left from ${fmtTHB(d.revenue)} of sales.`],
        action: netPct < 10 ? ["Thin margin: one slow week could mean a loss.", "Watch expenses closely."] : undefined,
      });
    }
  }

  // ---- Revenue trend
  if (d.revDelta !== null) {
    if (d.revDelta <= -5) {
      const worst = [...shops].filter((b) => b.prevRevenue > 0).sort((a, b) => a.revenue / a.prevRevenue - b.revenue / b.prevRevenue)[0];
      out.push({
        tone: d.revDelta <= -15 ? "bad" : "warn",
        title: `Sales down ${pc(-d.revDelta)} on the previous ${d.span} days`,
        detail: [
          `Now: ${fmtTHB(d.revenue)}`,
          `Before: ${fmtTHB(d.prevRevenue)}`,
          ...(worst && shops.length > 1 ? [`Biggest drop: ${worst.name} (${pc(((worst.revenue - worst.prevRevenue) / worst.prevRevenue) * 100)})`] : []),
        ],
        action: ["Tap Revenue → Weekly to see when it started.", "Check for stock running out.", "Check who was on shift.", "Check for any change nearby."],
      });
    } else if (d.revDelta >= 5) {
      out.push({
        tone: "good",
        title: `Sales up ${pc(d.revDelta)} on the previous ${d.span} days`,
        detail: [`Now: ${fmtTHB(d.revenue)}`, `Before: ${fmtTHB(d.prevRevenue)}`],
        action: ["Find out what worked (product, promo, staff).", "Keep doing it."],
      });
    }
  }

  // ---- Expenses vs sales growth
  if (d.prevExpenseTotal > 0 && d.prevRevenue > 0) {
    const expGrowth = ((d.expenseTotal - d.prevExpenseTotal) / d.prevExpenseTotal) * 100;
    const revGrowth = ((d.revenue - d.prevRevenue) / d.prevRevenue) * 100;
    if (expGrowth > revGrowth + 10 && d.expenseTotal - d.prevExpenseTotal > 1000) {
      out.push({
        tone: "warn",
        title: `Expenses up ${pc(expGrowth)} while sales ${revGrowth >= 0 ? `rose ${pc(revGrowth)}` : `fell ${pc(-revGrowth)}`}`,
        detail: [`Now: ${fmtTHB(d.expenseTotal)}`, `Previous ${d.span} days: ${fmtTHB(d.prevExpenseTotal)}`],
        action: ["Tap Expenses and look at the biggest lines.", "Check nothing was paid twice.", "Check nothing was logged in the wrong month."],
      });
    }
  }

  // ---- Single large expenses
  if (d.expenseTotal > 0) {
    const big = d.expenseItems.filter((x) => x.amount >= d.expenseTotal * 0.15).sort((a, b) => b.amount - a.amount).slice(0, 3);
    if (big.length) {
      out.push({
        tone: "info",
        title: `${big.length === 1 ? "One expense is" : `${big.length} expenses are`} a big part of the total`,
        detail: [],
        list: big.map((x) => `${fmtTHB(x.amount)} · ${x.description || x.category} · ${fmtDate(x.date)} · ${x.shop}`),
        action: ["Check these are correct.", "Do they repeat every month (rent, salary) or were they one-off?"],
      });
    }
  }

  // ---- Gross margin & discounts
  if (d.revenue > 0 && d.cost > 0 && gm < 35) {
    out.push({
      tone: "warn",
      title: `Gross margin is ${pc(gm)}`,
      detail: ["Less than a third of each sale is left", "after paying for the goods."],
      action: ["Check supplier prices.", "Check selling prices of low-margin products.", "Tap Gross profit → Products by profit."],
    });
  }
  if (d.grossSales && d.discount && d.grossSales > 0) {
    const rate = (d.discount / d.grossSales) * 100;
    if (rate >= 5) {
      out.push({
        tone: "warn",
        title: `Discounts are ${pc(rate)} of sales`,
        detail: [`Discounts: ${fmtTHB(d.discount)}`, `Sales before discounts: ${fmtTHB(d.grossSales)}`],
        action: ["Set a clear discount rule: who can give what.", "Check the big discounts in Silom."],
      });
    }
  }

  // ---- Shop vs shop
  if (shops.length > 1) {
    const withMargin = shops.filter((b) => b.cost > 0 || b.profit !== null).map((b) => ({ b, m: ((b.profit ?? b.revenue - b.cost) / b.revenue) * 100 }));
    if (withMargin.length > 1) {
      withMargin.sort((x, y) => y.m - x.m);
      const hi = withMargin[0];
      const lo = withMargin[withMargin.length - 1];
      if (hi.m - lo.m >= 5) {
        out.push({
          tone: "warn",
          title: `${lo.b.name} keeps less per sale than ${hi.b.name}`,
          detail: [`${lo.b.name}: ${pc(lo.m)} gross margin`, `${hi.b.name}: ${pc(hi.m)} gross margin`],
          action: [`Compare prices at ${lo.b.name}.`, "Compare discounts.", "Compare which products sell there."],
        });
      }
    }
    const withBills = shops.filter((b) => b.bills > 0).map((b) => ({ b, avg: b.revenue / b.bills }));
    if (withBills.length > 1) {
      withBills.sort((x, y) => y.avg - x.avg);
      const hi = withBills[0];
      const lo = withBills[withBills.length - 1];
      if (hi.avg > lo.avg * 1.15) {
        out.push({
          tone: "info",
          title: `Customers spend less per visit at ${lo.b.name}`,
          detail: [`${lo.b.name}: ${fmtTHB(lo.avg)} average bill`, `${hi.b.name}: ${fmtTHB(hi.avg)} average bill`],
          action: [`Coach ${lo.b.name} staff to suggest add-ons:`, "pre-rolls, accessories, a bigger size."],
        });
      }
    }
    const withExp = shops.filter((b) => b.expenses > 0);
    if (withExp.length > 1) {
      const ratios = withExp.map((b) => ({ b, r: (b.expenses / b.revenue) * 100 })).sort((x, y) => y.r - x.r);
      if (ratios[0].r - ratios[ratios.length - 1].r >= 10) {
        out.push({
          tone: "info",
          title: `${ratios[0].b.name} spends more for each baht it sells`,
          detail: [
            `${ratios[0].b.name}: expenses ${pc(ratios[0].r)} of revenue`,
            `${ratios[ratios.length - 1].b.name}: expenses ${pc(ratios[ratios.length - 1].r)} of revenue`,
          ],
          action: ["Tap Expenses and compare the two shops' lines."],
        });
      }
    }
  }

  // ---- Weekday pattern (needs two full weeks)
  const salesDays = d.days.filter((x) => x.revenue > 0);
  if (salesDays.length >= 14) {
    const sums = Array.from({ length: 7 }, () => ({ total: 0, n: 0 }));
    for (const x of salesDays) {
      const w = weekday(x.date);
      sums[w].total += x.revenue;
      sums[w].n += 1;
    }
    const avgs = sums.map((s, i) => ({ day: WEEKDAYS[i], avg: s.n ? s.total / s.n : 0, n: s.n })).filter((x) => x.n >= 2);
    if (avgs.length >= 5) {
      avgs.sort((a, b) => b.avg - a.avg);
      const best = avgs[0];
      const worst = avgs[avgs.length - 1];
      if (worst.avg > 0 && best.avg / worst.avg >= 1.25) {
        out.push({
          tone: "info",
          title: `${best.day} is the best day, ${worst.day} the slowest`,
          detail: [`${best.day}s: ${fmtTHB(best.avg)} on average`, `${worst.day}s: ${fmtTHB(worst.avg)} on average`],
          action: [`${best.day}s: full stock and full staff.`, `${worst.day}s: try a promotion.`, `Or use ${worst.day}s for restocking and cleaning, with fewer staff.`],
        });
      }
    }
  }

  // ---- Unusually slow days
  if (salesDays.length >= 7) {
    const avg = salesDays.reduce((t, x) => t + x.revenue, 0) / salesDays.length;
    const slow = salesDays.filter((x) => x.revenue < avg * 0.5).sort((a, b) => a.revenue - b.revenue).slice(0, 4);
    if (slow.length) {
      out.push({
        tone: "info",
        title: `${slow.length} unusually slow day${slow.length > 1 ? "s" : ""}`,
        detail: [`An average day is ${fmtTHB(avg)}.`],
        list: slow.map((x) => `${fmtDate(x.date)} · ${fmtTHB(x.revenue)}`),
        action: ["Was something wrong? Closed early, card machine down, out of stock, rain?", "Note the reason so it doesn't happen again."],
      });
    }
  }

  // ---- Products
  const prodTotal = d.products.reduce((t, p) => t + p.revenue, 0);
  if (prodTotal > 0 && d.products.length >= 5) {
    const sorted = [...d.products].sort((a, b) => b.revenue - a.revenue);
    const top3 = sorted.slice(0, 3);
    const share = (top3.reduce((t, p) => t + p.revenue, 0) / prodTotal) * 100;
    if (share >= 50) {
      out.push({
        tone: "info",
        title: `Top 3 products bring ${pc(share)} of product sales`,
        detail: [],
        list: top3.map((p) => `${p.name} · ${fmtTHB(p.revenue)}`),
        action: ["Never let these run out.", "Set their low-stock level higher.", "Reorder early."],
      });
    }
    const lowMargin = sorted
      .slice(0, 15)
      .filter((p) => p.profit !== null && p.revenue > 0 && (p.profit / p.revenue) * 100 < 25)
      .slice(0, 3);
    if (lowMargin.length) {
      out.push({
        tone: "warn",
        title: "Best sellers with a low margin",
        detail: [],
        list: lowMargin.map((p) => `${p.name} · ${pc(((p.profit ?? 0) / p.revenue) * 100)} margin`),
        action: ["Raise the price a little, or find a cheaper supplier.", "They sell well, so a small change adds up."],
      });
    }
  }

  // ---- Payment mix
  const paid = d.payments.reduce((t, p) => t + p.value, 0);
  const cash = d.payments.find((p) => p.label === "Cash")?.value ?? 0;
  if (paid > 0 && cash / paid >= 0.6) {
    out.push({
      tone: "info",
      title: `${pc((cash / paid) * 100)} of sales are cash`,
      detail: [`Cash: ${fmtTHB(cash)}`, `All payments logged by staff: ${fmtTHB(paid)}`],
      action: ["Check the cash count photo every day.", "Check the Cash count column in Staff sales vs. Silom."],
    });
  }

  const order = { bad: 0, warn: 1, info: 2, good: 3 };
  return out.sort((a, b) => order[a.tone] - order[b.tone]);
}
