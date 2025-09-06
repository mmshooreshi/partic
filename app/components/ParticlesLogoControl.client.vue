<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, nextTick, reactive, computed, watch } from 'vue'

/* ------- defaults keep TS strict happy ------- */
const props = withDefaults(defineProps<{
  src: string; width: number; height: number; gap: number;
  size: number; mouseForce: number; spring: number; damping: number;
}>(), {
  src: '/nuxt-vercel.png',
  width: 900,
  height: 400,
  gap: 10,
  size: 10,
  mouseForce: 18,
  spring: 0.06,
  damping: 0.88,
})

/* ------- live UI controls (plain numbers) ------- */
interface UIState { size:number; mouseForce:number; spring:number; gap:number; width:number; height:number }
const ui = reactive<UIState>({
  size: props.size,
  mouseForce: props.mouseForce,
  spring: props.spring,
  gap: props.gap,
  width: props.width,
  height: props.height,
})
const springLabel = computed(() => ui.spring.toFixed(3))

/* ------- canvas & data ------- */
const cvs = ref<HTMLCanvasElement|null>(null)
let ctx: CanvasRenderingContext2D | null = null
let raf = 0

let DPR = 1, W = 0, H = 0, M = 0
let pos = new Float32Array(0), vel = new Float32Array(0), tgt = new Float32Array(0)
let col = new Uint8ClampedArray(0)
const mouse = { x: -99999, y: -99999 }

/* ------- utils ------- */
function assert<T>(v: T | null | undefined, msg: string): T { if (v==null) throw new Error(msg); return v }
function clamp(n:number, lo:number, hi:number){ return Math.max(lo, Math.min(hi, n)) }
function fitCanvas(c: HTMLCanvasElement, cssW:number, cssH:number){
  DPR = Math.max(1, Math.round(window.devicePixelRatio || 1))
  W = Math.round(cssW * DPR); H = Math.round(cssH * DPR)
  c.width = W; c.height = H
  c.style.width = `${cssW}px`; c.style.height = `${cssH}px`
}
function debounce<F extends (...a:any[])=>void>(fn:F, wait:number){
  let to:number|undefined
  return (...args:Parameters<F>)=>{
    if (to) window.clearTimeout(to)
    to = window.setTimeout(()=>fn(...args), wait)
  }
}

/* ------- image sampling ------- */
async function sampleFromImage(src:string, width:number, height:number, gap:number){
  const img = await new Promise<HTMLImageElement>((res, rej)=>{
    const im = new Image(); im.crossOrigin='anonymous'
    im.onload = () => res(im); im.onerror = () => rej(new Error('img load'))
    im.src = src
  }).catch(()=>null as unknown as HTMLImageElement)

  const off = document.createElement('canvas'); off.width = width; off.height = height
  const octx = assert(off.getContext('2d'), 'no 2d ctx')
  octx.clearRect(0,0,width,height)

  if (img && img.width>0 && img.height>0){
    // contain-fit
    const ratio = img.width/img.height, ar = width/height
    let rw=width, rh=height
    if (ar < ratio) { rw = width; rh = Math.round(width/ratio) } else { rh = height; rw = Math.round(height*ratio) }
    const ox = (width - rw) >> 1, oy = (height - rh) >> 1
    octx.drawImage(img, ox, oy, rw, rh)
  } else {
    // fallback text so it never fails silently
    octx.fillStyle='#fff'; octx.textAlign='center'; octx.textBaseline='middle'
    octx.font=`${Math.round(height*0.7)}px system-ui,sans-serif`; octx.fillText('N  V', width/2, height/2)
  }

  const data = octx.getImageData(0,0,width,height)
  const step = Math.max(1, gap|0)
  const pts:number[] = [], colors:number[] = []
  for (let y=0; y<height; y+=step){
    for (let x=0; x<width; x+=step){
      const idx = (y*width + x)*4
      const a = data.data[idx+3] | 0
      if (a > 128){
        pts.push(x*DPR, y*DPR)
        colors.push(data.data[idx], data.data[idx+1], data.data[idx+2], a)
      }
    }
  }
  return { targets: new Float32Array(pts), colors: new Uint8ClampedArray(colors) }
}

/* ------- core init / resample ------- */
async function resample(): Promise<void> {
  const c = assert(cvs.value, 'canvas not ready')
  ctx = ctx || assert(c.getContext('2d', { alpha:true, desynchronized:true }), '2d ctx unavailable')

  fitCanvas(c, ui.width, ui.height)
  const { targets, colors } = await sampleFromImage(props.src, Math.round(ui.width), Math.round(ui.height), ui.gap)
  tgt = targets; col = colors; M = tgt.length >> 1

  // re-alloc pos/vel and scatter
  pos = new Float32Array(tgt.length); vel = new Float32Array(tgt.length)
  for (let i=0;i<M;i++){ const ix=i<<1; pos[ix]=Math.random()*W; pos[ix+1]=Math.random()*H; vel[ix]=vel[ix+1]=0 }

  // draw a notice if nothing found
  if (M===0){
    ctx!.clearRect(0,0,W,H)
    ctx!.fillStyle='#e11d48'; ctx!.font='14px system-ui,sans-serif'
    ctx!.fillText('No opaque pixels in image (or image missing).', 10, 20)
  }
}

const debouncedResample = debounce(resample, 150)

/* ------- animation loop ------- */
function startLoop(){
  const c = assert(cvs.value, 'canvas not ready')
  // pointer
  const onMove = (e:PointerEvent)=>{ const r=c.getBoundingClientRect(); mouse.x=(e.clientX-r.left)*DPR; mouse.y=(e.clientY-r.top)*DPR }
  const onLeave=()=>{ mouse.x=mouse.y=-99999 }
  c.addEventListener('pointermove', onMove, { passive:true })
  c.addEventListener('pointerleave', onLeave)

  let last = performance.now(), frames=0, t0=last
  const step = ()=>{
    raf = requestAnimationFrame(step)
    const now = performance.now(), dt = clamp((now-last)/16.7, 0.25, 2); last = now

    if (M>0){
      const K  = clamp(ui.spring, 0.005, 0.25)
      const D  = clamp(props.damping, 0.5, 0.99)
      const MF = clamp(ui.mouseForce, 0, 120)
      const rad2 = Math.pow(ui.width * DPR * 0.25, 2)

      for (let i=0;i<M;i++){
        const ix=i<<1
        const x=pos[ix], y=pos[ix+1], tx=tgt[ix], ty=tgt[ix+1]
        let ax=(tx-x)*K, ay=(ty-y)*K
        const dx=x-mouse.x, dy=y-mouse.y, d2=dx*dx+dy*dy
        if (d2 < rad2){ const inv = MF / (d2 + 50); ax += dx*inv; ay += dy*inv }
        vel[ix]   = (vel[ix]   + ax*dt) * D
        vel[ix+1] = (vel[ix+1] + ay*dt) * D
        pos[ix]   = x + vel[ix]
        pos[ix+1] = y + vel[ix+1]
      }

      const psize = Math.max(1, Math.round(ui.size))
      ctx!.clearRect(0,0,W,H)
      for (let i=0;i<M;i++){
        const ix=i<<1, ci=i<<2
        ctx!.fillStyle = `rgba(${col[ci]},${col[ci+1]},${col[ci+2]},${(col[ci+3]/255).toFixed(3)})`
        ctx!.fillRect(pos[ix], pos[ix+1], psize, psize)
      }
    }

    frames++; if (now - t0 >= 1000){
      const fps = frames*1000/(now - t0)
      console.debug('[Particles]', fps.toFixed(1),'fps | N',M,'| size',ui.size,'| MF',ui.mouseForce,'| K',ui.spring.toFixed(3),'| gap',ui.gap,'|',ui.width,'×',ui.height)
      frames = 0; t0 = now
    }
  }
  step()
}

/* ------- lifecycle ------- */
onMounted(async () => {
  await nextTick()
  await resample()
  startLoop()
})
onBeforeUnmount(()=>{ if (raf) cancelAnimationFrame(raf) })

/* ------- watch controls that require resampling ------- */
watch(() => ui.gap,   () => debouncedResample())
watch(() => ui.width, () => debouncedResample())
watch(() => ui.height,() => debouncedResample())
</script>

<template>
  <div class="pl-wrap">
    <canvas ref="cvs" :width="width" :height="height" class="pl-canvas" />

    <div class="pl-controls" aria-label="Particle controls">
      <label class="pl-row">
        <span>Size</span>
        <input type="range" min="1" max="6" step="1" v-model.number="ui.size" />
        <span class="pl-val">{{ ui.size }}</span>
      </label>

      <label class="pl-row">
        <span>Repulsion</span>
        <input type="range" min="5" max="120" step="1" v-model.number="ui.mouseForce" />
        <span class="pl-val">{{ ui.mouseForce }}</span>
      </label>

      <label class="pl-row">
        <span>Spring</span>
        <input type="range" min="0.01" max="0.2" step="0.005" v-model.number="ui.spring" />
        <span class="pl-val">{{ springLabel }}</span>
      </label>

      <hr class="pl-sep" />

      <label class="pl-row">
        <span>Gap</span>
        <input type="range" min="1" max="6" step="1" v-model.number="ui.gap" />
        <span class="pl-val">{{ ui.gap }}</span>
      </label>

      <label class="pl-row">
        <span>Width</span>
        <input type="range" min="200" max="900" step="10" v-model.number="ui.width" />
        <span class="pl-val">{{ ui.width }}px</span>
      </label>

      <label class="pl-row">
        <span>Height</span>
        <input type="range" min="100" max="400" step="10" v-model.number="ui.height" />
        <span class="pl-val">{{ ui.height }}px</span>
      </label>
    </div>
  </div>
</template>

<style scoped>
.pl-wrap { display:grid; gap:10px; place-items:center; }
.pl-canvas { display:block; background:#0b1020; border-radius:12px; }
.pl-controls {
  display:grid; gap:8px; width:min(720px, 92vw); padding:10px 12px;
  border-radius:10px; background:#0d1326; color:#e5e7eb;
  font:13px/1.4 system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
}
.pl-row { display:grid; grid-template-columns: 90px 1fr 78px; align-items:center; gap:10px; }
.pl-sep { border:0; height:1px; background:linear-gradient(90deg,transparent,#1f2937,transparent); margin:6px 0 4px; }
.pl-row input[type="range"] { width:100%; }
.pl-val { text-align:right; font-variant-numeric: tabular-nums; }
</style>
