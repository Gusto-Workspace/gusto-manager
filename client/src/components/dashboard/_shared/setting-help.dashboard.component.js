import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleHelp } from "lucide-react";

export default function SettingHelp({ label, children }) {
  const id = useId();
  const trigger = useRef(null);
  const bubble = useRef(null);
  const hideTimer = useRef(null);
  const [preview, setPreview] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = preview || pinned;

  function show() {
    clearTimeout(hideTimer.current);
    setPreview(true);
  }

  function hideSoon() {
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setPreview(false), 180);
  }

  function close() {
    clearTimeout(hideTimer.current);
    setPreview(false);
    setPinned(false);
  }

  useEffect(() => () => clearTimeout(hideTimer.current), []);
  useEffect(() => {
    if (!open) return;

    function place() {
      const anchor = trigger.current?.getBoundingClientRect();
      const tooltip = bubble.current;
      if (!anchor || !tooltip) return;
      const viewport = window.visualViewport;
      const leftEdge = (viewport?.offsetLeft || 0) + 8;
      const topEdge = (viewport?.offsetTop || 0) + 8;
      const rightEdge = leftEdge + (viewport?.width || document.documentElement.clientWidth) - 16;
      const bottomEdge = topEdge + (viewport?.height || window.innerHeight) - 16;
      tooltip.style.maxWidth = Math.min(360, rightEdge - leftEdge) + "px";
      tooltip.style.maxHeight = Math.max(0, bottomEdge - topEdge) + "px";

      const { width, height } = tooltip.getBoundingClientRect();
      const desiredLeft = anchor.left + (anchor.width - width) / 2;
      const desiredTop = anchor.bottom + height + 6 <= bottomEdge ? anchor.bottom + 6 : anchor.top - height - 6;
      tooltip.style.left = Math.max(leftEdge, Math.min(desiredLeft, rightEdge - width)) + "px";
      tooltip.style.top = Math.max(topEdge, Math.min(desiredTop, bottomEdge - height)) + "px";
      tooltip.style.visibility =
        anchor.bottom > topEdge && anchor.top < bottomEdge && anchor.right > leftEdge && anchor.left < rightEdge
          ? "visible" : "hidden";
    }

    function dismissOutside(event) {
      if (!trigger.current?.contains(event.target) && !bubble.current?.contains(event.target)) close();
    }

    function dismissWithEscape(event) {
      if (event.key === "Escape") close();
    }

    place();
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissWithEscape);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissWithEscape);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
    };
  }, [open]);

  return <>
    <button ref={trigger} type="button" aria-label={`Aide · ${label}`} aria-describedby={id}
      className="relative -my-1 inline-flex size-8 shrink-0 items-center justify-center rounded-full text-darkBlue/60 hover:bg-blue/10 hover:text-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue"
      onPointerEnter={(event) => { if (event.pointerType === "mouse") show(); }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse" && !trigger.current.matches(":focus-visible")) hideSoon();
      }}
      onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) show(); }}
      onBlur={close}
      onClick={() => { if (pinned) close(); else setPinned(true); }}>
      <CircleHelp size={16} aria-hidden="true" />
    </button>
    {!open ? <div id={id} className="sr-only">{children}</div> : createPortal(
      <div ref={bubble} id={id} role="tooltip"
        className="fixed z-[100] space-y-2 overflow-y-auto overscroll-contain rounded-lg bg-darkBlue px-3 py-2 text-left text-xs font-normal leading-relaxed text-white shadow-lg"
        style={{ visibility: "hidden", width: "max-content", left: 0, top: 0 }}
        onPointerEnter={(event) => { if (event.pointerType === "mouse") show(); }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse" && !trigger.current.matches(":focus-visible")) hideSoon();
        }}>
        {children}
      </div>,
      document.body,
    )}
  </>;
}
