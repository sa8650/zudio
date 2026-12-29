/** Business rules shared by the server and the storefront. Values are stored as they appear here. */

export const MAIN_CATEGORY_SLUGS = ["smartphones", "laptops", "gadgets", "phone-accessories", "laptop-accessories"] as const;
export const MAX_LINE_QUANTITY = 20;
export const MAX_PAGE_SIZE = 48;

export const CONDITIONS = ["new", "used"] as const;
export type Condition = (typeof CONDITIONS)[number];
export const CONDITION_LABEL: Record<Condition, string> = { new: "New", used: "Used" };

export const USED_GRADES = ["like_new", "good", "fair"] as const;
export type UsedGrade = (typeof USED_GRADES)[number];
export const USED_GRADE_LABEL: Record<UsedGrade, string> = {
  like_new: "Like new",
  good: "Good",
  fair: "Fair",
};
export const USED_GRADE_DESCRIPTION: Record<UsedGrade, string> = {
  like_new: "Almost no visible wear. Works exactly like new.",
  good: "Light wear, such as small marks on the frame. Fully working.",
  fair: "Visible wear or a cosmetic defect. Fully working, priced lower.",
};

export const PRODUCT_STATUSES = ["draft", "published", "hidden"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const PAYMENT_METHODS = ["cod", "bkash", "nagad", "rocket", "bank"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  cod: "Cash on delivery",
  bkash: "bKash",
  nagad: "Nagad",
  rocket: "Rocket",
  bank: "Bank transfer",
};
export const MOBILE_PAYMENT_METHODS = ["bkash", "nagad", "rocket"] as const;

export const PAYMENT_STATUSES = ["unpaid", "awaiting_verification", "partially_paid", "paid", "cod_due", "refunded", "failed"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  unpaid: "Unpaid",
  awaiting_verification: "Awaiting verification",
  partially_paid: "Partially paid",
  paid: "Paid",
  cod_due: "Cash due on delivery",
  refunded: "Refunded",
  failed: "Failed",
};

export const ORDER_STATUSES = [
  "pending", "awaiting_payment", "payment_verification", "confirmed", "processing", "ready_to_ship",
  "shipped", "out_for_delivery", "delivered", "completed", "cancelled", "return_requested", "returned", "refunded",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  pending: "Pending",
  awaiting_payment: "Awaiting payment",
  payment_verification: "Payment verification",
  confirmed: "Confirmed",
  processing: "Processing",
  ready_to_ship: "Ready to ship",
  shipped: "Shipped",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  completed: "Completed",
  cancelled: "Cancelled",
  return_requested: "Return requested",
  returned: "Returned",
  refunded: "Refunded",
};

/** Staff may move an order only along these edges. Payment and return actions move it on their own. */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending: ["confirmed"],
  awaiting_payment: ["payment_verification", "confirmed"],
  payment_verification: ["confirmed", "awaiting_payment"],
  confirmed: ["processing", "ready_to_ship"],
  processing: ["ready_to_ship"],
  ready_to_ship: ["shipped"],
  shipped: ["out_for_delivery", "delivered"],
  out_for_delivery: ["delivered"],
  delivered: ["completed", "return_requested"],
  completed: ["return_requested"],
  return_requested: ["returned", "completed"],
  returned: ["refunded"],
  refunded: [],
  cancelled: [],
};

/** Orders that have not left the shop yet. Stock is held for these, and they can be cancelled. */
export const PRE_DISPATCH: OrderStatus[] = ["pending", "awaiting_payment", "payment_verification", "confirmed", "processing", "ready_to_ship"];
export const OPEN_STATUSES: OrderStatus[] = [...PRE_DISPATCH, "shipped", "out_for_delivery", "delivered"];
export const DELIVERED_STATUSES: OrderStatus[] = ["delivered", "completed", "return_requested", "returned", "refunded"];
export const RETURNABLE_STATUSES: OrderStatus[] = ["delivered", "completed"];

export const DELIVERY_STATES = ["pending", "packed", "shipped", "in_transit", "out_for_delivery", "delivered", "failed_attempt", "returned_to_store"] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];
export const DELIVERY_STATE_LABEL: Record<DeliveryState, string> = {
  pending: "Not dispatched",
  packed: "Packed",
  shipped: "Handed to courier",
  in_transit: "In transit",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  failed_attempt: "Delivery attempt failed",
  returned_to_store: "Returned to shop",
};

export const RETURN_STATUSES = ["requested", "approved", "received", "refunded", "rejected"] as const;
export const RETURN_REASONS = ["Defective or not working", "Not as described", "Changed my mind", "Wrong item received", "Damaged on arrival", "Other"] as const;
export const CUSTOMER_CANCEL_REASONS = ["Ordered by mistake", "Found a better price", "Delivery is too slow", "Other"] as const;
export const STAFF_CANCEL_REASONS = ["Out of stock", "Payment not received", "Customer request", "Address could not be verified", "Other"] as const;

export const SUPPORT_SUBJECTS = ["Product question", "Order help", "Warranty claim", "Return or refund", "Delivery", "Other"] as const;

export const PERMISSIONS = [
  "catalog.manage", "orders.view", "orders.manage", "payments.verify", "refunds.manage", "delivery.manage",
  "marketing.manage", "content.manage", "support.manage", "reviews.moderate", "customers.view", "reports.view",
  "settings.site", "settings.shop", "staff.manage", "audit.view", "system.view",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** `*` is the owner. Staff without a role have no console access at all. */
export function hasPermission(granted: string[] | null | undefined, needed: string): boolean {
  if (!granted?.length) return false;
  return granted.includes("*") || granted.includes(needed);
}

export const PRIVATE_PATH = /^\/(account|cart|checkout|orders|track-order|login|register|verify-email|forgot-password|reset-password|console|setup|compare)(\/|$)/;

/** Money is stored in paisa (1/100 taka). */
export function formatMoney(minor: number, opts: { symbol?: string; decimals?: number } = {}): string {
  const symbol = opts.symbol ?? "৳";
  const decimals = opts.decimals ?? 0;
  const value = minor / 100;
  const body = new Intl.NumberFormat("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
  return `${symbol}${body}`;
}

export const CONDITION_ORDER = ["new", "used"] as const;
