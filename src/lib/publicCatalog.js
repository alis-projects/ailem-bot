import { sortCategories } from '../utils/categories';
import { approvedReviewStats } from '../utils/reviewStats';
import { jsonNum } from './referralRate';

const VISIBLE = 'visible.is.null,visible.eq.true';
const CATEGORY_COLUMNS = 'id, name, image, visible, sort_order, created_at';
const PRODUCT_COLUMNS = 'id, name, price, original_price, image, stock, weight, category_name, material, colors, sizes, tags, badge, variants, uzum_url, created_at, description, images, a_plus_content';
const REVIEW_COLUMNS = 'id, user_name, rating, comment, images, verified, created_at, approved';

const array = value => Array.isArray(value) ? value : [];
const string = value => typeof value === 'string' ? value : null;
const strings = value => array(value).filter(item => typeof item === 'string');
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);

function publicCategories(rows) {
  return sortCategories(rows.filter(row => row.visible !== false)).map(row => ({
    id: row.id,
    name: row.name,
    image: row.image ?? null,
    sortOrder: row.sort_order ?? null
  }));
}

function publicVariant(variant) {
  return {
    variantId: string(variant.variant_id),
    color: string(variant.color),
    size: string(variant.size),
    image: string(variant.image),
    price: jsonNum(variant.price),
    stock: jsonNum(variant.stock) ?? 0
  };
}

function publicProduct(row, reviews, category) {
  const { rating, count } = approvedReviewStats(reviews);
  return {
    id: row.id,
    name: row.name,
    category,
    price: row.price,
    originalPrice: row.original_price ?? null,
    image: row.image ?? null,
    stock: row.stock ?? 0,
    weight: row.weight ?? null,
    badge: row.badge ?? null,
    material: row.material ?? null,
    colors: strings(row.colors),
    sizes: strings(row.sizes),
    tags: strings(row.tags),
    uzumUrl: row.uzum_url ?? null,
    createdAt: row.created_at ?? null,
    variants: array(row.variants).filter(isRecord).map(publicVariant),
    rating,
    reviewCount: count
  };
}

function publicReview(row) {
  return {
    id: row.id,
    userName: row.user_name ?? null,
    rating: row.rating,
    comment: row.comment ?? null,
    images: strings(row.images),
    verified: row.verified === true,
    createdAt: row.created_at ?? null
  };
}

const MODULE_TEXT_FIELDS = new Map([
  ['hero', ['image', 'title', 'subtitle']],
  ['image_text', ['image', 'title', 'text']],
  ['features', []],
  ['gallery', []],
  ['image_sequence', []],
  ['video', ['title', 'url']],
  ['text', ['title', 'content']],
  ['comparison', ['title']],
  ['accordion', ['title']]
]);

function publicModule(module) {
  const fields = MODULE_TEXT_FIELDS.get(module.type);
  const result = { type: module.type };
  for (const field of fields) {
    if (typeof module[field] === 'string') result[field] = module[field];
  }
  if (module.type === 'features' || module.type === 'accordion') {
    result.items = array(module.items).filter(isRecord).map(item => ({
      title: string(item.title),
      ...(module.type === 'features'
        ? { icon: string(item.icon), description: string(item.description) }
        : { content: string(item.content) })
    }));
  }
  if (module.type === 'gallery' || module.type === 'image_sequence') {
    result.images = array(module.images)
      .filter(image => typeof image === 'string' || typeof image?.url === 'string')
      .map(image => typeof image === 'string' ? image : { url: image.url, caption: string(image.caption) });
  }
  if (module.type === 'comparison') {
    result.headers = strings(module.headers);
    result.rows = array(module.rows).filter(Array.isArray).map(strings);
  }
  return result;
}

function publicAPlus(raw) {
  let content = raw;
  if (typeof raw === 'string') {
    try {
      content = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(content?.modules)) return null;
  return {
    modules: content.modules.filter(module => MODULE_TEXT_FIELDS.has(module?.type)).map(publicModule)
  };
}

export async function readPublicCategories(supabase) {
  const { data, error } = await supabase.from('categories').select(CATEGORY_COLUMNS).or(VISIBLE);
  if (error) throw error;
  return { categories: publicCategories(data) };
}

export async function readPublicCatalog(supabase) {
  const { data, error } = await supabase.rpc('get_essential_data', { lightweight: true });
  if (error) throw error;
  if (!Array.isArray(data?.products) || !Array.isArray(data.categories) || !Array.isArray(data.reviews)) {
    throw new Error('Invalid catalog response');
  }

  const categories = publicCategories(data.categories);
  const categoryNames = new Set(categories.map(category => category.name));
  const reviewsByProduct = new Map();
  for (const review of data.reviews) {
    const reviews = reviewsByProduct.get(review.product_id);
    if (reviews) reviews.push(review);
    else reviewsByProduct.set(review.product_id, [review]);
  }
  const products = data.products
    .filter(product => product.visible !== false)
    .map(product => publicProduct(product, reviewsByProduct.get(product.id),
      categoryNames.has(product.category_name) ? product.category_name : null));
  return { products, categories };
}

async function selectVisibleProduct(supabase, id, columns, signal) {
  const query = supabase.from('products').select(columns).eq('id', id).or(VISIBLE);
  const { data, error } = await (signal ? query.abortSignal(signal) : query).maybeSingle();
  if (error) throw error;
  return data;
}

export async function readPublicProductVisibility(supabase, id, signal) {
  return Boolean(await selectVisibleProduct(supabase, id, 'id', signal));
}

export async function readPublicProduct(supabase, id) {
  const row = await selectVisibleProduct(supabase, id, PRODUCT_COLUMNS);
  if (!row) return null;

  const [reviews, category] = await Promise.all([
    supabase.from('reviews').select(REVIEW_COLUMNS).eq('product_id', id).eq('approved', true)
      .order('created_at', { ascending: false }),
    row.category_name
      ? supabase.from('categories').select('name').eq('name', row.category_name).or(VISIBLE).maybeSingle()
      : { data: null, error: null }
  ]);
  if (reviews.error) throw reviews.error;
  if (category.error) throw category.error;

  return {
    product: {
      ...publicProduct(row, reviews.data, category.data?.name ?? null),
      description: row.description ?? null,
      images: strings(row.images),
      aPlusContent: publicAPlus(row.a_plus_content),
      reviews: reviews.data.map(publicReview)
    }
  };
}
