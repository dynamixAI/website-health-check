// The loading indicator: the glossy 3D ring being chipped away as it loads.
// A pickaxe strikes the bottom of the ring; the ring erodes from full (0%) to
// nothing (100%), with chunks breaking off and piling up below. Same ray-marched
// shader family as the background ring, so it's real 3D with no library.
// Exposes window.LoaderRing with spin / setProgress / stop.

window.LoaderRing = (function () {
  // portrait buffer, scaled to the element by CSS; soft shapes so low res is fine
  const W = 340;
  const H = 420;

  let gl = null;
  let prog = null;
  let uRes, uG, uT;            // uniform locations
  let raf = 0;
  let mode = 'idle';           // 'idle' | 'spin' | 'progress'
  let value = 0;               // eroded fraction actually drawn
  let target = 0;              // where value is heading in progress mode
  let start = 0;
  let reduce = false;

  const vert = 'attribute vec2 p; void main(){ gl_Position = vec4(p,0.0,1.0); }';

  const frag = `
precision highp float;
uniform vec2 uRes;
uniform float uG;   // progress 0..1 (how much of the ring is chipped away)
uniform float uT;   // time seconds

#define TAU 6.2831853
#define PI 3.14159265
const float TUBE = 0.17;
const float TILT = 0.52;

mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }
float sdCap(vec3 p, vec3 a, vec3 b, float r){
  vec3 pa=p-a, ba=b-a; float h=clamp(dot(pa,ba)/dot(ba,ba),0.0,1.0);
  return length(pa-ba*h)-r;
}
float sdBox(vec3 p, vec3 b){ vec3 q=abs(p)-b; return length(max(q,0.0))+min(max(q.x,max(q.y,q.z)),0.0); }
float sdRoundCone(vec3 p, vec3 a, vec3 b, float r1, float r2){
  vec3 ba=b-a; float l2=dot(ba,ba); float rr=r1-r2; float a2=l2-rr*rr; float il2=1.0/l2;
  vec3 pa=p-a; float y=dot(pa,ba); float z=y-l2; vec3 x0=pa*l2-ba*y;
  float x2=dot(x0,x0); float y2=y*y*l2; float z2=z*z*l2;
  float k=sign(rr)*rr*rr*x2;
  if(sign(z)*a2*z2>k) return sqrt(x2+z2)*il2 - r2;
  if(sign(y)*a2*y2<k) return sqrt(x2+y2)*il2 - r1;
  return (sqrt(x2*a2*il2)+y*rr)*il2 - r1;
}
float hash(float n){ return fract(sin(n)*43758.5453123); }

// the pick lifts slowly then strikes fast, on a loop
float swingAngle(float t){
  float ph = fract(t*1.3);
  float up = smoothstep(0.0,0.6,ph);
  float down = smoothstep(0.6,0.78,ph);
  return mix(0.0,0.7,up) - mix(0.0,0.95,down);
}

// scene: (distance, id) ; id 1 = ring/chunks/pile (glossy blue), 2 = pick (metal)
vec2 map(vec3 p){
  float S = clamp(1.0 - uG, 0.0, 1.0) * TAU;     // remaining arc length
  float rotateRing = S + PI*0.5;                 // keep the chipped end at the TOP

  vec3 rp = p; rp.yz *= rot(TILT);               // tilt into the ring's plane

  // the ring, as a shrinking arc eaten from the bottom
  vec3 lp = rp; lp.xy *= rot(-rotateRing);
  float ang = atan(lp.y, lp.x);
  float d2 = mod(ang + TAU, TAU);
  float lo = TAU - S;
  vec2 q = vec2(length(lp.xy) - 1.0, lp.z);
  float dtube = length(q) - TUBE;
  vec3 eF = vec3(cos(-S), sin(-S), 0.0);
  vec3 eC = vec3(1.0, 0.0, 0.0);
  float dcap = min(length(lp - eF), length(lp - eC)) - TUBE;
  float dring = (S <= 0.002) ? 1e3 : (d2 >= lo ? dtube : dcap);

  // pickaxe matching the reference: wood handle, copper collar, steel head
  // with a long sharp point one side and a short chisel the other
  float sw = swingAngle(uT);
  vec3 piv = vec3(-0.70, 2.30, 0.18);               // pivot above-left, swinging down
  vec3 pp = rp - piv; pp.xy *= rot(sw);
  vec3 B = vec3(0.70, -1.30, -0.08);                // eye lands at the top rim (0,1,0)
  vec3 hdir = normalize(B);
  float dhandle = sdCap(pp, vec3(0.0), B*0.99, 0.055);
  float dcollar = sdCap(pp, B - hdir*0.10, B + hdir*0.05, 0.093);                 // copper band
  float point  = sdRoundCone(pp, B, B + vec3(0.10, -0.56, 0.03), 0.082, 0.011);  // long point, driving down
  float chisel = sdRoundCone(pp, B, B + vec3(-0.18, 0.30, -0.03), 0.088, 0.05);  // short blunt end
  float dhead = min(point, chisel);

  // chunks breaking off at the chip point and falling
  float dchunk = 1e3;
  vec3 spawn = vec3(0.0, 1.0, 0.12);           // chips break off the top rim
  for(int i=0;i<4;i++){
    float sd = float(i);
    float life = fract(uT*0.8 + hash(sd)*0.97);
    float grow = clamp(uG*4.0, 0.0, 1.0);
    float sz = (0.07 + 0.03*hash(sd+7.0)) * grow;
    vec3 pos = spawn + vec3((hash(sd+1.0)-0.5)*0.6*life, -2.6*life, (hash(sd+4.0)-0.5)*0.15);
    vec3 bp = rp - pos; bp.xy *= rot(uT*3.0 + sd*2.0); bp.yz *= rot(uT*2.3 + sd);
    dchunk = min(dchunk, sdBox(bp, vec3(sz)));
  }

  // the pile below: every chip settles into a heap that grows from the floor up,
  // wide at the base and narrowing toward the top as more is chipped away
  float dpile = 1e3;
  for(int i=0;i<20;i++){
    float sd = float(i) + 20.0;
    float fi = float(i)/20.0;                   // 0 = first/lowest, 1 = last/top
    if(uG > fi*0.97){
      vec3 pp2 = vec3((hash(sd)-0.5)*1.15*(1.0 - fi*0.8),
                      -1.95 + fi*0.5 + (hash(sd+2.0)-0.5)*0.04,
                      (hash(sd+3.0)-0.5)*0.34*(1.0 - fi*0.5));
      vec3 bp = rp - pp2; bp.xy *= rot(hash(sd+5.0)*6.28); bp.yz *= rot(hash(sd+6.0)*6.28);
      dpile = min(dpile, sdBox(bp, vec3(0.08)));
    }
  }

  float dpart = min(dchunk, dpile);
  float d = dring; float id = 1.0;
  if(dpart < d){ d = dpart; }
  if(dhead < d){ d = dhead; id = 2.0; }       // steel
  if(dhandle < d){ d = dhandle; id = 3.0; }   // wood
  if(dcollar < d){ d = dcollar; id = 4.0; }   // copper
  return vec2(d, id);
}

vec3 normalAt(vec3 p){
  vec2 e = vec2(0.0015, 0.0);
  return normalize(vec3(
    map(p+e.xyy).x - map(p-e.xyy).x,
    map(p+e.yxy).x - map(p-e.yxy).x,
    map(p+e.yyx).x - map(p-e.yyx).x));
}

void main(){
  vec2 uv = (gl_FragCoord.xy - uRes*vec2(0.5,0.64)) / (uRes.y*0.185);
  vec3 ro = vec3(0.0, 0.0, 3.6);
  vec3 rd = normalize(vec3(uv, -2.9));

  float t = 0.0; vec2 h = vec2(1.0, 0.0); float near = 9.0;
  for(int i=0;i<90;i++){
    vec3 pos = ro + rd*t;
    h = map(pos);
    near = min(near, h.x);
    if(h.x < 0.001 || t > 7.0) break;
    t += h.x*0.85;
  }

  vec3 blue = vec3(0.2,0.33,1.0);
  vec3 col = vec3(0.0); float a = 0.0;
  if(h.x < 0.001){
    vec3 pos = ro + rd*t;
    vec3 n = normalAt(pos);
    vec3 r = reflect(rd, n);
    vec3 light = normalize(vec3(0.15,1.0,0.5));
    float fres = pow(1.0 - max(dot(n,-rd),0.0), 3.0);
    float spec = pow(max(dot(r,light),0.0), 70.0);
    float soft = pow(max(dot(r,light),0.0), 8.0);
    if(h.y < 1.5){
      col = vec3(0.012,0.016,0.05);
      col += blue*0.55*smoothstep(0.1,-0.9,r.y);
      col += blue*0.95*fres;
      col += vec3(0.85,0.9,1.0)*(spec*1.6 + soft*0.12);
    } else if(h.y < 2.5){
      float diff = max(dot(n,light),0.0);        // steel head
      col = vec3(0.14,0.15,0.18) + vec3(0.40,0.42,0.48)*diff;
      col += vec3(1.0)*spec*1.9;
      col += vec3(0.7,0.8,1.0)*fres*0.35;
    } else if(h.y < 3.5){
      float diff = max(dot(n,light),0.0);        // wooden handle
      col = vec3(0.22,0.14,0.07) + vec3(0.34,0.22,0.11)*diff;
      col += vec3(1.0,0.92,0.8)*spec*0.5;
    } else {
      float diff = max(dot(n,light),0.0);        // copper collar
      col = vec3(0.42,0.20,0.06) + vec3(0.60,0.32,0.12)*diff;
      col += vec3(1.0,0.85,0.6)*spec*1.1;
    }
    a = 1.0;
  } else {
    float g = exp(-near*10.0)*0.16;
    col = blue*g; a = g;
  }
  gl_FragColor = vec4(col, a);
}`;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  }

  // set up the canvas and shader once; returns false if WebGL isn't available
  function mount(canvas) {
    if (!canvas || gl) return false;
    canvas.width = W;
    canvas.height = H;
    gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false });
    if (!gl) { gl = null; return false; }

    prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vert));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, frag));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { gl = null; return false; }

    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    uRes = gl.getUniformLocation(prog, 'uRes');
    uG = gl.getUniformLocation(prog, 'uG');
    uT = gl.getUniformLocation(prog, 'uT');
    gl.uniform2f(uRes, W, H);
    gl.viewport(0, 0, W, H);

    reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    start = performance.now();
    return true;
  }

  function draw() {
    if (!gl) return;
    const t = reduce ? 0.7 : (performance.now() - start) / 1000;
    if (mode === 'progress') value += (target - value) * 0.12;   // ease toward the real %
    gl.uniform1f(uG, Math.max(0, Math.min(1, value)));
    gl.uniform1f(uT, t);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function loop() {
    draw();
    raf = requestAnimationFrame(loop);
  }

  // start the loop, or draw a single frame if motion is reduced
  function run() {
    if (!gl) return;
    if (reduce) { draw(); return; }
    if (!raf) raf = requestAnimationFrame(loop);
  }

  // waiting with no known progress: the ring stays whole, the pick taps away
  function spin() { mode = 'spin'; value = 0; target = 0; run(); }

  function setProgress(frac) {
    mode = 'progress';
    target = Math.max(0, Math.min(1, frac));
    run();
    if (reduce) { value = target; draw(); }
  }

  function stop() {
    mode = 'idle';
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
  }

  return { mount, spin, setProgress, stop };
})();
