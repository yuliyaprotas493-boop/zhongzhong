// A damped height field on a shallow rectangular pool. No DOM, allocations
// per step, or wall time in the integrator; rows at the edges absorb wakes.
export class WaterSurface {
  height: Float32Array
  private previous: Float32Array
  private readonly damping: Float32Array

  constructor(readonly width: number, readonly rows: number) {
    this.height = new Float32Array(width * rows)
    this.previous = new Float32Array(width * rows)
    this.damping = new Float32Array(width * rows)
    for (let y=1; y<rows-1; y++) for (let x=1; x<width-1; x++) {
      const edge = Math.min(x,y,width-1-x,rows-1-y,8)
      this.damping[y*width+x] = .955 - .32 * (1-edge/8)**2
    }
  }

  // Deposit a smooth, compact pulse instead of pinning a vertex.
  touch(u: number, v: number, amount=1, radius=4) {
    const cx = u*(this.width-1), cy = v*(this.rows-1)
    for (let y=Math.max(1,Math.floor(cy-radius)); y<=Math.min(this.rows-2,cy+radius); y++) {
      for (let x=Math.max(1,Math.floor(cx-radius)); x<=Math.min(this.width-2,cx+radius); x++) {
        const t=1-((x-cx)**2+(y-cy)**2)/(radius*radius)
        if (t<=0) continue
        const i=y*this.width+x
        this.height[i]=Math.max(-3,Math.min(3,this.height[i]+t*t*amount))
      }
    }
  }

  step() {
    const {height:h, previous:p, width:w, rows, damping}=this
    // 2-D five point Laplacian, squared Courant number 0.36 (< 1/2).
    for (let y=1; y<rows-1; y++) {
      const end=(y+1)*w-1
      for(let i=y*w+1; i<end; i++) {
        const a=h[i]
        const curvature=h[i-1]+h[i+1]+h[i-w]+h[i+w]-4*a
        p[i]=a+(a-p[i])*damping[i]+.36*curvature
      }
    }
    this.previous=h
    this.height=p
  }
}
