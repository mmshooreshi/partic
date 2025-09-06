<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, nextTick } from 'vue'

/** ---------- props (all fully defined via withDefaults) ---------- */
const props = withDefaults(defineProps<{
  src: string
  width: number
  height: number
  gap: number
  size: number
  mouseForce: number
  spring: number
  damping: number
}>(), {
  src: '/mmti1.png',
  width: 350,
  height: 150,
  gap: 1,
  size: 1,
  mouseForce: 18,
  spring: 0.06,
  damping: 0.88,
})

/** ---------- refs & state ---------- */
const wrap = ref<HTMLDivElement | null>(null)
const cvs  = ref<HTMLCanvasElement | null>(null)

let ctx: CanvasRenderingContext2D | null = null
let raf = 0

let DPR = 1
let W = 0, H = 0
let M = 0 // particle count

let pos: Float32Array = new Float32Array(0)  // [x0,y0, x1,y1, ...] device px
let vel: Float32Array = new Float32Array(0)
let tgt: Float32Array = new Float32Array(0)
let col: Uint8ClampedArray = new Uint8ClampedArray(0)

const mouse = { x: -99999, y: -99999 }

/** ---------- utils (strict-safe) ---------- */
function assert<T>(val: T | null | undefined, msg: string): T {
  if (val === null || val === undefined) throw new Error(msg)
  return val
}
function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n))
}

/** Fit canvas backing store to DPR; CSS size to props */
function fitCanvas(c: HTMLCanvasElement, cssW: number, cssH: number) {
  DPR = Math.max(1, Math.round(window.devicePixelRatio || 1))
  W = Math.round(cssW * DPR)
  H = Math.round(cssH * DPR)
  c.width = W
  c.height = H
  c.style.width = `${cssW}px`
  c.style.height = `${cssH}px`
}

/** Sample opaque pixels from an image into targets+colors */
async function sampleFromImage(
  src: string,
  width: number,
  height: number,
  gap: number
): Promise<{ targets: Float32Array; colors: Uint8ClampedArray }> {
  // load image (same-origin recommended)
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const im = new Image()
    im.crossOrigin = 'anonymous'
    im.onload = () => resolve(im)
    im.onerror = (e) => reject(e instanceof Error ? e : new Error('image load failed'))
    im.src = src
  }).catch(() => null as unknown as HTMLImageElement)

  const off = document.createElement('canvas')
  off.width = width
  off.height = height
  const octx = assert(off.getContext('2d'), '2D context unavailable for offscreen canvas')

  octx.clearRect(0, 0, width, height)

  if (img && img.width > 0 && img.height > 0) {
    // contain
    const ratio = img.width / img.height
    const ar = width / height
    let rw = width, rh = height
    if (ar < ratio) {
      rw = width
      rh = Math.round(width / ratio)
    } else {
      rh = height
      rw = Math.round(height * ratio)
    }
    const ox = (width - rw) >> 1
    const oy = (height - rh) >> 1
    octx.drawImage(img, ox, oy, rw, rh)
  } else {
    // fallback text so nothing is ever empty (prevents “no data” edge-cases)
    octx.fillStyle = '#fff'
    octx.textAlign = 'center'
    octx.textBaseline = 'middle'
    octx.font = `${Math.round(height * 0.7)}px system-ui, sans-serif`
    octx.fillText('N  V', width / 2, height / 2)
  }

  const data = octx.getImageData(0, 0, width, height)
  const points: number[] = []
  const colors: number[] = []
  const step = Math.max(1, gap | 0)

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const idx = (y * width + x) * 4
      const a = data.data[idx + 3] | 0
      if (a > 128) {
        points.push(x * DPR, y * DPR)
        colors.push(data.data[idx], data.data[idx + 1], data.data[idx + 2], a)
      }
    }
  }

  return {
    targets: new Float32Array(points),
    colors: new Uint8ClampedArray(colors),
  }
}

/** ---------- init & animation ---------- */
async function init(): Promise<void> {
  const c = assert(cvs.value, 'canvas ref not ready')
  ctx = assert(c.getContext('2d', { alpha: true, desynchronized: true }), '2D context unavailable')

  fitCanvas(c, props.width, props.height)

  // sample once
  const { targets, colors } = await sampleFromImage(
    props.src,
    Math.round(props.width),
    Math.round(props.height),
    props.gap
  )
  tgt = targets
  col = colors
  M = tgt.length >> 1 // /2

  if (M === 0) {
    // draw a notice to make debugging obvious instead of silent failure
    ctx.fillStyle = '#e11d48'
    ctx.font = '14px system-ui, sans-serif'
    ctx.fillText('No opaque pixels in image (or image missing).', 10, 20)
    return
  }

  // allocate
  pos = new Float32Array(tgt.length)
  vel = new Float32Array(tgt.length)

  // scatter start
  for (let i = 0; i < M; i++) {
    const ix = (i << 1) // 2*i
    pos[ix] = Math.random() * W
    pos[ix + 1] = Math.random() * H
    vel[ix] = 0
    vel[ix + 1] = 0
  }

  // input
  const onMove = (e: PointerEvent): void => {
    const r = c.getBoundingClientRect()
    mouse.x = (e.clientX - r.left) * DPR
    mouse.y = (e.clientY - r.top) * DPR
  }
  const onLeave = (): void => {
    mouse.x = -99999
    mouse.y = -99999
  }
  c.addEventListener('pointermove', onMove, { passive: true })
  c.addEventListener('pointerleave', onLeave)

  // animation
  let last = performance.now()
  let frames = 0
  let t0 = last

  const step = (): void => {
    raf = requestAnimationFrame(step)
    const now = performance.now()
    const dtUnits = clamp((now - last) / 16.7, 0.25, 2) // normalize to ~60fps frames
    last = now

    // physics
    const K = props.spring
    const D = props.damping
    const MF = props.mouseForce
    const rad = (props.width * DPR * 0.25)
    const rad2 = rad * rad
    for (let i = 0; i < M; i++) {
      const ix = (i << 1)
      const x = pos[ix]
      const y = pos[ix + 1]
      const tx = tgt[ix]
      const ty = tgt[ix + 1]

      // spring
      let ax = (tx - x) * K
      let ay = (ty - y) * K

      // mouse repulsion
      const dx = x - mouse.x
      const dy = y - mouse.y
      const d2 = dx * dx + dy * dy
      if (d2 < rad2) {
        const inv = MF / (d2 + 50) // +eps
        ax += dx * inv
        ay += dy * inv
      }

      vel[ix] = (vel[ix] + ax * dtUnits) * D
      vel[ix + 1] = (vel[ix + 1] + ay * dtUnits) * D
      pos[ix] = x + vel[ix]
      pos[ix + 1] = y + vel[ix + 1]
    }

    // draw
    const psize = Math.max(1, props.size | 0)
    // using a single fillStyle per particle color (strict but cheap)
    ctx.clearRect(0, 0, W, H)
    for (let i = 0; i < M; i++) {
      const ix = (i << 1)
      const cx = pos[ix]
      const cy = pos[ix + 1]
      const ci = (i << 2) // 4*i
      ctx.fillStyle = `rgba(${col[ci]},${col[ci + 1]},${col[ci + 2]},${(col[ci + 3] / 255).toFixed(3)})`
      ctx.fillRect(cx, cy, psize, psize)
    }

    // tiny FPS logger (once per second)
    frames++
    if (now - t0 >= 1000) {
      const fps = (frames * 1000) / (now - t0)
      // eslint-disable-next-line no-console
      console.debug('[ParticlesLogo] fps ~', fps.toFixed(1), '| particles', M)
      frames = 0
      t0 = now
    }
  }

  step()
}

onMounted(async () => {
  await nextTick()
  await init()
})

onBeforeUnmount(() => {
  if (raf) cancelAnimationFrame(raf)
})
</script>

<template>
  <div ref="wrap" style="display:inline-block;position:relative">
    <canvas
      ref="cvs"
      :width="width"
      :height="height"
      style="display:block;background:#0b1020;border-radius:12px"
    />
  </div>
</template>
