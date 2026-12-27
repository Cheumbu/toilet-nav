/** 폰 Canvas 에 288×144 약도 모델을 그린다(같은 모델을 안경과 공유). */
import type { SketchModel } from '../core/roads.ts'
import { renderSketchGray4 } from '../glasses/sketch.ts'

export function drawSketchToCanvas(canvas: HTMLCanvasElement, model: SketchModel): void {
  const width = model.width
  const height = model.height
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const px = renderSketchGray4(model, width, height)
  const img = ctx.createImageData(width, height)
  for (let i = 0; i < px.length; i++) {
    img.data[i * 4] = 0
    img.data[i * 4 + 1] = px[i] * 17
    img.data[i * 4 + 2] = 0
    img.data[i * 4 + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
}
