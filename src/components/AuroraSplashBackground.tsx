import { useEffect, useRef } from 'react'

const INK_COLS = ['#19c9a0', '#5b4bff', '#e0479e', '#ffb020', '#22b8ff', '#ff5a5f'] as const
const BG_PARALLAX_K = [40, -35, 60, -50, 30] as const

const rgb = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number]
const colour = (): [number, number, number] => rgb(INK_COLS[Math.floor(performance.now() / 450) % INK_COLS.length])

interface TargetBuffer {
  tex: WebGLTexture
  f: WebGLFramebuffer
  w: number
  h: number
}

interface DoubleBuffer {
  r: TargetBuffer
  w: TargetBuffer
  swap(): void
}

export default function AuroraSplashBackground() {
  const bgRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const bgEl = bgRef.current
    const c = canvasRef.current
    if (!bgEl || !c) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const blobs = bgEl.querySelectorAll<HTMLElement>('i')

    const onAuroraMove = (e: PointerEvent) => {
      const X = e.clientX / window.innerWidth - 0.5
      const Y = e.clientY / window.innerHeight - 0.5
      blobs.forEach((b, i) => {
        const k = BG_PARALLAX_K[i]
        b.style.translate = `${X * k}vw ${Y * k}vh`
      })
    }

    if (!reducedMotion) {
      window.addEventListener('pointermove', onAuroraMove)
    }

    const gl = c.getContext('webgl2')
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
      return () => {
        if (!reducedMotion) {
          window.removeEventListener('pointermove', onAuroraMove)
        }
      }
    }

    let asp = window.innerWidth / Math.max(window.innerHeight, 1)
    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      c.width = Math.max(1, Math.round(window.innerWidth * dpr))
      c.height = Math.max(1, Math.round(window.innerHeight * dpr))
      asp = window.innerWidth / Math.max(window.innerHeight, 1)
    }
    syncSize()

    const shaders: WebGLShader[] = []
    const programs: WebGLProgram[] = []
    const textures: WebGLTexture[] = []
    const framebuffers: WebGLFramebuffer[] = []

    const head = '#version 300 es\nprecision highp float;'
    const sh = (t: number, s: string): WebGLShader => {
      const o = gl.createShader(t)!
      gl.shaderSource(o, head + s)
      gl.compileShader(o)
      shaders.push(o)
      return o
    }
    const vs = sh(gl.VERTEX_SHADER, 'in vec2 p;out vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0,1);}')
    const prog = (body: string): WebGLProgram => {
      const p = gl.createProgram()!
      gl.attachShader(p, vs)
      gl.attachShader(
        p,
        sh(
          gl.FRAGMENT_SHADER,
          'in vec2 v;out vec4 o;uniform sampler2D A,B;uniform vec2 t,a,b;uniform vec3 col;uniform float k;' +
            'vec4 L(sampler2D s){return texture(s,v-vec2(t.x,0));}vec4 R(sampler2D s){return texture(s,v+vec2(t.x,0));}' +
            'vec4 D(sampler2D s){return texture(s,v-vec2(0,t.y));}vec4 U(sampler2D s){return texture(s,v+vec2(0,t.y));}void main(){' +
            body +
            '}',
        ),
      )
      gl.bindAttribLocation(p, 0, 'p')
      gl.linkProgram(p)
      programs.push(p)
      return p
    }

    const splat = prog(
      'vec2 s=vec2(' +
        asp.toFixed(4) +
        ',1),q=(v-a)*s,d=(b-a)*s;float h=clamp(dot(q,d)/max(dot(d,d),1e-8),0.,1.);vec2 e=q-d*h;o=texture(A,v)+vec4(col*exp(-dot(e,e)/k),0);',
    )
    const adv = prog('o=texture(B,v-texture(A,v).xy*t*.016)/(1.+k*.016);')
    const curl = prog('o=vec4(.5*(R(A).y-L(A).y-U(A).x+D(A).x));')
    const vort = prog(
      'vec2 f=.5*vec2(abs(U(B).x)-abs(D(B).x),abs(R(B).x)-abs(L(B).x));f/=length(f)+1e-4;f*=k*texture(B,v).x;f.y*=-1.;o=vec4(clamp(texture(A,v).xy+f*.016,-1000.,1000.),0,1);',
    )
    const dvg = prog('o=vec4(.5*(R(A).x-L(A).x+U(A).y-D(A).y));')
    const pres = prog('o=vec4((L(A).x+R(A).x+U(A).x+D(A).x-texture(B,v).x)*.25);')
    const grad = prog('o=vec4(texture(B,v).xy-vec2(R(A).x-L(A).x,U(A).x-D(A).x),0,1);')
    const show = prog(
      'vec3 x=texture(A,v).rgb;float dx=length(R(A).rgb)-length(L(A).rgb),dy=length(U(A).rgb)-length(D(A).rgb);x*=clamp(normalize(vec3(dx,dy,length(t))).z+.7,.7,1.);float m=clamp(max(x.r,max(x.g,x.b)),0.,1.);o=vec4(min(x,vec3(m)),m);',
    )

    const quadBuf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

    const make = (base: number): TargetBuffer => {
      const w = Math.max(1, Math.round(base * Math.max(asp, 1)))
      const h = Math.max(1, Math.round(base * Math.max(1 / asp, 1)))
      const tex = gl.createTexture()!
      textures.push(tex)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h)
      for (const q of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) {
        gl.texParameteri(gl.TEXTURE_2D, q, gl.CLAMP_TO_EDGE)
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      const f = gl.createFramebuffer()!
      framebuffers.push(f)
      gl.bindFramebuffer(gl.FRAMEBUFFER, f)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
      return { tex, f, w, h }
    }

    const pair = (n: number): DoubleBuffer => ({
      r: make(n),
      w: make(n),
      swap() {
        ;[this.r, this.w] = [this.w, this.r]
      },
    })

    const vel = pair(128)
    const dye = pair(1024)
    const prs = pair(128)
    const cu = make(128)
    const dv = make(128)

    function run(
      p: WebGLProgram,
      out: TargetBuffer | null,
      A: TargetBuffer | null,
      B?: TargetBuffer | null,
      u: Record<string, number | number[]> = {},
    ) {
      gl!.useProgram(p)
      const at = (n: string) => gl!.getUniformLocation(p, n)
      ;[A, B].forEach((s, i) => {
        if (!s) return
        gl!.activeTexture(gl!.TEXTURE0 + i)
        gl!.bindTexture(gl!.TEXTURE_2D, s.tex)
        gl!.uniform1i(at(i ? 'B' : 'A'), i)
      })
      gl!.activeTexture(gl!.TEXTURE0)
      const g = p === show ? dye.r : vel.r
      gl!.uniform2f(at('t'), 1 / g.w, 1 / g.h)
      for (const n in u) {
        const x = u[n]
        if (Array.isArray(x)) {
          if (x.length === 3) gl!.uniform3fv(at(n), x)
          else if (x.length === 2) gl!.uniform2fv(at(n), x)
        } else {
          gl!.uniform1f(at(n), x)
        }
      }
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, out ? out.f : null)
      gl!.viewport(0, 0, out ? out.w : c!.width, out ? out.h : c!.height)
      gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4)
    }

    function ink(a: [number, number], b: [number, number], push: [number, number], col: [number, number, number], k: number) {
      run(splat, vel.w, vel.r, null, { a, b, col: [push[0], push[1], 0], k })
      vel.swap()
      run(splat, dye.w, dye.r, null, { a, b, col, k })
      dye.swap()
    }

    let last: [number, number] | undefined
    const pos = (e: PointerEvent): [number, number] => [e.clientX / window.innerWidth, 1 - e.clientY / window.innerHeight]

    const onInkMove = (e: PointerEvent) => {
      const p = pos(e)
      if (last) {
        ink(
          last,
          p,
          [(p[0] - last[0]) * 6000, (p[1] - last[1]) * 6000],
          colour().map((x) => x * 0.3) as [number, number, number],
          0.0015,
        )
      }
      last = p
    }

    const onInkDown = (e: PointerEvent) => {
      const p = pos(e)
      for (let i = 0; i < 9; i++) {
        const g = i * 0.698
        const d: [number, number] = [Math.cos(g), Math.sin(g)]
        const q: [number, number] = [p[0] + (d[0] * 0.02) / asp, p[1] + d[1] * 0.02]
        ink(p, q, [d[0] * 700, d[1] * 700], rgb(INK_COLS[i % 6]).map((x) => x * 0.5) as [number, number, number], 0.0004)
      }
    }

    window.addEventListener('pointermove', onInkMove)
    window.addEventListener('pointerdown', onInkDown)
    window.addEventListener('resize', syncSize)

    let active = true
    let rafId = 0
    const frame = () => {
      if (!active) return
      run(curl, cu, vel.r)
      run(vort, vel.w, vel.r, cu, { k: 30 })
      vel.swap()
      run(dvg, dv, vel.r)
      for (let i = 0; i < 20; i++) {
        run(pres, prs.w, prs.r, dv)
        prs.swap()
      }
      run(grad, vel.w, prs.r, vel.r)
      vel.swap()
      run(adv, vel.w, vel.r, vel.r, { k: 0.6 })
      vel.swap()
      run(adv, dye.w, vel.r, dye.r, { k: 1.8 })
      dye.swap()
      run(show, null, dye.r)
      rafId = requestAnimationFrame(frame)
    }
    rafId = requestAnimationFrame(frame)

    return () => {
      active = false
      cancelAnimationFrame(rafId)
      if (!reducedMotion) {
        window.removeEventListener('pointermove', onAuroraMove)
      }
      window.removeEventListener('pointermove', onInkMove)
      window.removeEventListener('pointerdown', onInkDown)
      window.removeEventListener('resize', syncSize)

      textures.forEach((tex) => gl.deleteTexture(tex))
      framebuffers.forEach((fb) => gl.deleteFramebuffer(fb))
      if (quadBuf) gl.deleteBuffer(quadBuf)
      programs.forEach((p) => gl.deleteProgram(p))
      shaders.forEach((s) => gl.deleteShader(s))
    }
  }, [])

  return (
    <>
      <div id="bg" ref={bgRef} aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <i />
      </div>
      <canvas
        id="ink"
        ref={canvasRef}
        aria-hidden="true"
        style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 50 }}
      />
    </>
  )
}
