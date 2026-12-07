"use client";

import { useCallback, useState } from "react";
import ConfirmDeleteButton from "./ConfirmDeleteButton";
import RowActionPopup from "./RowActionPopup";
import styles from "@/css/production.module.css";

export default function ProductionRowActions({ batch, onEdit, onDelete, disabled }) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const close = useCallback(() => {
    setOpen(false);
    setConfirming(false);
  }, []);

  return (
    <div>
      <button
        type="button"
        data-button="row-action"
        aria-label={`Actions for ${batch}`}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => open ? close() : setOpen(true)}
      >
        ⋮
      </button>
      {open && (
        <RowActionPopup className={styles.actionMenu} onClose={close}>
          <button type="button" data-button="menu" onClick={onEdit}>Edit</button>
          {onDelete && (
            <ConfirmDeleteButton
              data-button="menu-danger"
              confirming={confirming}
              onCancel={() => setConfirming(false)}
              onClick={(event) => {
                if (confirming) {
                  onDelete();
                } else {
                  event.stopPropagation();
                  setConfirming(true);
                }
              }}
            />
          )}
        </RowActionPopup>
      )}
    </div>
  );
}
