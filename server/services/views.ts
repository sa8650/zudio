import { DELIVERY_STATE_LABEL, ORDER_STATUS_LABEL, ORDER_TRANSITIONS, PAYMENT_LABEL, PAYMENT_STATUS_LABEL, USED_GRADE_LABEL, type DeliveryState, type OrderStatus, type PaymentMethod, type PaymentStatus } from "../../shared/domain";
import type { ShopSettings } from "../../shared/settings";
import type { Db } from "../lib/db";
import { mediaUrl } from "../lib/media";
import type { OrderRow } from "./orders";

const money = (n: number) => n;

interface ItemRow { id: string; product_name: string; product_slug: string; variant_label: string; sku: string; condition: string; used_grade: string; image_key: string; quantity: number; returned_quantity: number; unit_price_minor: number; compare_at_minor: number | null; discount_minor: number; line_total_minor: number; warranty_months: number }

/** Builds the order as one audience may see it. Customers never receive internal notes, proofs or the full payment ledger. */
export async function orderView(db: Db, order: OrderRow, audience: "customer" | "staff", shop: ShopSettings) {
  const staff = audience === "staff";
  const [items, shipment, events, payments, returns] = await Promise.all([
    db.all<ItemRow>("SELECT * FROM order_items WHERE order_id = ? ORDER BY created_at, id", order.id),
    db.one<{ method: string; courier_id: string; courier_name: string; consignment_no: string; tracking_url: string; shipment_date: number | null; delivery_state: DeliveryState; delivered_at: number | null }>(
      "SELECT method, courier_id, courier_name, consignment_no, tracking_url, shipment_date, delivery_state, delivered_at FROM shipments WHERE order_id = ?", order.id),
    db.all<{ id: string; actor_type: string; kind: string; from_status: string; to_status: string; title: string; note: string; visible_to_customer: number; created_at: number }>(
      `SELECT id, actor_type, kind, from_status, to_status, title, note, visible_to_customer, created_at FROM order_events WHERE order_id = ? ${staff ? "" : "AND visible_to_customer = 1"} ORDER BY created_at, id`, order.id),
    staff ? db.all<{ id: string; kind: string; method: string; amount_minor: number; reference: string; sender_number: string; status: string; note: string; proof_asset_id: string | null; submitted_at: number; decided_at: number | null; object_key: string | null }>(
      "SELECT p.id, p.kind, p.method, p.amount_minor, p.reference, p.sender_number, p.status, p.note, p.proof_asset_id, p.submitted_at, p.decided_at, m.object_key FROM payments p LEFT JOIN media_assets m ON m.id = p.proof_asset_id WHERE p.order_id = ? ORDER BY p.created_at", order.id) : Promise.resolve([]),
    db.all<{ id: string; reason: string; details: string; status: string; refund_minor: number; created_at: number; updated_at: number }>(
      "SELECT id, reason, details, status, refund_minor, created_at, updated_at FROM return_requests WHERE order_id = ? ORDER BY created_at", order.id),
  ]);
  const due = Math.max(0, order.total_minor - order.verified_paid_minor);
  const advanceDue = Math.max(0, order.advance_required_minor - order.verified_paid_minor);
  const methods = shop.payments;
  const instructionsFor = (m: PaymentMethod) => {
    if (m === "cod") return { method: "cod", label: PAYMENT_LABEL.cod, instructions: methods.cod.instructions, number: "", accountType: "" };
    if (m === "bank") return { method: "bank", label: PAYMENT_LABEL.bank, instructions: methods.bank.instructions, number: methods.bank.accountNumber, accountType: "", bankName: methods.bank.bankName, accountName: methods.bank.accountName, branch: methods.bank.branch };
    return { method: m, label: PAYMENT_LABEL[m], instructions: methods[m].instructions, number: methods[m].number, accountType: methods[m].accountType, accountName: "", bankName: "", branch: "" };
  };
  const payable = order.advance_method && order.advance_method !== "cod" ? (order.advance_method as PaymentMethod) : order.payment_method;
  const showInstructions = !["cancelled", "refunded"].includes(order.status) && (advanceDue > 0 || (order.payment_method !== "cod" && due > 0));

  return {
    orderNo: order.order_no,
    invoiceNo: order.invoice_no,
    status: order.status,
    statusLabel: ORDER_STATUS_LABEL[order.status as OrderStatus],
    placedAt: order.placed_at,
    cancelReason: order.cancel_reason,
    totals: {
      subtotal: money(order.subtotal_minor), discount: order.discount_minor, deliveryFee: order.delivery_fee_minor, vat: order.vat_minor, total: order.total_minor,
      verifiedPaid: order.verified_paid_minor, refunded: order.refunded_minor, due, advanceRequired: order.advance_required_minor, advanceDue,
    },
    payment: {
      method: order.payment_method, methodLabel: PAYMENT_LABEL[order.payment_method], status: order.payment_status as PaymentStatus,
      statusLabel: PAYMENT_STATUS_LABEL[order.payment_status as PaymentStatus], advanceMethod: order.advance_method,
      instructions: showInstructions ? instructionsFor(payable) : null,
      ...(staff ? { payments: payments.map((p) => ({ id: p.id, kind: p.kind, method: p.method, methodLabel: PAYMENT_LABEL[p.method as PaymentMethod], amount: p.amount_minor, reference: p.reference, senderNumber: p.sender_number, status: p.status, note: p.note, submittedAt: p.submitted_at, decidedAt: p.decided_at, proofId: p.proof_asset_id, hasProof: Boolean(p.object_key) })) } : {}),
    },
    customer: { name: order.customer_name, phone: order.customer_phone, email: order.customer_email },
    delivery: {
      method: order.delivery_method, zone: order.delivery_zone, service: order.service,
      address: order.delivery_method === "pickup" ? shop.delivery.pickupAddress : order.address_line,
      district: order.district, area: order.area, postalCode: order.postal_code, instructions: order.delivery_instructions,
      notes: order.order_notes,
    },
    shipment: shipment ? {
      method: shipment.method, courierName: shipment.courier_name, consignmentNo: shipment.consignment_no, trackingUrl: shipment.tracking_url,
      state: shipment.delivery_state, stateLabel: DELIVERY_STATE_LABEL[shipment.delivery_state], shipmentDate: shipment.shipment_date, deliveredAt: shipment.delivered_at,
      ...(staff ? { courierId: shipment.courier_id } : {}),
    } : null,
    items: items.map((i) => ({
      id: i.id, productName: i.product_name, productSlug: i.product_slug, variantLabel: i.variant_label, sku: i.sku,
      condition: i.condition, usedGrade: i.used_grade, usedGradeLabel: i.used_grade ? USED_GRADE_LABEL[i.used_grade as keyof typeof USED_GRADE_LABEL] : null,
      quantity: i.quantity, returnedQuantity: i.returned_quantity, unitPrice: i.unit_price_minor, compareAt: i.compare_at_minor, discount: i.discount_minor,
      lineTotal: i.line_total_minor, warrantyMonths: i.warranty_months, imageUrl: mediaUrl(i.image_key || null),
    })),
    events: events.filter((e) => staff || e.visible_to_customer).map((e) => ({ id: e.id, kind: e.kind, actor: e.actor_type, title: e.title, note: e.note, toStatus: e.to_status, createdAt: e.created_at })),
    returns: returns.map((r) => ({ id: r.id, reason: r.reason, details: r.details, status: r.status, refund: r.refund_minor, createdAt: r.created_at, updatedAt: r.updated_at })),
    actions: {
      nextStatuses: staff ? ORDER_TRANSITIONS[order.status as OrderStatus] : [],
    },
  };
}
