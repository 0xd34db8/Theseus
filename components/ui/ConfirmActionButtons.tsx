"use client";

import React from "react";
import { Check, X } from "lucide-react";

export interface ConfirmActionButtonsProps {
  onConfirm: (e: React.MouseEvent<HTMLButtonElement>) => void;
  onCancel: (e: React.MouseEvent<HTMLButtonElement>) => void;
  confirmTitle?: string;
  confirmAriaLabel?: string;
  cancelTitle?: string;
  cancelAriaLabel?: string;
  stopPropagation?: boolean;
  className?: string;
}

/**
 * Lightweight borderless tick/cross inline confirmation buttons using semantic theme tokens.
 */
export const ConfirmActionButtons: React.FC<ConfirmActionButtonsProps> = ({
  onConfirm,
  onCancel,
  confirmTitle = "Confirm",
  confirmAriaLabel = "Confirm",
  cancelTitle = "Cancel",
  cancelAriaLabel = "Cancel",
  stopPropagation = false,
  className = "",
}) => (
  <div className={`flex items-center gap-1 ${className}`}>
    <button
      type="button"
      onClick={(e) => {
        if (stopPropagation) e.stopPropagation();
        onConfirm(e);
      }}
      className="p-1.5 rounded-full text-status-partial-fg hover:bg-status-partial-bg transition-colors cursor-pointer"
      title={confirmTitle}
      aria-label={confirmAriaLabel}
    >
      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
    </button>
    <button
      type="button"
      onClick={(e) => {
        if (stopPropagation) e.stopPropagation();
        onCancel(e);
      }}
      className="p-1.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-subtle transition-colors cursor-pointer"
      title={cancelTitle}
      aria-label={cancelAriaLabel}
    >
      <X className="w-3.5 h-3.5 stroke-[2.5]" />
    </button>
  </div>
);
