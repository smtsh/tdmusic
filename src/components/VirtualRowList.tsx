import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Box from "@mui/material/Box";
import { useVirtualizer } from "@tanstack/react-virtual";

import { useVirtualListHost } from "@/hooks/useVirtualListHost";
import {
  alignStartScrollOffset,
  capVirtualListHeight,
  virtualListNeedsScroll,
} from "@/lib/virtualListHeight";

export type VirtualRowListProps<T> = {
  items: readonly T[];
  itemHeight: number;
  getItemKey: (item: T, index: number) => string;
  renderRow: (item: T, index: number) => ReactNode;
  overscan?: number;
  /** Fill a flex host and cap scroller height (Music / Artists / Now Playing queue sheet). */
  fillHost?: boolean;
  /** Explicit scroller height when not filling a host. */
  height?: number | string;
  listClassName?: string;
  hostClassName?: string;
  /** Align this row to the top of the scroller when the list is ready. */
  scrollToIndex?: number | null;
};

export function VirtualRowList<T>({
  items,
  itemHeight,
  getItemKey,
  renderRow,
  overscan = 8,
  fillHost = false,
  height,
  listClassName = "virtual-list",
  hostClassName,
  scrollToIndex = null,
}: VirtualRowListProps<T>) {
  const { listHostRef, hostHeight } = useVirtualListHost();
  const [scrollParent, setScrollParent] = useState<HTMLDivElement | null>(null);
  const scrolledToRef = useRef<number | null>(null);
  const scrolledParentRef = useRef<HTMLDivElement | null>(null);

  const listHeight = fillHost ? capVirtualListHeight(items.length, itemHeight, hostHeight) : height;
  const listFlush = fillHost
    ? !virtualListNeedsScroll(items.length, itemHeight, hostHeight)
    : false;

  const rowVirtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollParent,
    estimateSize: () => itemHeight,
    overscan,
    observeElementRect: (_instance, callback) => {
      const element = scrollParent;
      if (!element) return;
      const notify = () => {
        const measured = element.clientHeight;
        const fallback = typeof listHeight === "number" ? listHeight : 0;
        callback({
          width: element.clientWidth || 800,
          height: measured > 0 ? measured : fallback,
        });
      };
      notify();
      if (typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(() => notify());
      observer.observe(element);
      return () => observer.disconnect();
    },
  });

  useLayoutEffect(() => {
    if (scrollParent == null || scrollToIndex == null || scrollToIndex < 0) return;
    if (scrollToIndex >= items.length) return;
    if (
      scrolledToRef.current === scrollToIndex &&
      scrolledParentRef.current === scrollParent &&
      (scrollToIndex === 0 || scrollParent.scrollTop > 0)
    ) {
      return;
    }

    let cancelled = false;
    let applied = false;
    let intervalId = 0;
    let timeoutId = 0;

    const stopRetry = () => {
      window.clearInterval(intervalId);
      window.clearTimeout(timeoutId);
    };

    const tryScroll = () => {
      if (cancelled || applied) return;
      const viewport =
        scrollParent.clientHeight > 0
          ? scrollParent.clientHeight
          : typeof listHeight === "number"
            ? listHeight
            : 0;
      // Wait for a measured viewport; scrolling early can clamp to 0 (Firefox).
      if (viewport <= 0) return;
      const offset = alignStartScrollOffset(scrollToIndex, itemHeight, items.length, viewport);
      // Before CSS height applies, the scroller can grow with content so offset
      // collapses to 0; keep retrying until a real non-zero offset is possible.
      if (scrollToIndex > 0 && offset === 0) return;
      scrollParent.scrollTop = offset;
      if (offset > 0 && scrollParent.scrollTop === 0) return;
      scrolledToRef.current = scrollToIndex;
      scrolledParentRef.current = scrollParent;
      applied = true;
      // Stop once applied so touch/wheel scroll is not fought every 50ms.
      stopRetry();
    };

    tryScroll();
    // Retry only while layout still blocks a measured viewport / offset.
    if (!applied) {
      intervalId = window.setInterval(tryScroll, 50);
      timeoutId = window.setTimeout(stopRetry, 5000);
    }

    return () => {
      cancelled = true;
      stopRetry();
    };
  }, [scrollParent, scrollToIndex, itemHeight, items.length, listHeight]);

  const scroller = (
    <Box
      ref={setScrollParent}
      className={`${listClassName}${listFlush ? ` ${listClassName}--flush` : ""}`}
      sx={{
        height: listHeight,
        overflowY: listFlush ? "hidden" : "auto",
        overflowAnchor: "none",
        bgcolor: "transparent",
        position: "relative",
      }}
    >
      <Box sx={{ height: rowVirtualizer.getTotalSize(), width: "100%", position: "relative" }}>
        {rowVirtualizer.getVirtualItems().map((virtualRow) => {
          const item = items[virtualRow.index];
          if (item === undefined) return null;
          const rowStyle: CSSProperties = {
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            height: `${virtualRow.size}px`,
            transform: `translateY(${virtualRow.start}px)`,
          };
          return (
            <Box key={getItemKey(item, virtualRow.index)} sx={rowStyle}>
              {renderRow(item, virtualRow.index)}
            </Box>
          );
        })}
      </Box>
    </Box>
  );

  if (!fillHost) return scroller;

  return (
    <Box
      ref={listHostRef}
      className={hostClassName ? `list-host ${hostClassName}` : "list-host"}
      sx={{ flex: "1 1 auto", minHeight: 0 }}
    >
      {scroller}
    </Box>
  );
}
