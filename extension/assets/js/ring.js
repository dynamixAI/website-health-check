// The glossy 3D ring behind the page: the "AI" ring from the logo, with its slash cut.
// Drawn with WebGL in a small shader, so there's no 3D library to download.
// It turns slowly, and turns further as you scroll. If WebGL isn't available, nothing is drawn.

{
  const canvas = document.createElement("canvas");
  canvas.className = "ring-canvas";
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false });

  if (gl) {
    document.body.prepend(canvas);

    const vert = `attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

    const frag = `
precision highp float;
uniform vec2 uC;      // ring centre, in canvas pixels
uniform float uR;     // ring size, in canvas pixels
uniform float uT;     // time
uniform float uS;     // scroll

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

float ring(vec3 p) {
  // tilt and spin
  p.yz *= rot(1.05 + 0.18 * sin(uT * 0.25) + uS * 0.0004);
  p.xz *= rot(uT * 0.12 + uS * 0.0012);
  p.xy *= rot(0.25 * sin(uT * 0.18));
  // the ring itself
  vec2 q = vec2(length(p.xz) - 1.0, p.y);
  float d = length(q) - 0.2;
  // the slash cut, on one side only
  vec3 n = normalize(vec3(0.85, 0.55, 0.35));
  vec3 t = normalize(cross(n, vec3(0.0, 1.0, 0.0)));
  float cut = max(abs(dot(p, n)) - 0.05, -dot(p, t));
  return max(d, -cut);
}

vec3 normalAt(vec3 p) {
  vec2 e = vec2(0.002, 0.0);
  return normalize(vec3(ring(p + e.xyy) - ring(p - e.xyy), ring(p + e.yxy) - ring(p - e.yxy), ring(p + e.yyx) - ring(p - e.yyx)));
}

void main() {
  vec2 uv = (gl_FragCoord.xy - uC) / uR;
  if (length(uv) > 1.75) { gl_FragColor = vec4(0.0); return; }

  vec3 ro = vec3(0.0, 0.0, 3.4);
  vec3 rd = normalize(vec3(uv, -2.7));
  float t = 0.0, d = 1.0, near = 9.0;
  for (int i = 0; i < 72; i++) {
    d = ring(ro + rd * t);
    near = min(near, d);
    if (d < 0.001 || t > 6.0) break;
    t += d * 0.9;
  }

  vec3 blue = vec3(0.2, 0.33, 1.0);
  if (d < 0.001) {
    vec3 p = ro + rd * t;
    vec3 n = normalAt(p);
    vec3 r = reflect(rd, n);
    vec3 light = normalize(vec3(0.1, 1.0, 0.45));     // the spotlight, from above
    float fres = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    float spec = pow(max(dot(r, light), 0.0), 70.0);
    float soft = pow(max(dot(r, light), 0.0), 8.0);
    // a dark glossy body that picks up blue from below and white from the lamp above
    vec3 col = vec3(0.012, 0.016, 0.05);
    col += blue * 0.55 * smoothstep(0.1, -0.9, r.y);
    col += blue * 0.9 * fres;
    col += vec3(0.85, 0.9, 1.0) * (spec * 1.6 + soft * 0.12);
    col += vec3(0.75, 0.82, 1.0) * 0.5 * smoothstep(0.985, 1.0, abs(r.x * 0.6 + r.z * 0.8));
    gl_FragColor = vec4(col, 1.0);
  } else {
    // soft blue glow around the ring
    float g = exp(-near * 7.0) * 0.35;
    gl_FragColor = vec4(blue * g, g);
  }
}`;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vert));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, frag));
    gl.linkProgram(prog);

    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      canvas.remove();
    } else {
      gl.useProgram(prog);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, "p");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      const uC = gl.getUniformLocation(prog, "uC");
      const uR = gl.getUniformLocation(prog, "uR");
      const uT = gl.getUniformLocation(prog, "uT");
      const uS = gl.getUniformLocation(prog, "uS");

      // drawn at a lower resolution and scaled up: the ring is soft, so nobody can tell, and phones stay cool
      const scale = Math.min(devicePixelRatio || 1, 1.5) * 0.75;
      let w = 0, h = 0;
      const resize = () => {
        w = Math.round(innerWidth * scale);
        h = Math.round(innerHeight * scale);
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      };
      resize();
      addEventListener("resize", resize);

      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const start = performance.now();
      const draw = () => {
        const wide = innerWidth > 900;
        // sits to the right on big screens, lower down on phones
        const cx = w * (wide ? 0.7 : 0.62);
        const cy = h * (wide ? 0.5 : 0.42);
        gl.uniform2f(uC, cx, cy);
        gl.uniform1f(uR, Math.min(w, h) * (wide ? 0.42 : 0.5));
        gl.uniform1f(uT, reduce ? 0 : (performance.now() - start) / 1000);
        gl.uniform1f(uS, reduce ? 0 : scrollY);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      if (reduce) {
        draw();
        addEventListener("resize", draw);
      } else {
        const loop = () => { draw(); requestAnimationFrame(loop); };
        requestAnimationFrame(loop);
      }
    }
  }
}
