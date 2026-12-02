import styles from "./CategoryBadge.module.css";

const tones = {
  gender: { male: "blue", female: "rose", other: "neutral" },
  supplier: { society: "blue", milkman: "green", farmer: "amber", other: "neutral" },
  supplierRole: { head: "blue", child: "amber", "head supplier": "blue", "child supplier": "amber" },
  customer: { distributor: "blue", wholesale: "green", retail: "amber", restaurant: "purple", other: "neutral" },
};

export default function CategoryBadge({ kind, value, fallback = "Other", textOnly = false }) {
  const label = String(value || "").trim() || fallback;
  const tone = tones[kind]?.[label.toLowerCase()] || "neutral";
  return (
    <span
      className={`${styles[tone]} ${textOnly ? styles.label : styles.badge}`}
      data-category-badge={textOnly ? undefined : kind}
      data-category-label={textOnly ? kind : undefined}
    >
      {label}
    </span>
  );
}
