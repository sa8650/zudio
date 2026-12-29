CREATE TABLE carts (
  id TEXT PRIMARY KEY,
  user_id TEXT UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE,
  coupon_code TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (user_id IS NOT NULL OR token_hash IS NOT NULL)
);

CREATE TABLE cart_items (
  cart_id TEXT NOT NULL REFERENCES carts (id) ON DELETE CASCADE,
  variant_id TEXT NOT NULL REFERENCES product_variants (id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  added_at INTEGER NOT NULL,
  PRIMARY KEY (cart_id, variant_id)
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  invoice_no TEXT NOT NULL UNIQUE,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  checkout_key TEXT NOT NULL UNIQUE,
  guest_access_hash TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'awaiting_payment', 'payment_verification', 'confirmed', 'processing', 'ready_to_ship', 'shipped', 'out_for_delivery', 'delivered', 'completed', 'cancelled', 'return_requested', 'returned', 'refunded')),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cod', 'bkash', 'nagad', 'rocket', 'bank')),
  payment_status TEXT NOT NULL CHECK (payment_status IN ('unpaid', 'awaiting_verification', 'partially_paid', 'paid', 'cod_due', 'refunded', 'failed')),
  advance_method TEXT NOT NULL DEFAULT '' CHECK (advance_method IN ('', 'bkash', 'nagad', 'rocket', 'bank')),
  advance_required_minor INTEGER NOT NULL DEFAULT 0 CHECK (advance_required_minor >= 0),
  subtotal_minor INTEGER NOT NULL CHECK (subtotal_minor >= 0),
  discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  delivery_fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_minor >= 0),
  vat_minor INTEGER NOT NULL DEFAULT 0 CHECK (vat_minor >= 0),
  total_minor INTEGER NOT NULL CHECK (total_minor >= 0),
  verified_paid_minor INTEGER NOT NULL DEFAULT 0 CHECK (verified_paid_minor >= 0),
  refunded_minor INTEGER NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0),
  coupon_id TEXT REFERENCES coupons (id) ON DELETE SET NULL,
  coupon_code TEXT NOT NULL DEFAULT '',
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT NOT NULL DEFAULT '',
  delivery_method TEXT NOT NULL CHECK (delivery_method IN ('courier', 'pickup')),
  delivery_zone TEXT NOT NULL DEFAULT '',
  service TEXT NOT NULL DEFAULT 'standard' CHECK (service IN ('standard', 'express', 'pickup')),
  address_line TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '',
  postal_code TEXT NOT NULL DEFAULT '',
  delivery_instructions TEXT NOT NULL DEFAULT '',
  order_notes TEXT NOT NULL DEFAULT '',
  stock_state TEXT NOT NULL DEFAULT 'reserved' CHECK (stock_state IN ('reserved', 'released')),
  cancel_reason TEXT NOT NULL DEFAULT '',
  cancelled_at INTEGER,
  placed_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_orders_user ON orders (user_id, placed_at DESC);
CREATE INDEX idx_orders_status ON orders (status, placed_at DESC);
CREATE INDEX idx_orders_payment ON orders (payment_status, placed_at DESC);
CREATE INDEX idx_orders_placed ON orders (placed_at);
CREATE INDEX idx_orders_phone ON orders (customer_phone);

CREATE TABLE order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE RESTRICT,
  variant_id TEXT NOT NULL REFERENCES product_variants (id) ON DELETE RESTRICT,
  product_name TEXT NOT NULL,
  product_slug TEXT NOT NULL,
  variant_label TEXT NOT NULL DEFAULT '',
  sku TEXT NOT NULL,
  condition TEXT NOT NULL CHECK (condition IN ('new', 'used')),
  used_grade TEXT NOT NULL DEFAULT '',
  image_key TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  returned_quantity INTEGER NOT NULL DEFAULT 0 CHECK (returned_quantity >= 0),
  unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor >= 0),
  compare_at_minor INTEGER,
  discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  line_total_minor INTEGER NOT NULL CHECK (line_total_minor >= 0),
  warranty_months INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_order_items_order ON order_items (order_id);
CREATE INDEX idx_order_items_product ON order_items (product_id);
CREATE INDEX idx_order_items_variant ON order_items (variant_id);

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('advance', 'balance', 'cod_collection', 'refund')),
  method TEXT NOT NULL CHECK (method IN ('cod', 'bkash', 'nagad', 'rocket', 'bank')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  reference TEXT NOT NULL DEFAULT '',
  sender_number TEXT NOT NULL DEFAULT '',
  proof_asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('submitted', 'verified', 'rejected', 'refunded')),
  note TEXT NOT NULL DEFAULT '',
  submitted_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  decided_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  submitted_at INTEGER NOT NULL,
  decided_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_payments_order ON payments (order_id, created_at);
CREATE UNIQUE INDEX idx_payments_reference ON payments (method, reference) WHERE reference <> '' AND status IN ('submitted', 'verified');

CREATE TABLE shipments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders (id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('courier', 'pickup')),
  courier_id TEXT NOT NULL DEFAULT '',
  courier_name TEXT NOT NULL DEFAULT '',
  consignment_no TEXT NOT NULL DEFAULT '',
  tracking_url TEXT NOT NULL DEFAULT '',
  shipment_date INTEGER,
  delivery_fee_minor INTEGER NOT NULL DEFAULT 0,
  delivery_state TEXT NOT NULL DEFAULT 'pending' CHECK (delivery_state IN ('pending', 'packed', 'shipped', 'in_transit', 'out_for_delivery', 'delivered', 'failed_attempt', 'returned_to_store')),
  delivered_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_shipments_consignment ON shipments (consignment_no);

CREATE TABLE order_events (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('customer', 'staff', 'system')),
  actor_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('status', 'payment', 'delivery', 'refund', 'return', 'cancel', 'note', 'edit', 'email')),
  from_status TEXT NOT NULL DEFAULT '',
  to_status TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  visible_to_customer INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_order_events_order ON order_events (order_id, created_at);

CREATE TABLE return_requests (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('requested', 'approved', 'received', 'refunded', 'rejected')),
  refund_minor INTEGER NOT NULL DEFAULT 0 CHECK (refund_minor >= 0),
  evidence_asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  requested_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  decided_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  restock INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_returns_order ON return_requests (order_id);
CREATE INDEX idx_returns_status ON return_requests (status, created_at DESC);

CREATE TABLE coupons (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('fixed', 'percent')),
  value INTEGER NOT NULL CHECK (value > 0),
  min_subtotal_minor INTEGER NOT NULL DEFAULT 0 CHECK (min_subtotal_minor >= 0),
  max_discount_minor INTEGER CHECK (max_discount_minor IS NULL OR max_discount_minor > 0),
  scope TEXT NOT NULL DEFAULT 'all' CHECK (scope IN ('all', 'category', 'product')),
  scope_id TEXT NOT NULL DEFAULT '',
  starts_at INTEGER,
  ends_at INTEGER,
  usage_limit INTEGER CHECK (usage_limit IS NULL OR usage_limit > 0),
  per_customer_limit INTEGER CHECK (per_customer_limit IS NULL OR per_customer_limit > 0),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (kind = 'fixed' OR value <= 100),
  CHECK (usage_limit IS NULL OR used_count <= usage_limit)
);

CREATE TABLE coupon_redemptions (
  id TEXT PRIMARY KEY,
  coupon_id TEXT NOT NULL REFERENCES coupons (id) ON DELETE RESTRICT,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders (id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  customer_phone TEXT NOT NULL,
  discount_minor INTEGER NOT NULL CHECK (discount_minor >= 0),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_redemptions_coupon ON coupon_redemptions (coupon_id, customer_phone);

CREATE TABLE support_tickets (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  order_id TEXT REFERENCES orders (id) ON DELETE SET NULL,
  source TEXT NOT NULL CHECK (source IN ('contact', 'order', 'account')),
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'awaiting_customer', 'closed')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_tickets_status ON support_tickets (status, updated_at DESC);
CREATE INDEX idx_tickets_user ON support_tickets (user_id, updated_at DESC);

CREATE TABLE support_messages (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES support_tickets (id) ON DELETE CASCADE,
  author TEXT NOT NULL CHECK (author IN ('customer', 'staff')),
  author_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_support_messages_ticket ON support_messages (ticket_id, created_at);
