CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES categories (id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_categories_parent ON categories (parent_id, position);

CREATE TABLE brands (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  logo_asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  is_featured INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE spec_definitions (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  value_type TEXT NOT NULL DEFAULT 'text' CHECK (value_type IN ('text', 'number', 'choice')),
  choices TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(choices)),
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE category_specs (
  category_id TEXT NOT NULL REFERENCES categories (id) ON DELETE CASCADE,
  spec_key TEXT NOT NULL REFERENCES spec_definitions (key) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  is_filterable INTEGER NOT NULL DEFAULT 0,
  is_comparable INTEGER NOT NULL DEFAULT 0,
  is_required INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (category_id, spec_key)
);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES categories (id) ON DELETE RESTRICT,
  brand_id TEXT REFERENCES brands (id) ON DELETE SET NULL,
  model TEXT NOT NULL DEFAULT '',
  condition TEXT NOT NULL CHECK (condition IN ('new', 'used')),
  used_grade TEXT NOT NULL DEFAULT '' CHECK (used_grade IN ('', 'like_new', 'good', 'fair')),
  battery_health INTEGER CHECK (battery_health IS NULL OR (battery_health BETWEEN 0 AND 100)),
  physical_condition TEXT NOT NULL DEFAULT '',
  defects TEXT NOT NULL DEFAULT '',
  repair_history TEXT NOT NULL DEFAULT '',
  has_original_box INTEGER NOT NULL DEFAULT 0,
  included_accessories TEXT NOT NULL DEFAULT '',
  compatibility TEXT NOT NULL DEFAULT '',
  condition_notes TEXT NOT NULL DEFAULT '',
  warranty_months INTEGER NOT NULL DEFAULT 0 CHECK (warranty_months BETWEEN 0 AND 120),
  summary TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'hidden')),
  is_featured INTEGER NOT NULL DEFAULT 0,
  is_new_arrival INTEGER NOT NULL DEFAULT 0,
  is_best_seller INTEGER NOT NULL DEFAULT 0,
  badge TEXT NOT NULL DEFAULT '',
  primary_image_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  seo_title TEXT NOT NULL DEFAULT '',
  seo_description TEXT NOT NULL DEFAULT '',
  published_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (condition = 'new' OR used_grade <> '')
);
CREATE INDEX idx_products_category ON products (category_id, status);
CREATE INDEX idx_products_status ON products (status, published_at DESC);
CREATE INDEX idx_products_brand ON products (brand_id, status);
CREATE INDEX idx_products_flags ON products (status, is_featured, is_best_seller);

CREATE TABLE product_specs (
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  spec_key TEXT NOT NULL REFERENCES spec_definitions (key) ON DELETE CASCADE,
  value_text TEXT NOT NULL DEFAULT '',
  value_num REAL,
  PRIMARY KEY (product_id, spec_key)
);
CREATE INDEX idx_product_specs_key ON product_specs (spec_key, value_text);

CREATE TABLE product_images (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES media_assets (id) ON DELETE RESTRICT,
  alt_text TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_product_images_product ON product_images (product_id, position);

CREATE TABLE product_variants (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  sku TEXT NOT NULL UNIQUE COLLATE NOCASE,
  barcode TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  storage TEXT NOT NULL DEFAULT '',
  ram TEXT NOT NULL DEFAULT '',
  price_minor INTEGER NOT NULL CHECK (price_minor >= 0),
  compare_at_minor INTEGER CHECK (compare_at_minor IS NULL OR compare_at_minor >= 0),
  sale_price_minor INTEGER CHECK (sale_price_minor IS NULL OR sale_price_minor >= 0),
  sale_starts_at INTEGER,
  sale_ends_at INTEGER,
  stock_qty INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  low_stock_threshold INTEGER NOT NULL DEFAULT 2 CHECK (low_stock_threshold >= 0),
  is_active INTEGER NOT NULL DEFAULT 1,
  image_asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_variants_product ON product_variants (product_id, position);
CREATE INDEX idx_variants_stock ON product_variants (stock_qty, is_active);

CREATE TABLE inventory_movements (
  id TEXT PRIMARY KEY,
  variant_id TEXT NOT NULL REFERENCES product_variants (id) ON DELETE CASCADE,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('manual', 'order', 'cancel', 'return', 'stocktake')),
  order_id TEXT,
  actor_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT '',
  stock_after INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_inventory_variant ON inventory_movements (variant_id, created_at DESC);
CREATE INDEX idx_inventory_order ON inventory_movements (order_id);

CREATE TABLE promotions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  percent_off INTEGER NOT NULL CHECK (percent_off BETWEEN 1 AND 90),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (ends_at > starts_at)
);

CREATE TABLE promotion_products (
  promotion_id TEXT NOT NULL REFERENCES promotions (id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  PRIMARY KEY (promotion_id, product_id)
);
CREATE INDEX idx_promotion_products_product ON promotion_products (product_id);

CREATE TABLE homepage_banners (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  cta_label TEXT NOT NULL DEFAULT '',
  link_url TEXT NOT NULL DEFAULT '',
  image_asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  placement TEXT NOT NULL DEFAULT 'hero' CHECK (placement IN ('hero', 'promo', 'category')),
  position INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  starts_at INTEGER,
  ends_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_banners_placement ON homepage_banners (placement, is_active, position);

CREATE TABLE homepage_sections (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0,
  config TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(config)),
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_homepage_sections_position ON homepage_sections (position);

CREATE TABLE content_pages (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  seo_description TEXT NOT NULL DEFAULT '',
  is_published INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE faqs (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_faqs_position ON faqs (is_published, position);

CREATE TABLE notices (
  id TEXT PRIMARY KEY,
  message TEXT NOT NULL,
  link_url TEXT NOT NULL DEFAULT '',
  tone TEXT NOT NULL DEFAULT 'info' CHECK (tone IN ('info', 'success', 'warning')),
  starts_at INTEGER,
  ends_at INTEGER,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE newsletter_subscribers (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE wishlist_items (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, product_id)
);

CREATE TABLE reviews (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  order_id TEXT NOT NULL,
  order_item_id TEXT NOT NULL UNIQUE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  moderation_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_reviews_product ON reviews (product_id, status, created_at DESC);
CREATE INDEX idx_reviews_user ON reviews (user_id, created_at DESC);
CREATE INDEX idx_reviews_status ON reviews (status, created_at DESC);

CREATE TABLE review_images (
  review_id TEXT NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES media_assets (id) ON DELETE RESTRICT,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (review_id, asset_id)
);
