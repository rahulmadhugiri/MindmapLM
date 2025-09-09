import {
  cameraToScreenCoordinates,
  scaleWithAnchorPoint,
} from "../core/camera-utils";
import { CAMERA_ANGLE, RECT_H, RECT_W } from "../core/constants";

export interface CanvasState {
  shouldRender: boolean;
  pixelRatio: number; // Resolution for DPI calculations
  container: {
    width: number;
    height: number;
  };
  pointer: {
    x: number;
    y: number;
  };
  camera: {
    x: number;
    y: number;
    z: number;
  };
}

const getInitialCanvasState = (): CanvasState => {
  return {
    shouldRender: true,
    pixelRatio: typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
    container: {
      width: 0,
      height: 0,
    },
    pointer: {
      x: 0,
      y: 0,
    },
    camera: {
      x: 0,
      y: 0,
      z: 0,
    },
  };
};

let canvasData = getInitialCanvasState();

export default class CanvasStore {
  private static get data() {
    if (!canvasData) {
      canvasData = getInitialCanvasState();
    }
    return canvasData;
  }

  static initialize(width: number, height: number) {
    const containerWidth = width;
    const containerHeight = height;
    canvasData = getInitialCanvasState();
    canvasData.pixelRatio = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    canvasData.container.width = containerWidth;
    canvasData.container.height = containerHeight;
    canvasData.camera.x = 1.5 * RECT_W;
    canvasData.camera.y = 1.5 * RECT_H;
    canvasData.camera.z = containerWidth / (2 * Math.tan(CAMERA_ANGLE));
  }

  public static get screen() {
    const { x, y, z } = this.camera;
    const aspect = this.aspect;
    const angle = CAMERA_ANGLE;
    return cameraToScreenCoordinates(x, y, z, angle, aspect);
  }

  public static get camera() {
    return this.data.camera;
  }

  public static get scale() {
    const { width: w, height: h } = CanvasStore.screen;
    const { width: cw, height: ch } = CanvasStore.container;
    return { x: cw / w, y: ch / h };
  }

  public static get shouldRender() {
    return canvasData.shouldRender;
  }

  public static set shouldRender(value: boolean) {
    canvasData.shouldRender = value;
  }

  private static get container() {
    return canvasData.container;
  }

  private static get pointer() {
    return canvasData.pointer;
  }

  private static get aspect() {
    return canvasData.container.width / canvasData.container.height;
  }

  private static isCameraInBounds(
    cameraX: number,
    cameraY: number,
    cameraZ: number
  ) {
    return true; // No bounds checking for now
  }

  public static moveCamera(mx: number, my: number) {
    const scrollFactor = 1.5;
    const deltaX = mx * scrollFactor,
      deltaY = my * scrollFactor;
    const { x, y, z } = this.camera;
    if (this.isCameraInBounds(x + deltaX, y + deltaY, z)) {
      this.data.camera.x += deltaX;
      this.data.camera.y += deltaY;
      this.shouldRender = true;
      this.movePointer(deltaX, deltaY);
    }
  }

  public static zoomCamera(deltaX: number, deltaY: number) {
    // Scale the zoom amount for better control
    const zoomScaleFactor = 10;
    const deltaAmount = zoomScaleFactor * Math.max(Math.abs(deltaY), Math.abs(deltaX));
    const zoomDirection = deltaY > 0 ? 1 : -1;
    
    const { x: oldX, y: oldY, z: oldZ } = this.camera;
    const oldScale = { ...this.scale };

    const { width: containerWidth, height: containerHeight } = this.container;
    const { width, height } = cameraToScreenCoordinates(
      oldX,
      oldY,
      oldZ + deltaAmount * zoomDirection,
      CAMERA_ANGLE,
      this.aspect
    );
    
    const newScaleX = containerWidth / width;
    const newScaleY = containerHeight / height;
    
    const { x: newX, y: newY } = scaleWithAnchorPoint(
      this.pointer.x,
      this.pointer.y,
      oldX,
      oldY,
      oldScale.x,
      oldScale.y,
      newScaleX,
      newScaleY
    );
    
    const newZ = oldZ + deltaAmount * zoomDirection;
    this.shouldRender = true;
    
    if (this.isCameraInBounds(oldX, oldY, newZ)) {
      this.data.camera = {
        x: newX,
        y: newY,
        z: newZ,
      };
    }
  }

  // Update pointer position (mouse/touch coordinates)
  public static movePointer(deltaX: number, deltaY: number) {
    const scale = this.scale;
    const { x: left, y: top } = this.screen;
    this.data.pointer.x = left + deltaX / scale.x;
    this.data.pointer.y = top + deltaY / scale.y;
  }
}
