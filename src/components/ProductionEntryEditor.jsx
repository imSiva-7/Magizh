"use client";

import { useEffect, useId, useRef, useState } from "react";
import { formatDateForDisplay } from "@/lib/india-date.mjs";
import { QUANTITY_LIMIT } from "@/lib/record-limits.mjs";
import styles from "@/css/production.module.css";

const fields = [
  ["milk_quantity", "Milk (L)", QUANTITY_LIMIT],
  ["fat_percentage", "Fat (%)", 7],
  ["snf_percentage", "SNF (%)", 12],
  ["curd_quantity", "Curd (kg)", QUANTITY_LIMIT],
  ["cream_quantity", "Cream (kg)", QUANTITY_LIMIT],
  ["soft_paneer_quantity", "Soft paneer (kg)", QUANTITY_LIMIT],
  ["premium_paneer_quantity", "Premium paneer (kg)", QUANTITY_LIMIT],
  ["butter_quantity", "Butter (kg)", QUANTITY_LIMIT],
  ["ghee_quantity", "Ghee (L)", QUANTITY_LIMIT],
];

export default function ProductionEntryEditor({ entry, onClose, onSaved }) {
  const dialogRef = useRef(null);
  const pending = useRef(false);
  const titleId = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  async function save(event) {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData(event.currentTarget);
    const quantities = Object.fromEntries(fields.map(([key]) => [key, form.get(key)]));
    pending.current = true;
    setSaving(true);
    setError("");

    let updated;
    try {
      const response = await fetch(`/api/production?id=${encodeURIComponent(entry._id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...quantities,
          affectStockValue: form.has("affectStockValue"),
          expectedUpdatedAt: entry.updatedAt ?? null,
        }),
      });
      updated = await response.json();
      if (!response.ok) throw new Error(updated.error || "Could not update production entry");
    } catch (cause) {
      setError(cause.message);
      return;
    } finally {
      pending.current = false;
      setSaving(false);
    }
    onSaved(updated);
  }

  return (
    <dialog
      ref={dialogRef}
      className={styles.editDialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!pending.current) onClose();
      }}
    >
      <form data-entry-form onSubmit={save}>
        <h2 id={titleId}>Edit production entry</h2>
        <p>{entry.batch} · {formatDateForDisplay(entry.date)}</p>
        <fieldset disabled={saving} className={styles.editFields} aria-label="Production values">
          {fields.map(([key, label, max]) => (
            <label key={key} className={styles.inputGroup}>
              {label}
              <input name={key} type="number" min="0" max={max} step="0.01" defaultValue={entry[key] ?? ""} />
            </label>
          ))}
          <label className={styles.editStock}>
            <input type="checkbox" name="affectStockValue" defaultChecked={entry.affectStockValue === true} />
            Affect Stock Value
          </label>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className={styles.formActions}>
          <button data-button="secondary" type="button" disabled={saving} onClick={onClose}>Cancel</button>
          <button data-button="primary" type="submit" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>
        </div>
      </form>
    </dialog>
  );
}
