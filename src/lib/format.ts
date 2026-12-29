/** Money is stored in paisa (minor units). Shop settings decide decimals; BDT is the only currency. */
export function money(minor: number | null | undefined, decimals = 0): string {
  if (minor === null || minor === undefined) return "";
  const value = minor / 100;
  return `৳${value.toLocaleString("en-BD", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

/** Delivery zone fees come from settings in whole taka, not paisa. */
export function taka(value: number | null | undefined): string {
  if (value === null || value === undefined) return "";
  return `৳${value.toLocaleString("en-BD")}`;
}

export function dateTime(ms: number | null | undefined): string {
  if (!ms) return "";
  return new Date(ms).toLocaleString("en-BD", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export function dateOnly(ms: number | null | undefined): string {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString("en-BD", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", year: "numeric" });
}

export const CONDITION_LABEL: Record<string, string> = { new: "New", used: "Used" };
export const GRADE_LABEL: Record<string, string> = { like_new: "Used · Like new", good: "Used · Good", fair: "Used · Fair" };

export function conditionText(condition: string, grade?: string | null): string {
  if (condition === "used") return (grade && GRADE_LABEL[grade]) || "Used";
  return "New";
}
