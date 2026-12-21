"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveStockItem, setStockItemProducts } from "@/app/(app)/stock/actions";

type Item = { id: string; name: string; price_per_gram: number | null; active: boolean; sort_order: number };
type Product = { id: string; name: string; category: string | null };
type Link = { stock_item_id: string; product_id: string; grams_per_unit: number };

const inputStyle = { borderColor: "var(--line-strong)", background: "var(--surface)", minHeight: 40 };
const inputClass = "rounded-[9px] border px-3 text-[13.5px] outline-none focus:border-accent";

/**
 * The strains staff count, and which Silom products sell each one (with
 * grams per unit), so Silom's "Sales by product" import tells the app how
 * many grams left the shelf.
 */
export function StockSetup({ items, products, links }: { items: Item[]; products: Product[]; links: Link[] }) {
  const router = useRouter();
  const [working, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);

  const productName = useMemo(() => new Map(products.map((p) => [p.id, p.name])), [products]);
  const linkedTo = useMemo(() => new Map(links.map((l) => [l.product_id, l.stock_item_id])), [links]);

  function run(fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) {
    setError(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) return setError(res.error ?? "Something went wrong.");
      after?.();
      router.refresh();
    });
  }

  return (
    <div>
      {error && (
        <p className="text-[12.5px] rounded-[9px] px-3 py-2 mb-3" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
          {error}
        </p>
      )}
      <div className="flex gap-2 mb-3">
        <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New strain, e.g. Gelato 41" className={`${inputClass} flex-1`} style={inputStyle} />
        <button
          type="button"
          disabled={working || !newName.trim()}
          onClick={() =>
            run(() => saveStockItem({ name: newName, pricePerGram: "", active: true, sortOrder: items.length }), () => setNewName(""))
          }
          className="rounded-[9px] px-4 text-[13px] font-semibold text-white disabled:opacity-50"
          style={{ background: "var(--accent)" }}
        >
          Add strain
        </button>
      </div>

      {items.length === 0 && <p className="text-[13px] text-inkMuted">No strains yet. Add the flower strains staff should weigh each week.</p>}

      {items.map((it) => {
        const mine = links.filter((l) => l.stock_item_id === it.id);
        return (
          <div key={it.id} className="py-2.5" style={{ borderTop: "1px solid var(--line)", opacity: it.active ? 1 : 0.55 }}>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-[13.5px] flex-1 min-w-[140px]">
                {it.name}
                {!it.active && <span className="text-[11.5px] text-inkMuted font-normal"> · not counted</span>}
              </span>
              <span className="text-[12px] text-inkMuted">
                {mine.length ? `${mine.length} Silom product${mine.length > 1 ? "s" : ""}` : "⚠ no Silom product linked"}
              </span>
              <button type="button" onClick={() => setEditing(editing === it.id ? null : it.id)} className="text-[12.5px] font-semibold" style={{ color: "var(--accent)" }}>
                {editing === it.id ? "Close" : "Edit"}
              </button>
            </div>
            {editing === it.id && (
              <ItemEditor
                item={it}
                current={mine.map((l) => ({ productId: l.product_id, gramsPerUnit: String(l.grams_per_unit) }))}
                products={products}
                productName={productName}
                linkedTo={linkedTo}
                working={working}
                onSave={(fields, picked) =>
                  run(async () => {
                    const a = await saveStockItem({ id: it.id, ...fields });
                    if (!a.ok) return a;
                    return setStockItemProducts(it.id, picked);
                  }, () => setEditing(null))
                }
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function ItemEditor({
  item,
  current,
  products,
  productName,
  linkedTo,
  working,
  onSave,
}: {
  item: Item;
  current: { productId: string; gramsPerUnit: string }[];
  products: Product[];
  productName: Map<string, string>;
  linkedTo: Map<string, string>;
  working: boolean;
  onSave: (fields: { name: string; pricePerGram: string; active: boolean; sortOrder: number }, picked: { productId: string; gramsPerUnit: string }[]) => void;
}) {
  const [name, setName] = useState(item.name);
  const [price, setPrice] = useState(item.price_per_gram != null ? String(item.price_per_gram) : "");
  const [active, setActive] = useState(item.active);
  const [order, setOrder] = useState(String(item.sort_order));
  const [picked, setPicked] = useState(current);
  const [q, setQ] = useState("");

  const matches = q.trim().length < 2
    ? []
    : products
        .filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()) && !picked.some((x) => x.productId === p.id))
        .slice(0, 8);

  return (
    <div className="mt-2.5 p-3 rounded-[10px] flex flex-col gap-2.5" style={{ background: "var(--surface-2)" }}>
      <div className="grid gap-2 grid-cols-1 sm:grid-cols-[2fr_1fr_1fr]">
        <label className="text-[11.5px] font-semibold text-inkSecondary">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} className={`${inputClass} w-full mt-1`} style={inputStyle} />
        </label>
        <label className="text-[11.5px] font-semibold text-inkSecondary">
          Price per gram (optional)
          <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="฿" className={`${inputClass} w-full mt-1`} style={inputStyle} />
        </label>
        <label className="text-[11.5px] font-semibold text-inkSecondary">
          Order in the list
          <input value={order} onChange={(e) => setOrder(e.target.value)} inputMode="numeric" className={`${inputClass} w-full mt-1`} style={inputStyle} />
        </label>
      </div>
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Staff count this strain
      </label>

      <div className="text-[11.5px] font-semibold text-inkSecondary">
        Silom products that sell it
        <span className="block font-normal text-inkMuted">Grams per unit: a &quot;1g&quot; product = 1, a &quot;3.5g&quot; bag = 3.5. If Silom sells it by weight in grams, 1.</span>
      </div>
      {picked.map((p, i) => (
        <div key={p.productId} className="flex items-center gap-2">
          <span className="flex-1 text-[13px]">{productName.get(p.productId) ?? "Product"}</span>
          <input
            value={p.gramsPerUnit}
            onChange={(e) => setPicked(picked.map((x, j) => (j === i ? { ...x, gramsPerUnit: e.target.value } : x)))}
            inputMode="decimal"
            className={`${inputClass} w-[80px] text-right`}
            style={inputStyle}
          />
          <span className="text-[12px] text-inkMuted">g each</span>
          <button type="button" onClick={() => setPicked(picked.filter((_, j) => j !== i))} className="text-[12px] font-semibold" style={{ color: "var(--critical)" }}>
            Remove
          </button>
        </div>
      ))}
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Silom products to add…" className={`${inputClass} w-full`} style={inputStyle} />
      {matches.map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => {
            setPicked([...picked, { productId: p.id, gramsPerUnit: "1" }]);
            setQ("");
          }}
          className="text-left text-[13px] px-2 py-1.5 rounded-[7px]"
          style={{ background: "var(--surface)" }}
        >
          + {p.name}
          {p.category ? <span className="text-inkMuted"> · {p.category}</span> : null}
          {linkedTo.has(p.id) && linkedTo.get(p.id) !== item.id ? <span style={{ color: "var(--warning)" }}> · linked to another strain</span> : null}
        </button>
      ))}

      <button
        type="button"
        disabled={working}
        onClick={() => onSave({ name, pricePerGram: price, active, sortOrder: Number(order) || 0 }, picked)}
        className="self-start rounded-[9px] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-60"
        style={{ background: "var(--accent)" }}
      >
        {working ? "Saving…" : "Save"}
      </button>
    </div>
  );
}
