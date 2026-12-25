// src/components/Modal.jsx
import { useEffect, useRef, useState } from "react";

const CENTERED = { x: 0, y: 0 };

export default function Modal({
  show,
  onClose,
  title,
  children,
  size,
  footer,
  closeOnBackdrop = true,
}) {
  const isFullscreen = size === "fullscreen";

  // ---- Drag by the header ----
  // Hooks must stay above the early return below.
  const [offset, setOffset] = useState(CENTERED);
  const drag = useRef(null);
  const contentRef = useRef(null);

  // Re-centre when the modal closes or the window size changes.
  useEffect(() => {
    if (!show) {
      drag.current = null;
      setOffset(CENTERED);
    }
  }, [show]);

  useEffect(() => {
    const recentre = () => setOffset(CENTERED);
    window.addEventListener("resize", recentre);
    return () => window.removeEventListener("resize", recentre);
  }, []);

  if (!show) return null;

  const startDrag = (e) => {
    if (isFullscreen || e.button !== 0) return;
    if (e.target.closest("button, a, input, select, textarea")) return;
    const rect = contentRef.current.getBoundingClientRect();
    const headerHeight = e.currentTarget.offsetHeight;
    drag.current = {
      startX: e.clientX,
      startY: e.clientY,
      origin: offset,
      // limits that keep the modal sides and header on screen
      minX: -rect.left,
      maxX: window.innerWidth - rect.right,
      minY: -rect.top,
      maxY: window.innerHeight - rect.top - headerHeight,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault(); // no text selection while dragging
  };

  const moveDrag = (e) => {
    const d = drag.current;
    if (!d) return;
    const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
    setOffset({
      x: d.origin.x + clamp(e.clientX - d.startX, d.minX, d.maxX),
      y: d.origin.y + clamp(e.clientY - d.startY, d.minY, d.maxY),
    });
  };

  const endDrag = () => {
    drag.current = null;
  };

  const handleBackdropClick = (e) => {
    if (closeOnBackdrop && e.target === e.currentTarget) {
      onClose();
    }
  };

  return (
    <>
      <div
        className="modal-backdrop fade show"
        onClick={handleBackdropClick}
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          width: "100%",
          height: "100%",
          backgroundColor: "rgba(11, 37, 69, 0.55)",
          zIndex: 1040,
          backdropFilter: "blur(2px)",
        }}
      ></div>
      <div
        className="modal fade show"
        style={{
          display: "block",
          position: "fixed",
          top: 0,
          left: 0,
          width: "100%",
          height: "100%",
          overflow: "hidden",
          zIndex: 1050,
        }}
        tabIndex="-1"
        role="dialog"
        aria-modal="true"
        onClick={handleBackdropClick}
      >
        <div
          className={`modal-dialog modal-dialog-scrollable ${
            isFullscreen ? "modal-fullscreen" : "modal-dialog-centered"
          } ${size && !isFullscreen ? `modal-${size}` : ""}`}
          role="document"
          style={{
            display: "flex",
            alignItems: isFullscreen ? "stretch" : "center",
            minHeight: isFullscreen ? "100vh" : "calc(100% - 1rem)",
            margin: isFullscreen ? 0 : "0.5rem auto",
            maxWidth: isFullscreen
              ? "100vw"
              : size === "sm"
              ? "400px"
              : size === "lg"
              ? "800px"
              : size === "xl"
              ? "1000px"
              : "560px",
            width: "100%",
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div
            ref={contentRef}
            className="modal-content"
            style={{
              transform: isFullscreen ? "none" : `translate(${offset.x}px, ${offset.y}px)`,
              position: "relative",
              display: "flex",
              flexDirection: "column",
              width: "100%",
              height: isFullscreen ? "100vh" : undefined,
              pointerEvents: "auto",
              backgroundColor: "#ffffff",
              backgroundClip: "padding-box",
              border: isFullscreen ? "none" : "1px solid var(--border-color)",
              borderRadius: isFullscreen ? 0 : "var(--radius-lg)",
              boxShadow: isFullscreen ? "none" : "0 20px 60px rgba(11, 37, 69, 0.15)",
              outline: 0,
              maxHeight: isFullscreen ? "100vh" : "calc(100vh - 1rem)",
            }}
          >
            {/* Modal Header */}
            <div
              className="modal-header"
              onPointerDown={startDrag}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              style={{
                cursor: isFullscreen ? "default" : "move",
                touchAction: isFullscreen ? "auto" : "none",
                userSelect: "none",
                display: "flex",
                flexShrink: 0,
                alignItems: "center",
                justifyContent: "space-between",
                padding: "0.35rem 0.6rem 0.35rem 0.85rem",
                minHeight: 0,
                borderBottom: "1px solid var(--border-color)",
                borderTopLeftRadius: isFullscreen ? 0 : "var(--radius-lg)",
                borderTopRightRadius: isFullscreen ? 0 : "var(--radius-lg)",
                backgroundColor: "var(--bg-app)",
              }}
            >
              <h5
                className="modal-title"
                style={{
                  margin: 0,
                  fontFamily: "var(--font-display)",
                  fontWeight: 700,
                  fontSize: "var(--fs-sm)",
                  lineHeight: 1.3,
                  color: "var(--ink-900)",
                  display: "flex",
                  alignItems: "center",
                  gap: "0.5rem",
                }}
              >
                {title}
              </h5>
              {/* no "btn-close" class: Bootstrap would draw a second X behind the icon */}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                style={{
                  display: "grid",
                  placeItems: "center",
                  width: "22px",
                  height: "22px",
                  flexShrink: 0,
                  padding: 0,
                  marginLeft: "auto",
                  backgroundColor: "transparent",
                  border: 0,
                  borderRadius: "var(--radius-sm)",
                  opacity: 0.6,
                  cursor: "pointer",
                  fontSize: "11px",
                  lineHeight: 1,
                  color: "var(--ink-600)",
                  transition: "opacity 0.15s ease",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.opacity = 1)}
                onMouseLeave={(e) => (e.currentTarget.style.opacity = 0.6)}
              >
                <i className="bi bi-x-lg"></i>
              </button>
            </div>

            {/* Modal Body */}
            <div
              className="modal-body"
              style={{
                position: "relative",
                flex: "1 1 auto",
                padding: "1.5rem",
                overflowY: "auto",
                color: "var(--ink-700)",
                fontSize: "var(--fs-base)",
                lineHeight: 1.6,
              }}
            >
              {children}
            </div>

            {/* Modal Footer (optional) */}
            {footer && (
              <div
                className="modal-footer"
                style={{
                  display: "flex",
                  flexShrink: 0,
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  padding: "0.75rem 1.5rem",
                  borderTop: "1px solid var(--border-color)",
                  borderBottomLeftRadius: isFullscreen ? 0 : "var(--radius-lg)",
                  borderBottomRightRadius: isFullscreen ? 0 : "var(--radius-lg)",
                  backgroundColor: "var(--bg-app)",
                  gap: "0.5rem",
                }}
              >
                {footer}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}