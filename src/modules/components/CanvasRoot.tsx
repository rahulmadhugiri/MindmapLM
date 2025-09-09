import CanvasStore from "../state/CanvasStore";
import { PointerEvent, useEffect, useRef, WheelEvent } from "react";
import InfiniteCanvas from "./InfiniteCanvas";
import useRenderLoop from "../core/RenderLoop";

// Handle wheel events for pan and zoom
const wheelListener = (e: WheelEvent) => {
  const friction = 1;
  const deltaX = e.deltaX * friction;
  const deltaY = e.deltaY * friction;
  
  if (!e.ctrlKey && !e.metaKey) {
    // Pan the canvas when not holding Ctrl/Cmd
    CanvasStore.moveCamera(deltaX, deltaY);
  } else {
    // Zoom the canvas when holding Ctrl/Cmd
    CanvasStore.zoomCamera(deltaX, deltaY);
  }
};

// Track pointer position
const pointerListener = (event: PointerEvent) => {
  CanvasStore.movePointer(event.clientX, event.clientY);
};

const CanvasRoot = () => {
  const canvas = useRef<HTMLDivElement>(null);
  
  useEffect(() => {
    if (!canvas.current) return;
    
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        CanvasStore.initialize(width, height);
      }
    });
    
    resizeObserver.observe(canvas.current);
    
    return () => {
      if (canvas.current) {
        resizeObserver.unobserve(canvas.current);
      }
    };
  }, []);
  
  // Get the current frame from our render loop
  const frame = useRenderLoop(60);
  
  return (
    <div className="w-full h-full">
      <div
        className="w-full h-full relative overflow-hidden"
        style={{
          overscrollBehavior: "none",
          touchAction: "none",
          userSelect: "none",
        }}
        ref={canvas}
        onWheel={wheelListener}
        onPointerMove={pointerListener}
      >
        <InfiniteCanvas frame={frame} />
      </div>
    </div>
  );
};

export default CanvasRoot;
