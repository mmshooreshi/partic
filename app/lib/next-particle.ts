// lib/next-particle.ts
export type NPOptions = {
  image?: HTMLImageElement
  imageId?: string
  imageUrl?: string
  wrapperElement?: HTMLElement
  canvas?: HTMLCanvasElement
  context?: CanvasRenderingContext2D | WebGLRenderingContext | WebGL2RenderingContext
  renderer?: 'webgl' | 'default'
  width?: number
  height?: number
  maxWidth?: number | string
  maxHeight?: number | string
  minWidth?: number | string
  minHeight?: number | string
  gravity?: number
  particleGap?: number
  particleSize?: number
  layerCount?: number
  depth?: number
  rotationDuration?: number
  growDuration?: number
  waitDuration?: number
  shrinkDuration?: number
  shrinkDistance?: number
  threeDimensional?: boolean | 'false'
  lifeCycle?: boolean | 'false'
  layerDistance?: number
  initPosition?: 'random'|'top'|'left'|'bottom'|'right'|'misplaced'|'origin'
  initDirection?: 'random'|'top'|'left'|'bottom'|'right'|'origin'
  fadePosition?: 'none'|'random'|'explode'|'top'|'left'|'bottom'|'right'
  fadeDirection?: 'none'|'random'|'top'|'left'|'bottom'|'right'
  noise?: number
  disableInteraction?: boolean
  mouseForce?: number
  clickStrength?: number
  color?: string
  colorArr?: number[]
  responsiveWidth?: boolean
  addTimestamp?: boolean
}

type Origin = {
  x:number; y:number; z:number;
  color:number[];          // [r,g,b,a] 0..255
  vertexColors:number[];   // [r,g,b,a] 0..1
  tick:number; seed:number;
}

type Particle = {
  x:number; y:number; z:number;
  vx:number; vy:number; vz:number;
  isHidden?:boolean; isDead?:boolean;
}

export class NextParticle {
  // public-ish
  state:'running'|'stopped'|'stopping' = 'stopped'
  touches:{x:number;y:number;z:number;force:number}[] = []

  // canvas/context
  image!: HTMLImageElement
  srcImage?: HTMLImageElement
  imageUrl?: string
  wrapperElement?: HTMLElement
  canvas!: HTMLCanvasElement
  context!: CanvasRenderingContext2D | WebGLRenderingContext | WebGL2RenderingContext
  _renderer:'webgl'|'default' = 'default'
  _draw!: () => void

  // sizing
  width=0; height=0; maxWidth?:number; maxHeight?:number; minWidth?:number; minHeight?:number
  imageWidth=0; imageHeight=0; imageRatio=1
  renderWidth=0; renderHeight=0; offsetX=0; offsetY=0

  // options
  alphaFade=0.4
  gravity=0.08
  particleGap=3
  particleSize=1
  layerCount=1
  depth=1
  rotationDuration=0
  growDuration=200; waitDuration=200; shrinkDuration=200; shrinkDistance=50
  threeDimensional=false; lifeCycle=false
  layerDistance=3
  initPosition:'random'|'top'|'left'|'bottom'|'right'|'misplaced'|'origin' = 'random'
  initDirection:'random'|'top'|'left'|'bottom'|'right'|'origin' = 'random'
  fadePosition:'none'|'random'|'explode'|'top'|'left'|'bottom'|'right' = 'none'
  fadeDirection:'none'|'random'|'top'|'left'|'bottom'|'right' = 'none'
  noise=10
  disableInteraction?:boolean
  mouseForce=30
  clickStrength=0
  color?:string
  colorArr?: number[]
  responsiveWidth?:boolean

  // internals
  events: Record<string, Function[]> = {}
  origins: Origin[] = []
  particles: Particle[] = []
  vertices: number[] | false = false
  renderSize=0
  speed=1
  gravityFactor=0.95

  // WebGL program bits
  program:any
  vertexBuffer:any
  vertexPosition=0
  vertexColor=0
  uModelViewMatrix:any; uPerspectiveMatrix:any; uRotationMatrix:any; uPointSize:any; uDepth:any; vertexOffset:any
  ne=0; ie=0 // rotation angles (kept for parity)

  constructor(input?: NPOptions | HTMLElement) {
    let opts: NPOptions = {}
    if (input) {
      if ((input as HTMLElement).nodeName) {
        const el = input as HTMLElement
        opts = JSON.parse(JSON.stringify((el as any).dataset || {}))
        if (el.nodeName === 'IMG') (opts as any).image = el as HTMLImageElement
        else opts.wrapperElement = el
      } else {
        opts = input as NPOptions
      }
    }
    this.on('imageLoaded', this._onImageLoaded.bind(this))
    this._initImage(opts)
  }

  on(type:string, fn:Function){ (this.events[type] ||= []).push(fn) }
  emit(type:string, payload?:any){ (this.events[type]||[]).forEach(fn => fn.call(this, payload)) }

  get renderer(){ return this._renderer }
  set renderer(v:'webgl'|'default'){
    this._renderer = v
    this._draw = (this as any)['_' + v + 'Renderer'].bind(this)
    try { (this as any)['_' + v + 'InitContext']() } catch(e){ console.log(e); if (v!=='default') this.renderer='default' }
  }

  set colorProp(v:string){ this.colorArr = this._parseColor(v) }

  start(overrides: Partial<NPOptions> = {}) {
    this.initPosition  = (overrides.initPosition  || this.initPosition) as any
    this.initDirection = (overrides.initDirection || this.initDirection) as any

    if (this.canvas) {
      this.canvas.width = this.width; this.canvas.height = this.height
      this.canvas.style.display = ''
    }
    this._initOrigins()
    this._initParticles()
    this._webglSetAttributes()

    if (this.state !== 'running') {
      this.state = 'running'
      if (!this.disableInteraction) {
        if ('ontouchstart' in window || (navigator as any).msPointerEnabled) {
          document.body.addEventListener('touchstart', this._touchHandler)
          document.body.addEventListener('touchmove',  this._touchHandler)
          document.body.addEventListener('touchend',   this._clearTouches)
          document.body.addEventListener('touchcancel',this._clearTouches)
        } else {
          this.canvas.addEventListener('mousemove', this._mouseHandler)
          this.canvas.addEventListener('mouseout',  this._clearTouches)
          this.canvas.addEventListener('click',     this._clickHandler)
        }
      }
      this._animate()
    }
  }

  stop(overrides: Partial<NPOptions> = {}) {
    this.fadePosition  = (overrides.fadePosition  || this.fadePosition) as any
    this.fadeDirection = (overrides.fadeDirection || this.fadeDirection) as any
    this._fade()

    document.body.removeEventListener('touchstart', this._touchHandler)
    document.body.removeEventListener('touchmove',  this._touchHandler)
    document.body.removeEventListener('touchend',   this._clearTouches)
    document.body.removeEventListener('touchcancel',this._clearTouches)
    if (this.canvas) {
      this.canvas.removeEventListener('mousemove', this._mouseHandler)
      this.canvas.removeEventListener('mouseout',  this._clearTouches)
      this.canvas.removeEventListener('click',     this._clickHandler)
    }
  }

  private _animate(){
    if (this.state !== 'stopped') {
      this._calculate()
      this._draw()
      ;(window.requestAnimationFrame || (fn => setTimeout(fn, 10)))(() => this._animate())
    } else this.emit('stopped')
  }

  // input handlers
  private get _mouseHandler(){
    return (e:MouseEvent) => {
      this.touches = [{
        x: (e as any).offsetX, y: (e as any).offsetY,
        z: 49 + (this.layerCount - 1) * this.layerDistance, force: 1
      }]
    }
  }
  private get _clickHandler(){
    return () => {
      const K = this.clickStrength
      this.origins.forEach(o => (o.z -= K))
      setTimeout(() => this.origins.forEach(o => (o.z += K)), 100)
    }
  }
  private get _touchHandler(){
    return (e:TouchEvent) => {
      this.touches = []
      const rect = this.canvas.getBoundingClientRect()
      for (let i=0;i<e.changedTouches.length;i++){
        const t = e.changedTouches[i]
        if ((t.target as any) === this.canvas) {
          this.touches.push({
            x: t.pageX - rect.left, y: t.pageY - rect.top,
            z: 49 + (this.layerCount - 1) * this.layerDistance,
            force: (t as any).force || 1
          })
          e.preventDefault()
        }
      }
    }
  }
  private get _clearTouches(){ return () => { this.touches = [] } }

  // bootstrap
  private _onImageLoaded(opts:NPOptions){
    this.imageWidth  = this.image.naturalWidth  || (this.image as any).width
    this.imageHeight = this.image.naturalHeight || (this.image as any).height
    this.imageRatio  = this.imageWidth / this.imageHeight

    this.width  ||= this.imageWidth
    this.height ||= this.imageHeight
    this.renderSize = (this.width + this.height) / 4
    if (this.srcImage) this.srcImage.style.display = 'none'

    this._initSettings(opts)
    this._initContext(opts)
    this._initResponsive(opts)
    this.start()
  }

  private _initImage(v:NPOptions){
    this.srcImage = v.image
    if (!this.srcImage && v.imageId) this.srcImage = document.getElementById(v.imageId) as HTMLImageElement
    this.imageUrl = v.imageUrl || this.srcImage?.src
    this.image = document.createElement('img')
    this.wrapperElement = v.wrapperElement || this.srcImage?.parentElement || undefined
    this.image.onload = () => this.emit('imageLoaded', v)
    this.image.crossOrigin = 'Anonymous'
    if (v.addTimestamp) this.imageUrl += (/\?/.test(this.imageUrl||'')?'&':'?') + 'd=' + Date.now()
    this.image.src = this.imageUrl || ''
  }

  private _initContext(v:NPOptions){
    this.canvas = v.canvas || document.createElement('canvas')
    if (!v.canvas && this.wrapperElement) this.wrapperElement.appendChild(this.canvas)
    this.context = (v.context as any)
    this.renderer = (v.renderer as any) || 'default'
  }

  private _defaultInitContext(){ this.context = this.context || this.canvas.getContext('2d')! }

  private _webglInitContext(){
    const gl = (this.context as WebGL2RenderingContext) || this.canvas.getContext('webgl2') || this.canvas.getContext('experimental-webgl')
    this.context = gl as any

    // shaders from nuxtlabs bundle
    const frag = `#version 300 es
precision highp float; in vec4 vColor; out vec4 fragColor; void main(){ fragColor = vColor; }`
    const vert = `#version 300 es
precision highp float;
in vec3 vertexPosition; in vec4 vertexColor; uniform vec3 vertexOffset;
uniform float pointSize; uniform float depth; vec3 mirror = vec3(1,-1,1);
uniform mat4 modelViewMatrix, perspectiveMatrix, rotationMatrix;
out vec4 vColor;
void main(){
  gl_Position = rotationMatrix * perspectiveMatrix * modelViewMatrix
              * vec4(mirror * vertexPosition + vertexOffset, vertexPosition.z);
  gl_PointSize = pointSize + max((log(vertexPosition.z) - 3.91) * depth, -pointSize + 1.0);
  vColor = vertexColor;
}`

    gl.viewport(0,0,this.width,this.height)

    const vs = gl.createShader(gl.VERTEX_SHADER)!; gl.shaderSource(vs, vert); gl.compileShader(vs)
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) console.log(gl.getShaderInfoLog(vs))
    const fs = gl.createShader(gl.FRAGMENT_SHADER)!; gl.shaderSource(fs, frag); gl.compileShader(fs)
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) console.log(gl.getShaderInfoLog(fs))

    this.program = gl.createProgram()!
    gl.attachShader(this.program, vs); gl.attachShader(this.program, fs); gl.linkProgram(this.program); gl.useProgram(this.program)

    this.vertexPosition = gl.getAttribLocation(this.program, 'vertexPosition')
    gl.enableVertexAttribArray(this.vertexPosition)
    this.vertexColor = gl.getAttribLocation(this.program, 'vertexColor')
    gl.enableVertexAttribArray(this.vertexColor)

    gl.clearColor(0,0,0,0)
    gl.enable(gl.BLEND); gl.disable(gl.DEPTH_TEST)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE)

    this.vertexBuffer = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)

    this.vertexOffset = gl.getUniformLocation(this.program,'vertexOffset')
    gl.uniform3f(this.vertexOffset, 0, 0, 1000)

    gl.vertexAttribPointer(this.vertexPosition, 3, gl.FLOAT, false, 28, 0)
    gl.vertexAttribPointer(this.vertexColor,    4, gl.FLOAT, false, 28, 12)

    this.uModelViewMatrix   = gl.getUniformLocation(this.program,'modelViewMatrix')
    this.uPerspectiveMatrix = gl.getUniformLocation(this.program,'perspectiveMatrix')
    this.uRotationMatrix    = gl.getUniformLocation(this.program,'rotationMatrix')
    this.uPointSize         = gl.getUniformLocation(this.program,'pointSize')
    this.uDepth             = gl.getUniformLocation(this.program,'depth')

    this._webglSetAttributes()
  }

  private _webglSetAttributes(){
    if (this._renderer !== 'webgl') return
    const gl = this.context as WebGL2RenderingContext

    const fov=1, aspect=this.canvas.width/this.canvas.height, near=10, far=100
    const top = near * Math.tan(fov * Math.PI / 360), bottom = -top
    const right = top * aspect, left = -right
    const modelView = new Float32Array([
      2*near/(right-left),0,(right+left)/(right-left),0,
      0,2*near/(top-bottom),(top+bottom)/(top-bottom),0,
      0,0,(far+near)/(far-near),2*far*near/(far-near),
      0,0,-1,0
    ])
    const perspective = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1])

    gl.viewport(0,0,this.width,this.height)
    gl.uniformMatrix4fv(this.uModelViewMatrix,false,modelView)
    gl.uniformMatrix4fv(this.uPerspectiveMatrix,false,perspective)
    gl.uniform1f(this.uPointSize, this.particleSize)
    gl.uniform1f(this.uDepth, this.depth)
    this._updateRotation()
  }

  private _updateRotation(){
    const cX=Math.cos(this.ne), sX=Math.sin(this.ne)
    const cY=Math.cos(this.ie), sY=Math.sin(this.ie)
    const rot = new Float32Array([
      cY,0,sY,0,
      0,cX,-sX,0,
      -cY*sX,sX,cX,0,
      0,0,0,1
    ])
    ;(this.context as WebGL2RenderingContext).uniformMatrix4fv(this.uRotationMatrix,false,rot)
  }

  private _webglRenderer(){
    const gl = this.context as WebGL2RenderingContext
    const data = new Float32Array(this.vertices as number[])
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.drawArrays(gl.POINTS, 0, this.particles.length)
    gl.flush()
  }

  private _defaultRenderer(){
    const ctx = this.context as CanvasRenderingContext2D
    const img = ctx.createImageData(this.width, this.height)
    const minZ = -Math.max(this.layerDistance * this.layerCount / 2, this.mouseForce)
    const maxZ = Math.max(this.layerDistance * this.layerCount / 2, this.mouseForce)

    for (let i=0;i<this.origins.length;i++){
      const o = this.origins[i], p = this.particles[i]
      if (p.isDead || p.isHidden) continue
      const x = p.x|0, y = p.y|0
      let A = o.color[3]
      if (this.alphaFade>0 && this.layerCount>1){
        const zt = Math.max(Math.min(p.z,maxZ),minZ) - minZ
        A = A*(1-this.alphaFade) + A*this.alphaFade*(zt/(maxZ-minZ))
        A = Math.max(Math.min(A|0,255),0)
      }
      const idx = (x + y*this.width)*4
      img.data[idx+0]=o.color[0]; img.data[idx+1]=o.color[1]; img.data[idx+2]=o.color[2]; img.data[idx+3]=A
    }
    ctx.putImageData(img,0,0)
  }

  // config + responsive
  private _initSettings(v:NPOptions){
    this.width = (v.width as any)*1 || this.width
    this.height= (v.height as any)*1 || this.height

    const conv = (val?:number|string)=> typeof val==='string' && /%$/.test(val) ? undefined : (val as any)*1
    this.maxWidth = conv(v.maxWidth); this.maxHeight = conv(v.maxHeight)
    this.minWidth = conv(v.minWidth); this.minHeight = conv(v.minHeight)

    this.alphaFade = 0.4
    this.gravity = (v.gravity as any)*1 || 0.08
    this.particleGap = (v.particleGap as any)*1 || 3
    this.particleSize = (v.particleSize as any)*1 || 1
    this.layerCount = (v.layerCount as any)*1 || 1
    this.depth = (v.depth as any)*1 || 1
    this.rotationDuration = (v.rotationDuration as any)*1 || 0

    this.growDuration   = (v.growDuration as any)*1 || 200
    this.waitDuration   = (v.waitDuration as any)*1 || 200
    this.shrinkDuration = (v.shrinkDuration as any)*1 || 200
    this.shrinkDistance = (v.shrinkDistance as any)*1 || 50

    this.threeDimensional = v.threeDimensional !== undefined && v.threeDimensional !== 'false' ? !!v.threeDimensional : false
    this.lifeCycle = v.lifeCycle !== undefined && v.lifeCycle !== 'false' ? !!v.lifeCycle : false

    this.layerDistance = v.layerDistance || this.particleGap
    this.initPosition  = (v.initPosition  as any) || 'random'
    this.initDirection = (v.initDirection as any) || 'random'
    this.fadePosition  = (v.fadePosition  as any) || 'none'
    this.fadeDirection = (v.fadeDirection as any) || 'none'

    this.noise = isNaN((v.noise as any)*1) ? 10 : (v.noise as any)*1
    this.disableInteraction = v.disableInteraction
    this.mouseForce = (v.mouseForce as any)*1 || 30
    this.clickStrength = (v.clickStrength as any)*1 || 0
    this.color = v.color
    this.colorArr = v.colorArr || this.colorArr
  }

  private _initResponsive(v:NPOptions){
    this.responsiveWidth = !!(this.wrapperElement && (v as any).responsiveWidth)
    if (this.responsiveWidth) {
      this.on('stopped', () => { this.width = (this.wrapperElement as HTMLElement).clientWidth; this.start() })
      this.wrapperElement!.addEventListener('resize', () => {
        if (this.width !== this.wrapperElement!.clientWidth) this.stop()
      })
      this.width = this.wrapperElement!.clientWidth
    }
  }

  // physics (builds vertices when webgl)
  private _calculate(){
    this.vertices = (this._renderer==='webgl') ? [] : false
    let survivors = 0
    for (let i=0;i<this.particles.length;i++){
      const o = this.origins[i], p = this.particles[i]

      let dx = o.x - p.x + (Math.random()-0.5)*this.noise
      let dy = o.y - p.y + (Math.random()-0.5)*this.noise
      let dz = o.z - p.z + (Math.random()-0.5)*this.noise/1000
      let dist = Math.sqrt(dx*dx+dy*dy+dz*dz)
      let pull = dist * 0.01
      p.vx += (pull*(dx/dist))*this.speed
      p.vy += (pull*(dy/dist))*this.speed
      p.vz += (pull*(dz/dist))*this.speed

      for (let t=0;t<this.touches.length;t++){
        const m = this.touches[t]
        dx = p.x - m.x; dy = p.y - m.y; dz = p.z - m.z
        dist = Math.sqrt(dx*dx+dy*dy+dz*dz)
        const rep = (this.mouseForce*m.force)/dist
        p.vx += (rep*(dx/dist))*this.speed
        p.vy += (rep*(dy/dist))*this.speed
        p.vz += (rep*(dz/dist))*this.speed
      }

      p.vx *= this.gravityFactor; p.vy *= this.gravityFactor; p.vz *= this.gravityFactor
      p.x += p.vx; p.y += p.vy; p.z += p.vz

      if (p.x<0 || p.x>=this.width || p.y<0 || p.y>=this.height){
        p.isHidden = true; if (this.state==='stopping') p.isDead = true
      } else {
        if (this.state==='stopping' && !p.isDead) survivors++
        p.isHidden = false
      }

      if (this.vertices){
        let vx = p.x - this.width/2, vy = p.y - this.height/2, vz = p.z
        let alpha = o.vertexColors[3]
        if (this.lifeCycle){
          o.tick += 1
          if (o.tick < this.growDuration) alpha *= (o.tick / this.growDuration)
          else {
            const W = o.tick - this.growDuration - this.waitDuration
            if (W>=0 && W<=this.shrinkDuration){
              const k = Math.sqrt(vx*vx + vy*vy + (vz-50)*(vz-50))
              const w = W / this.shrinkDuration
              vx += this.shrinkDistance*(vx/k)*w
              vy += this.shrinkDistance*(vy/k)*w
              vz += this.shrinkDistance*((vz-50)/k)*w
              alpha *= 1 - w
              if (W === this.shrinkDuration) o.tick = 0
            }
          }
        }
        ;(this.vertices as number[]).push(vx,vy,vz, o.vertexColors[0],o.vertexColors[1],o.vertexColors[2], alpha)
      }
    }
    if (this.state==='stopping' && survivors===0) this.state='stopped'
  }

  private _initParticles(){
    this.particles = []
    for (let i=0;i<this.origins.length;i++){
      const o = this.origins[i]; const p:Particle = {x:0,y:0,z:0,vx:0,vy:0,vz:0}
      this._initParticlePosition(o,p); this._initParticleDirection(p); this.particles.push(p)
    }
  }

  private _initParticlePosition(o:Origin, p:Particle){
    p.z = 0
    switch (this.initPosition){
      case 'random': p.x=Math.random()*this.width; p.y=Math.random()*this.height; break
      case 'top':    p.x=Math.random()*this.width*3 - this.width; p.y = -Math.random()*this.height; break
      case 'left':   p.x=-Math.random()*this.width; p.y = Math.random()*this.height*3 - this.height; break
      case 'bottom': p.x=Math.random()*this.width*3 - this.width; p.y = this.height + Math.random()*this.height; break
      case 'right':  p.x=this.width + Math.random()*this.width;  p.y = Math.random()*this.height*3 - this.height; break
      case 'misplaced': p.x = o.x + Math.random()*this.width*.3 - this.width*.1; p.y = o.y + Math.random()*this.height*.3 - this.height*.1; break
      default: p.x=o.x; p.y=o.y
    }
  }

  private _fade(){
    const modes = ['explode','top','left','bottom','right']
    this.state = (modes as any).includes(this.fadePosition) ? 'stopping' : 'stopped'
    if (!this.origins) return
    for (let i=0;i<this.origins.length;i++){ this._fadeOriginPosition(this.origins[i]); this._fadeOriginDirection(this.particles[i]) }
  }
  private _fadeOriginPosition(o:Origin){
    switch (this.fadePosition){
      case 'random': o.x=Math.random()*this.width*2 - this.width; o.y=Math.random()*this.height*2 - this.height; if (o.x>0) o.x+=this.width; if (o.y>0) o.y+=this.height; break
      case 'top':    o.x=Math.random()*this.width*3 - this.width; o.y=-Math.random()*this.height; break
      case 'left':   o.x=-Math.random()*this.width; o.y=Math.random()*this.height*3 - this.height; break
      case 'bottom': o.x=Math.random()*this.width*3 - this.width; o.y=this.height + Math.random()*this.height; break
      case 'right':  o.x=this.width + Math.random()*this.width; o.y=Math.random()*this.height*3 - this.height; break
    }
  }
  private _initParticleDirection(p:Particle){
    p.vz=0
    const kick = (ang:number, y:number)=>{ p.vx=this.width*y*Math.sin(ang)*.1; p.vy=this.height*y*Math.cos(ang)*.1 }
    switch (this.initDirection){
      case 'random': kick(Math.random()*Math.PI*2, Math.random()); break
      case 'top':    kick(Math.random()*Math.PI - Math.PI/2, Math.random()); break
      case 'left':   kick(Math.random()*Math.PI + Math.PI,   Math.random()); break
      case 'bottom': kick(Math.random()*Math.PI + Math.PI/2, Math.random()); break
      case 'right':  kick(Math.random()*Math.PI,              Math.random()); break
      default: p.vx=0; p.vy=0
    }
  }
  private _fadeOriginDirection(p:Particle){
    const add=(ang:number,y:number)=>{ p.vx+=this.width*y*Math.sin(ang)*.1; p.vy+=this.height*y*Math.cos(ang)*.1 }
    switch (this.fadeDirection){
      case 'random': add(Math.random()*Math.PI*2,Math.random()); break
      case 'top':    add(Math.random()*Math.PI - Math.PI/2,Math.random()); break
      case 'left':   add(Math.random()*Math.PI + Math.PI,Math.random()); break
      case 'bottom': add(Math.random()*Math.PI + Math.PI/2,Math.random()); break
      case 'right':  add(Math.random()*Math.PI,Math.random()); break
      default: p.vx=0; p.vy=0
    }
  }

  private _initOrigins(){
    const off = document.createElement('canvas')
    const ratio = Math.min(this.width, this.maxWidth ?? Infinity) / Math.min(this.height, this.maxHeight ?? Infinity)
    if (ratio < this.imageRatio){
      this.renderWidth = ~~Math.min(this.width||Infinity, this.minWidth||this.imageWidth||Infinity, this.maxWidth||Infinity)
      this.renderHeight = ~~(this.renderWidth / this.imageRatio)
    } else {
      this.renderHeight = ~~Math.min(this.height||Infinity, this.minHeight||this.imageHeight||Infinity, this.maxHeight||Infinity)
      this.renderWidth = ~~(this.renderHeight * this.imageRatio)
    }
    this.offsetX = ~~((this.width - this.renderWidth)/2)
    this.offsetY = ~~((this.height - this.renderHeight)/2)

    off.width = this.renderWidth; off.height = this.renderHeight
    const c2 = off.getContext('2d')!
    c2.drawImage(this.image, 0, 0, this.renderWidth, this.renderHeight)
    const data = c2.getImageData(0,0,this.renderWidth,this.renderHeight).data

    this.origins = []
    const cycle = this.growDuration + this.waitDuration + this.shrinkDuration
    for (let x=0;x<this.renderWidth;x+=this.particleGap){
      for (let y=0;y<this.renderHeight;y+=this.particleGap){
        const idx = (x + y*this.renderWidth)*4
        const A = data[idx+3]
        if (A>0){
          const seed = Math.random(); const tick0 = -Math.floor(seed*cycle)
          if (this.colorArr){
            for (let r=0;r<this.layerCount;r++){
              this.origins.push({
                x:this.offsetX+x, y:this.offsetY+y, z:r*this.layerDistance + 50,
                color:this.colorArr, tick:tick0, seed, vertexColors:this.colorArr.map(v=>v/255)
              } as any)
            }
          } else {
            const R=data[idx], G=data[idx+1], B=data[idx+2]
            for (let r=0;r<this.layerCount;r++){
              this.origins.push({
                x:this.offsetX+x, y:this.offsetY+y, z:r*this.layerDistance + 50,
                color:[R,G,B,A], tick:tick0, seed, vertexColors:[R/255,G/255,B/255,A/255]
              } as any)
            }
          }
        }
      }
    }
    this.speed = Math.log(this.origins.length)/10
    this.gravityFactor = 1 - this.gravity * this.speed
  }

  private _parseColor(s?:string){
    if (!s) return
    const t = s.replace(' ',''); let m:RegExpExecArray|null
    if (m=/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(t)) return [parseInt(m[1],16),parseInt(m[2],16),parseInt(m[3],16)]
    if (m=/^#([\da-f])([\da-f])([\da-f])$/i.exec(t)) return [17*parseInt(m[1],16),17*parseInt(m[2],16),17*parseInt(m[3],16)]
    if (m=/^rgba\((\d+),(\d+),(\d+),(\d+|\d*\.\d+)\)$/i.exec(t)) return [+m[1],+m[2],+m[3],+m[4]]
    if (m=/^rgb\((\d+),(\d+),(\d+)\)$/i.exec(t)) return [+m[1],+m[2],+m[3]]
  }
}
