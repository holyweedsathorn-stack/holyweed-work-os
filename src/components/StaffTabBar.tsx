import Link from "next/link";
import { Icon } from "@/components/Icons";

export type StaffTab = "shift" | "schedule" | "currency" | "stock" | "hostel" | "bistro";

export const STAFF_TABS: StaffTab[] = ["shift", "schedule", "currency", "stock", "hostel", "bistro"];

/**
 * Bottom menu for the staff screen: one section at a time instead of one
 * long scroll. Each tab is just /clock?tab=…, so the back button and a
 * refresh keep you where you were.
 */
export function StaffTabBar({
  active,
  isMaintenance,
  shiftBadge,
}: {
  active: StaffTab;
  /** Maintenance staff get their jobs list where others get the currency tools. */
  isMaintenance: boolean;
  /** Dot on "Shift" while checklists are still due. */
  shiftBadge: boolean;
}) {
  const tabs: { id: StaffTab; label: string; icon: Parameters<typeof Icon>[0]["name"] }[] = [
    { id: "shift", label: "Shift", icon: "clock" },
    { id: "schedule", label: "Schedule", icon: "calendar" },
    isMaintenance
      ? { id: "currency", label: "Jobs", icon: "check" }
      : { id: "currency", label: "Currency", icon: "exchange" },
    { id: "stock", label: "Stock", icon: "inbox" },
    { id: "hostel", label: "Hostel", icon: "bed" },
    { id: "bistro", label: "Bistro", icon: "report" },
  ];

  return (
    <nav
      className="fixed left-0 right-0 bottom-0 flex justify-center"
      style={{
        background: "var(--surface)",
        borderTop: "1px solid var(--line)",
        paddingBottom: "env(safe-area-inset-bottom)",
        zIndex: 50,
      }}
    >
      <div className="w-full max-w-sm flex">
        {tabs.map((t) => {
          const on = t.id === active;
          return (
            <Link
              key={t.id}
              href={t.id === "shift" ? "/clock" : `/clock?tab=${t.id}`}
              scroll
              className="flex-1 flex flex-col items-center justify-center gap-0.5 py-2 relative"
              style={{ color: on ? "var(--accent)" : "var(--ink-muted)", minHeight: 58 }}
              aria-current={on ? "page" : undefined}
            >
              <Icon name={t.icon} className="w-[22px] h-[22px]" />
              <span className="text-[10.5px]" style={{ fontWeight: on ? 700 : 500 }}>
                {t.label}
              </span>
              {t.id === "shift" && shiftBadge && (
                <span
                  className="absolute rounded-full"
                  style={{ top: 7, left: "calc(50% + 8px)", width: 8, height: 8, background: "var(--critical)" }}
                />
              )}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
