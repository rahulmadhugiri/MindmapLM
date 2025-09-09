// Converts camera coordinates to screen coordinates
export const cameraToScreenCoordinates = (
  cameraX: number,
  cameraY: number,
  cameraZ: number,
  angle: number,
  aspect: number
) => {
  const height = 2 * Math.tan(angle) * cameraZ;
  const width = height * aspect;

  return {
    x: cameraX - width / 2,
    y: cameraY - height / 2,
    width,
    height,
  };
};

// Scales a point with respect to an anchor point
export const scaleWithAnchorPoint = (
  anchorX: number,
  anchorY: number,
  pointX: number,
  pointY: number,
  oldScaleX: number,
  oldScaleY: number,
  newScaleX: number,
  newScaleY: number
) => {
  // Convert anchor point to screen space
  const screenAnchorX = (anchorX - pointX) * oldScaleX;
  const screenAnchorY = (anchorY - pointY) * oldScaleY;

  // Apply new scale
  const newPointX = anchorX - screenAnchorX / newScaleX;
  const newPointY = anchorY - screenAnchorY / newScaleY;

  return { x: newPointX, y: newPointY };
};
