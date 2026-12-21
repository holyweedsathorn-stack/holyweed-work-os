/**
 * Supabase returns at most 1,000 rows per request and says nothing when it
 * stops there -- a long date range would quietly lose rows and totals would
 * be too low. This asks for one page after another until a page comes back
 * short.
 *
 * `page(from, to)` must build the same ordered query each time and apply
 * `.range(from, to)`.
 */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  pageSize = 1000
): Promise<{ data: T[]; error: unknown }> {
  const out: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await page(from, from + pageSize - 1);
    if (error) return { data: out, error };
    out.push(...(data ?? []));
    if (!data || data.length < pageSize) return { data: out, error: null };
  }
}
