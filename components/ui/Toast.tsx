"use client";

import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Check, X } from "lucide-react";

export interface ToastProps {
  message: string;
  onClose: () => void;
  duration?: number;
  variant?: "error" | "success";
}

export function Toast({
  message,
  onClose,
  duration = 5000,
  variant = "error",
}: ToastProps) {
  useEffect(() => {
    if (duration > 0) {
      const timer = setTimeout(onClose, duration);
      return () => clearTimeout(timer);
    }
  }, [onClose, duration]);

  const content =
    variant === "success" ? (
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[120] flex items-center gap-2.5 px-4 py-2 rounded-full bg-card border border-border animate-in fade-in slide-in-from-bottom-2 duration-150 font-manrope select-none pointer-events-auto"
      >
        <div className="flex items-center justify-center w-4 h-4 rounded-full bg-emerald-500/15 text-emerald-500 shrink-0">
          <Check className="w-3 h-3" />
        </div>
        <span className="text-xs font-medium text-foreground tracking-tight">
          {message}
        </span>
      </div>
    ) : (
      <div
        role="alert"
        aria-live="assertive"
        className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[120] flex items-center gap-3 px-5 py-3 rounded-full bg-card/95 border border-border shadow-2xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-200 font-manrope select-none pointer-events-auto"
      >
        <div className="flex items-center justify-center w-5 h-5 rounded-full bg-red-500/15 text-red-500 shrink-0">
          <AlertCircle className="w-3.5 h-3.5" />
        </div>
        <span className="text-xs sm:text-sm font-medium text-foreground tracking-tight">
          {message}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="ml-1 p-0.5 text-muted-foreground hover:text-foreground rounded-full hover:bg-subtle cursor-pointer transition-colors"
          aria-label="Dismiss notification"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );

  if (typeof document === "undefined") {
    return content;
  }

  return createPortal(content, document.body);
}
