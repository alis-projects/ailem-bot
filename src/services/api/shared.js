// Every row of an admin list. PostgREST returns at most 1000 rows per request
// (Supabase default max-rows), so a plain select silently cut the list — and
// the dashboard totals — once a table grew past it. Pages of 1000 with a
// stable order (created_at, then id) until a short page.
const PAGE_SIZE = 1000;
export async function fetchAllRows(build, { pageSize = PAGE_SIZE, maxPages = 200 } = {}) {
  const rows = [];
  for (let page = 0; page < maxPages; page++) {
    const { data, error } = await build().range(page * pageSize, page * pageSize + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return rows;
  }
  throw new Error('fetchAllRows: too many rows');
}

// Review columns anyone may read (secure-public-reviews-and-order-status.sql):
// no user_id / order_id of the author
export const PUBLIC_REVIEW_COLUMNS = 'id, product_id, user_name, rating, comment, images, verified, approved, created_at';
