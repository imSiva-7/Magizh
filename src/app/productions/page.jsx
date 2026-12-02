"use client";
import { QUANTITY_LIMIT, QUANTITY_LIMIT_MESSAGE } from "@/lib/record-limits.mjs";
import CalendarInput from "@/components/CalendarInput";
import ProductionEntryEditor from "@/components/ProductionEntryEditor";
import ConfirmDeleteButton from "@/components/ConfirmDeleteButton";
import { startDeleteToast } from "@/lib/delete-toast";
import { useUndoDelete } from "@/lib/use-undo-delete";
import DataSkeleton from "@/components/DataSkeleton";
import { formatDateForDisplay } from "@/lib/india-date.mjs";

import PageHeading from "@/components/PageHeading";

import { ToastContainer, toast } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { useRouter } from "next/navigation";
import { useEffect, useState, useCallback, useRef } from "react";
import { useSession } from "next-auth/react";
import styles from "@/css/production.module.css";
import { getTodayDate } from "@/utils/dateUtils.js";

const LoadingSpinner = () => <DataSkeleton label="Loading production records..." />;

const ProductionFormInput = ({
  label,
  value,
  onChange,
  placeholder,
  min,
  max,
  step,
  suffix,
  type = "number",
  required = false,
}) => (
  <div className={styles.inputGroup}>
    <label>
      {label} {suffix && `(${suffix})`}
    </label>
    <input
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={styles.input}
      min={min}
      max={max}
      step={step || "0.01"}
      required={required}
    />
  </div>
);

const ProductionTableRow = ({ entry, onEdit, onDelete, isAdmin, confirmingDelete, onCancelDelete }) => {
  const formatValue = (value, minimumFractionDigits = 0) => {
    if (value === null || value === undefined || value === "" || value === 0)
      return "-";
    return new Intl.NumberFormat("en-IN", {
      maximumFractionDigits: 2,
      minimumFractionDigits,
    }).format(value);
  };

  return (
    <tr>
      <td>
        {formatDateForDisplay(entry.date)}
      </td>
      <td className={styles.batchCell}>{entry.batch}</td>
      <td>{formatValue(entry.milk_quantity)}</td>
      <td>{formatValue(entry.fat_percentage, 2)}</td>
      <td>{formatValue(entry.snf_percentage, 2)}</td>
      <td>{formatValue(entry.curd_quantity)}</td>
      <td>{formatValue(entry.cream_quantity)}</td>
      <td>{formatValue(entry.soft_paneer_quantity)}</td>
      <td>{formatValue(entry.premium_paneer_quantity)}</td>
      <td>{formatValue(entry.butter_quantity)}</td>
      <td>{formatValue(entry.ghee_quantity)}</td>
      {isAdmin && (
        <td>
          <button type="button" data-button="table-text" onClick={() => onEdit(entry)}>Edit</button>
          <ConfirmDeleteButton
            confirming={confirmingDelete}
            onCancel={onCancelDelete}
            data-button="danger"
            onClick={() => onDelete(entry._id)}
            className={styles.deleteBtn}
            title={"Delete entry"}
          />
        </td>
      )}
    </tr>
  );
};

export default function ProductionPage() {
  const router = useRouter();
  const { data: session } = useSession();
  const isAdmin = session?.user?.role === "admin";

  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [entries, setEntries] = useState([]);
  const [editingEntry, setEditingEntry] = useState(null);
  const { pendingIds, scheduleDelete } = useUndoDelete();
  const visibleEntries = entries.filter((entry) => !pendingIds.has(entry._id));
  const [confirmingDeleteId, setConfirmingDeleteId] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [dateStr, setDateStr] = useState(getTodayDate());
  const [batchNo, setBatchNo] = useState("");

  const initialFormState = {
    milk_quantity: "",
    fat_percentage: "",
    snf_percentage: "",
    curd_quantity: "",
    premium_paneer_quantity: "",
    soft_paneer_quantity: "",
    butter_quantity: "",
    cream_quantity: "",
    ghee_quantity: "",
    affectStockValue: false,
  };

  const [formData, setFormData] = useState(initialFormState);
  const lastSubmitTime = useRef(0);

  // ========== EFFECTS ==========
  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!dateStr) return;
    const [day, month, year] = formatDateForDisplay(dateStr).split("/");
    setBatchNo(`B${day}${month}${year}`);
  }, [dateStr]);

  // ========== DATA FETCHING ==========
  const fetchEntries = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/production");
      if (!response.ok) throw new Error("Failed to fetch");
      const data = await response.json();
      setEntries(data);
    } catch (error) {
      console.error(error);
      toast.error("Failed to load history");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    fetchEntries();
  }, [fetchEntries]);

  // ========== FORM HANDLERS ==========
  const handleInputChange = (field, value) => {
    if (value === "" || /^\d*\.?\d*$/.test(value)) {
      setFormData((prev) => ({ ...prev, [field]: value }));
    }
  };

  const parseDecimal = (value, decimalPlaces = 2) => {
    if (!value) return null;
    const num = parseFloat(value);
    return isNaN(num) ? null : parseFloat(num.toFixed(decimalPlaces));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    e.stopPropagation();

    const now = Date.now();
    if (isSubmitting || now - lastSubmitTime.current < 2000) return;

    if (Object.entries(formData).some(([field, value]) => field.endsWith("_quantity") && Number(value) > QUANTITY_LIMIT)) {
      toast.error(QUANTITY_LIMIT_MESSAGE);
      return;
    }

    if (!batchNo) {
      toast.error("Batch number missing");
      return;
    }

    setIsSubmitting(true);
    lastSubmitTime.current = now;

    const payload = {
      date: dateStr,
      batch: batchNo,
      milk_quantity: parseDecimal(formData.milk_quantity, 2),
      fat_percentage: parseDecimal(formData.fat_percentage, 2),
      snf_percentage: parseDecimal(formData.snf_percentage, 2),
      curd_quantity: parseDecimal(formData.curd_quantity),
      premium_paneer_quantity: parseDecimal(formData.premium_paneer_quantity),
      soft_paneer_quantity: parseDecimal(formData.soft_paneer_quantity),
      butter_quantity: parseDecimal(formData.butter_quantity),
      cream_quantity: parseDecimal(formData.cream_quantity),
      ghee_quantity: parseDecimal(formData.ghee_quantity),
      affectStockValue: formData.affectStockValue,
      actionDoneBy: session?.user?.email,
    };

    try {
      const response = await fetch("/api/production", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (response.ok) {
        toast.success("Entry saved successfully");
        setFormData(initialFormState);
        fetchEntries();
      } else {
        toast.error(data.error || "Submission failed");
      }
    } catch (error) {
      toast.error("Network error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id) => {
    if (confirmingDeleteId !== id) {
      setConfirmingDeleteId(id);
      return;
    }
    setConfirmingDeleteId(null);
    scheduleDelete(id, "Production entry", async () => {
      const notification = startDeleteToast("Deleting entry…");
      try {
        const response = await fetch(`/api/production?id=${id}`, {
          method: "DELETE",
        });
        if (!response.ok) throw new Error("Delete failed");
        setEntries((prev) => prev.filter((item) => item._id !== id));
        notification.success("Entry deleted");
      } catch {
        notification.error("Error deleting entry");
      }
    });
  };

  const resetForm = () => {
    setFormData(initialFormState);
  };

  const navigateToHistory = () => {
    router.push("/productions/history");
  };

  if (!mounted) return null;

  return (
    <div className={styles.container}>
      <ToastContainer position="top-right" autoClose={3000} />

      {/* Header */}
      <header className={styles.pageHeader}>
        <PageHeading title="Production Entry" section="DAILY OPERATIONS" />
      </header>

      {/* Main Form */}
      <div className={styles.mainContent}>
        <form data-entry-form onSubmit={handleSubmit} className={styles.productionForm}>
          {/* Date & Batch */}
          <section className={styles.formSection}>
            <div className={styles.dateBatchRow}>
              <div className={styles.inputGroup}>
                <label>Date</label>
                <CalendarInput
                  type="date"
                  value={dateStr}
                  onChange={(e) => setDateStr(e.target.value)}
                  className={styles.input}
                  required
                  max={getTodayDate()}
                />
              </div>

              <div className={styles.inputGroup}>
                <label>Batch No</label>
                <input
                  type="text"
                  value={batchNo}
                  readOnly
                  className={`${styles.input} ${styles.batchInput}`}
                />
              </div>
            </div>
          </section>

          {/* Milk Quality */}
          <section className={styles.formSection}>
            <div className={styles.milkQualityRow}>
              <ProductionFormInput
                label="Milk Quantity"
                suffix="L"
                value={formData.milk_quantity}
                onChange={(v) => handleInputChange("milk_quantity", v)}
                placeholder="400"
                step="0.1"
              />
              <ProductionFormInput
                label="Fat Percentage"
                suffix="%"
                value={formData.fat_percentage}
                onChange={(v) => handleInputChange("fat_percentage", v)}
                placeholder="6.5"
                min="0"
                max="7.0"
                step="0.01"
              />
              <ProductionFormInput
                label="SNF Percentage"
                suffix="%"
                value={formData.snf_percentage}
                onChange={(v) => handleInputChange("snf_percentage", v)}
                placeholder="8.5"
                min="0"
                max="12"
                step="0.01"
              />
            </div>
          </section>

          {/* Production Quantities */}
          <section className={styles.formSection}>
            <div className={styles.quantitiesGrid}>
              <ProductionFormInput
                label="Curd"
                suffix="Kg"
                value={formData.curd_quantity}
                onChange={(v) => handleInputChange("curd_quantity", v)}
                placeholder="100"
              />
              <ProductionFormInput
                label="Cream"
                suffix="kg"
                value={formData.cream_quantity}
                onChange={(v) => handleInputChange("cream_quantity", v)}
                placeholder="50"
                step="0.1"
              />
              <ProductionFormInput
                label="Soft Paneer"
                suffix="Kg"
                value={formData.soft_paneer_quantity}
                onChange={(v) => handleInputChange("soft_paneer_quantity", v)}
                placeholder="100"
                step="0.1"
              />
              <ProductionFormInput
                label="Premium Paneer"
                suffix="Kg"
                value={formData.premium_paneer_quantity}
                onChange={(v) =>
                  handleInputChange("premium_paneer_quantity", v)
                }
                placeholder="100"
                step="0.1"
              />
              <ProductionFormInput
                label="Butter"
                suffix="Kg"
                value={formData.butter_quantity}
                onChange={(v) => handleInputChange("butter_quantity", v)}
                placeholder="100"
              />
              <ProductionFormInput
                label="Ghee"
                suffix="L"
                value={formData.ghee_quantity}
                onChange={(v) => handleInputChange("ghee_quantity", v)}
                placeholder="50"
                step="0.1"
              />
              <div className={styles.inputGroup}>
                <label>
                  <input
                    type="checkbox"
                    checked={formData.affectStockValue}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        affectStockValue: e.target.checked,
                      }))
                    }
                    className={styles.checkbox}
                  />
                  <span className={styles.checkboxLabel}>
                    Affect Stock Value
                  </span>
                </label>
              </div>
            </div>
          </section>

          {/* Form Actions */}
          <section className={styles.formActions}>
            <button data-button="primary"
              type="submit"
              disabled={!batchNo || isSubmitting}
              className={styles.submitBtn}
            >
              {isSubmitting ? "Submitting..." : "Submit Production"}
            </button>
          </section>
        </form>

        {/* Recent Entries */}
        {loading ? (
          <section className={styles.recentEntries}>
            <LoadingSpinner />
          </section>
        ) : visibleEntries.length === 0 ? (
          <div data-fade-up="" className={styles.emptyState}>
            <h3>No production data found</h3>
            <p>Start by submitting your first production entry above.</p>
          </div>
        ) : (
          <>
            <section data-fade-up="" className={styles.recentEntries}>
              <div className={styles.sectionHeader}>
                <h2 className={styles.sectionTitle}>
                  Recent Production Entries ({visibleEntries.length})
                </h2>
                <div className={styles.sectionActions}>
                  <button data-button="secondary"
                    onClick={navigateToHistory}
                    className={styles.historyBtn}
                  >
                    View More
                  </button>
                </div>
              </div>
            </section>
            <div className={styles.tableContainer}>
              <table className={styles.productionTable}>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Batch</th>
                    <th>Milk (L)</th>
                    <th>Fat (%)</th>
                    <th>SNF (%)</th>
                    <th>Curd (Kg)</th>
                    <th>Cream (kg)</th>
                    <th>S. Paneer (Kg)</th>
                    <th>P. Paneer (Kg)</th>
                    <th>Butter (Kg)</th>
                    <th>Ghee (L)</th>
                    {isAdmin && <th>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {visibleEntries.map((item) => (
                    <ProductionTableRow
                      key={item._id}
                      entry={item}
                      onEdit={setEditingEntry}
                      onDelete={handleDelete}
                      onCancelDelete={() => setConfirmingDeleteId(null)}
                      confirmingDelete={confirmingDeleteId === item._id}
                      isAdmin={isAdmin}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      {isAdmin && editingEntry && (
        <ProductionEntryEditor
          entry={editingEntry}
          onClose={() => setEditingEntry(null)}
          onSaved={(updated) => {
            setEntries(current => current.map(entry => entry._id === updated._id ? updated : entry));
            setEditingEntry(null);
            toast.success("Production entry updated");
          }}
        />
      )}
    </div>
  );
}
