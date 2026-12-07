/** Human text for a quota in GB from the environment ("5 GB", "không giới hạn"). */
export function quotaText(gb: number, lang: "vi" | "en" = "vi"): string {
  if (!gb) return lang === "vi" ? "không giới hạn" : "unlimited";
  const v = Number.isInteger(gb) ? String(gb) : gb.toFixed(1);
  return `${v} GB`;
}
