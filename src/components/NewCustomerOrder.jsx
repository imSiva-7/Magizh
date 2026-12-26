"use client";
import { QUANTITY_LIMIT, QUANTITY_LIMIT_MESSAGE } from "@/lib/record-limits.mjs";
import CalendarInput from "@/components/CalendarInput";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import Link from "next/link";
import { toast } from "react-toastify";
import CategoryBadge from "./CategoryBadge";
import { getTodayDate } from "@/utils/dateUtils";
import { formatNumberWithCommas } from "@/utils/formatNumberWithComma";
import styles from "./NewCustomerOrder.module.css";
import pickerStyles from "./HistoryPartyPicker.module.css";
import orderStyles from "@/css/order.module.css";
import { averageProductPrice } from "@/lib/stock";
import { customerPricePlaceholder, customerQuantityLabel } from "@/lib/customer-price-placeholder";

const PRODUCTS = [
  { name: "Milk", price: "milkPrice", unit: "L" },
  { name: "Butter", price: "butterPrice", unit: "kg" },
  { name: "Fresh Cream", price: "freshCreamPrice", unit: "kg" },
  { name: "Curd", price: "curdPrice", unit: "kg" },
  { name: "Ghee", price: "gheePrice", unit: "L" },
  { name: "Soft Paneer", price: "softPaneerPrice", unit: "kg" },
  { name: "Premium Paneer", price: "premiumPaneerPrice", unit: "kg" },
];
const money = (value) => `₹${formatNumberWithCommas(value)}`;
const round = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

export default function NewCustomerOrder({ onClose, onCreated }) {
  const { data: session } = useSession();
  const panelRef = useRef(null);
  const searchRef = useRef(null);
  const dateRef = useRef(null);
  const errorRef = useRef(null);
  const busy = useRef(false);
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState("");
  const [customer, setCustomer] = useState(null);
  const [date, setDate] = useState(getTodayDate);
  const [quantities, setQuantities] = useState({});
  const [gstType, setGstType] = useState("inclusive");
  const [affectStock, setAffectStock] = useState(false);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    panelRef.current?.scrollIntoView({ block: "start" });
    searchRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    fetch("/api/customer", { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Customers could not be loaded.");
        const data = await response.json();
        if (!Array.isArray(data))
          throw new Error("Customers could not be loaded.");
        if (!controller.signal.aborted) setCustomers(data);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setLoadError(cause.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    if (customer) dateRef.current?.focus();
    else searchRef.current?.focus();
  }, [customer]);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const matches = useMemo(() => {
    const search = query.trim().toLowerCase();
    return customers
      .filter(
        (row) =>
          !search ||
          [row.customerName, row.customerType, row.customerNumber].some(
            (value) =>
              String(value || "")
                .toLowerCase()
                .includes(search),
          ),
      )
      .slice(0, 8);
  }, [customers, query]);

  const averagePrices = useMemo(() => Object.fromEntries(PRODUCTS.map(product => [product.name, averageProductPrice(customers, product.price)])), [customers]);
  const lines = PRODUCTS.map((product) => {
    const rate = Number(customer?.[product.price]);
    const quantity = Number(quantities[product.name] || 0);
    const priced = Number.isFinite(rate) && rate > 0;
    return {
      ...product,
      rate,
      quantity,
      priced,
      amount:
        priced && Number.isFinite(quantity)
          ? round(rate * quantity * (gstType === "exclusive" ? 1.05 : 1))
          : 0,
    };
  });
  const total = round(lines.reduce((sum, line) => sum + line.amount, 0));

  const submit = async (event) => {
    event.preventDefault();
    if (busy.current) return;
    setError("");
    if (!customer) {
      setError("Choose a customer first.");
      return;
    }
    if (
      !date ||
      !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) ||
      date > getTodayDate()
    ) {
      setError("Choose a valid order date, up to today.");
      return;
    }
    if (
      lines.some((line) => !Number.isFinite(line.quantity) || line.quantity < 0)
    ) {
      setError("Quantities must be zero or greater.");
      return;
    }
    if (lines.some(line => line.quantity > QUANTITY_LIMIT)) {
      setError(QUANTITY_LIMIT_MESSAGE);
      toast.error(QUANTITY_LIMIT_MESSAGE);
      return;
    }
    const selected = lines.filter((line) => line.quantity > 0);
    if (!selected.length) {
      setError("Enter a quantity for at least one product.");
      return;
    }
    if (selected.some((line) => !line.priced)) {
      setError("Ask an admin to set the missing customer prices.");
      return;
    }
    if (!Number.isFinite(total) || total <= 0) {
      setError("Check the quantities and order total.");
      return;
    }
    busy.current = true;
    setSaving(true);
    try {
      const response = await fetch("/api/customer/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: customer._id,
          customerName: customer.customerName,
          customerType: customer.customerType,
          date,
          items: selected.map((line) => ({
            product: line.name,
            quantity: line.quantity,
            ratePerUnit: line.rate,
            totalAmount: line.amount,
          })),
          totalAmount: total,
          gstType,
          gstRate: 5,
          affectStockValue: affectStock,
          comment: comment.trim(),
          paymentStatus: "Not Paid",
          actionDoneBy: session?.user?.email || "",
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(
          result.error || "The order could not be saved. Please try again.",
        );
      onCreated(date);
    } catch (cause) {
      setError(cause.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  return (
    <section
      data-entry-form
      id="new-customer-order"
      ref={panelRef}
      className={`${orderStyles.form_section} ${styles.panel}`}
      aria-labelledby="new-customer-order-title"
      aria-describedby="new-customer-order-description"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy.current) {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <div className={`${orderStyles.form_header} ${styles.header}`}>
        <h2 id="new-customer-order-title">New order</h2>
        <button
          data-button="icon"
          type="button"
          className={styles.close}
          aria-label="Close new order"
          onClick={onClose}
          disabled={saving}
        >
          ✕
        </button>
      </div>
      <div className={styles.body}>
        <p id="new-customer-order-description" className={styles.hint}>
          Choose a customer and enter order quantities.
        </p>
        {!customer ? (
          <section aria-label="">
            <label
              htmlFor="history-customer-search"
              className={pickerStyles.label}
            >
              Search customers
            </label>
            <input
              id="history-customer-search"
              className={pickerStyles.input}
              ref={searchRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Name, type, or phone"
            />
            {loading ? (
              <p role="status">Loading customers…</p>
            ) : loadError ? (
              <p role="alert">
                {loadError}{" "}
                <button
                  data-button="secondary"
                  type="button"
                  className={styles.textButton}
                  onClick={() => setReload((value) => value + 1)}
                >
                  Retry customers
                </button>
              </p>
            ) : matches.length ? (
              <ul className={pickerStyles.list}>
                {matches.map((row) => (
                  <li key={row._id} className={pickerStyles.item}>
                    <button
                      className={pickerStyles.choice}
                      type="button"
                      onClick={() => {
                        setCustomer(row);
                        setQuantities({});
                        setError("");
                      }}
                    >
                      <span>
                        <strong className={pickerStyles.name}>
                          {row.customerName}
                        </strong>
                      </span>
                      <CategoryBadge kind="customer" value={row.customerType} />
                    </button>
                    <Link
                      className={pickerStyles.link}
                      href={`/customer/order?customerId=${encodeURIComponent(row._id)}`}
                      aria-label={`View ${row.customerName}`}
                    >
                      View customer →
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No customers match. Try another name or phone number.</p>
            )}
            {!loading && !loadError && customers.length > 8 && (
              <p className={styles.hint}>
                Showing up to 8 matches. Search to narrow the list.
              </p>
            )}
          </section>
        ) : (
          <>
            <div className={pickerStyles.selected}>
              <div>
                <strong>{customer.customerName}</strong>
                <small>
                  <Link
                    className={pickerStyles.link}
                    href={`/customer/order?customerId=${encodeURIComponent(customer._id)}`}
                  >
                    View customer →
                  </Link>
                </small>
              </div>
              <button
                data-button="ghost"
                type="button"
                className={pickerStyles.change}
                onClick={() => {
                  setCustomer(null);
                  setQuantities({});
                  setError("");
                }}
                disabled={saving}
              >
                Change customer
              </button>
            </div>
            <form id="history-new-order" onSubmit={submit}>
              <fieldset className={styles.fields} disabled={saving}>
                <div className={orderStyles.form_grid}>
                  <div className={orderStyles.input_group}>
                    <label htmlFor="history-order-date">Date</label>
                    <CalendarInput
                      id="history-order-date"
                      className={orderStyles.input}
                      ref={dateRef}
                      type="date"
                      value={date}
                      onChange={(event) => setDate(event.target.value)}
                      max={getTodayDate()}
                      required
                    />
                  </div>
                  {lines.map((line) => (
                    <div key={line.name} className={orderStyles.input_group}>
                      <label htmlFor={`new-order-${line.price}`}>
                        {customerQuantityLabel(line.name, line.unit)}
                      </label>
                      <input
                        id={`new-order-${line.price}`}
                        className={`${orderStyles.input} ${orderStyles.price_hint}`}
                        aria-label={customerQuantityLabel(line.name, line.unit)}
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={quantities[line.name] || ""}
                        onChange={(event) =>
                          setQuantities((previous) => ({
                            ...previous,
                            [line.name]: event.target.value,
                          }))
                        }
                        disabled={!line.priced}
                        placeholder={customerPricePlaceholder(customer?.[line.price], averagePrices[line.name])}
                        title={customerPricePlaceholder(customer?.[line.price], averagePrices[line.name])}
                      />
                    </div>
                  ))}
                </div>
                <p className={styles.hint}>Avg price · before extra GST</p>
                {lines.some((line) => !line.priced) && (
                  <p className={styles.hint}>
                    Products without a price are unavailable. Ask an admin to
                    set their prices.
                  </p>
                )}
                <div className={orderStyles.form_grid_orders_comment}>
                  <div className={orderStyles.input_group}>
                    <label htmlFor="history-order-comment">Comment</label>
                    <input
                      id="history-order-comment"
                      className={orderStyles.input}
                      type="text"
                      maxLength={1000}
                      placeholder="Enter comments"
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                    />
                  </div>
                  <div className={orderStyles.input_group}>
                    <label htmlFor="history-order-gst">GST Option</label>
                    <select
                      id="history-order-gst"
                      data-choice=""
                      className={orderStyles.select_input}
                      value={gstType}
                      onChange={(event) => setGstType(event.target.value)}
                    >
                      <option value="inclusive">Price includes GST</option>
                      <option value="exclusive">Add GST (5%) extra</option>
                    </select>
                  </div>
                  <div className={orderStyles.input_group}>
                    <label htmlFor="history-order-total">Order Total</label>
                    <input
                      id="history-order-total"
                      className={`${orderStyles.input} ${orderStyles.read_only_input}`}
                      value={money(total)}
                      readOnly
                    />
                  </div>
                  <label className={styles.checkbox}>
                    <input
                      type="checkbox"
                      checked={affectStock}
                      onChange={(event) => setAffectStock(event.target.checked)}
                    />
                    Affect Stock Value
                  </label>
                </div>
                <p className={styles.hint}>
                  Record partial or full payments separately on Customer
                  Payments.
                </p>
              </fieldset>
            </form>
          </>
        )}
        {error && (
          <p ref={errorRef} tabIndex={-1} className={styles.error} role="alert">
            {error}
          </p>
        )}
      </div>
      <div className={styles.footer}>
        <div className={styles.actions}>
          <button
            data-button="secondary"
            type="button"
            className={styles.cancel}
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            data-button="primary"
            type="submit"
            form="history-new-order"
            className={styles.save}
            disabled={!customer || saving}
          >
            {saving ? "Processing..." : "Create Order"}
          </button>
        </div>
      </div>
    </section>
  );
}
