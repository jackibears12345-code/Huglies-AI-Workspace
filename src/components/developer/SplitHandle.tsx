import { useEffect, useRef, useState } from 'react';

interface SplitHandleProps {
  orientation: 'vertical' | 'horizontal';
  onResizeDelta: (deltaPx: number) => void;
  onDragChange?: (dragging: boolean) => void;
  onReset?: () => void;
  theme?: 'dark' | 'light';
  ariaLabel?: string;
}

export function SplitHandle({
  orientation,
  onResizeDelta,
  onDragChange,
  onReset,
  theme = 'dark',
  ariaLabel = 'Resize pane',
}: SplitHandleProps) {
  const [dragging, setDragging] = useState(false);
  const lastPosRef = useRef(0);
  const onResizeRef = useRef(onResizeDelta);
  const onDragChangeRef = useRef(onDragChange);

  onResizeRef.current = onResizeDelta;
  onDragChangeRef.current = onDragChange;

  useEffect(() => {
    if (!dragging) return;

    const handleMove = (e: PointerEvent) => {
      const current = orientation === 'vertical' ? e.clientX : e.clientY;
      const delta = current - lastPosRef.current;
      if (delta !== 0) {
        lastPosRef.current = current;
        onResizeRef.current(delta);
      }
    };

    const handleUp = () => {
      setDragging(false);
      onDragChangeRef.current?.(false);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };

    document.body.style.userSelect = 'none';
    document.body.style.cursor = orientation === 'vertical' ? 'col-resize' : 'row-resize';

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);

    return () => {
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [dragging, orientation]);

  const isVertical = orientation === 'vertical';

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={orientation}
      aria-label={ariaLabel}
      title="Drag to resize · Double-click to reset"
      onDoubleClick={() => onReset?.()}
      onPointerDown={(e) => {
        e.preventDefault();
        lastPosRef.current = isVertical ? e.clientX : e.clientY;
        setDragging(true);
        onDragChange?.(true);
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 32 : 12;
        if (isVertical && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
          e.preventDefault();
          onResizeDelta(e.key === 'ArrowRight' ? step : -step);
        } else if (!isVertical && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          onResizeDelta(e.key === 'ArrowDown' ? step : -step);
        }
      }}
      className={`group relative shrink-0 select-none focus:outline-none ${
        isVertical
          ? 'w-1.5 cursor-col-resize h-full'
          : 'h-1.5 cursor-row-resize w-full'
      } ${
        theme === 'dark'
          ? 'bg-neutral-900 hover:bg-neutral-700'
          : 'bg-neutral-200 hover:bg-neutral-400'
      } ${dragging ? (theme === 'dark' ? '!bg-white' : '!bg-black') : ''}`}
    >
      <div
        className={`absolute pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity ${
          isVertical
            ? 'left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-0.5 h-8 rounded-full'
            : 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-0.5 w-8 rounded-full'
        } ${theme === 'dark' ? 'bg-white' : 'bg-black'} ${dragging ? 'opacity-100' : ''}`}
      />
    </div>
  );
}
