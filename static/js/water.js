"use strict";
/* 물결 배경. 낮은 해상도로 초당 30번까지만 그린다.
   창이 뒤로 가거나 숨으면 멈추고, WebGL이 없으면 CSS 그라데이션만 남는다. */
(() => {
  const c = document.getElementById("water"), g = c && c.getContext("webgl", { alpha: true, premultipliedAlpha: false, antialias: false });
  if (!g) return;
  const shader = (type, src) => { const s = g.createShader(type); g.shaderSource(s, src); g.compileShader(s); return s; };
  const prog = g.createProgram();
  g.attachShader(prog, shader(g.VERTEX_SHADER, "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}"));
  g.attachShader(prog, shader(g.FRAGMENT_SHADER, `precision highp float;uniform vec2 r;uniform float t,k;
    void main(){vec2 p=mod(gl_FragCoord.xy/r.y*7.5,6.2832)-250.;vec2 i=p;float c=1.;
    for(int n=0;n<4;n++){float s=t*(1.-3.5/float(n+1));i=p+vec2(cos(s-i.x)+sin(s+i.y),sin(s-i.y)+cos(s+i.x));c+=1./length(vec2(p.x/(sin(i.x+s)/.005),p.y/(cos(i.y+s)/.005)));}
    c=1.17-pow(c/4.,1.4);float a=clamp(pow(abs(c),8.),0.,1.);gl_FragColor=vec4(mix(vec3(1.),vec3(.45,.78,1.),k),a*mix(.75,.22,k));}`));
  g.bindAttribLocation(prog, 0, "p");
  g.linkProgram(prog);
  if (!g.getProgramParameter(prog, g.LINK_STATUS)) return;
  g.useProgram(prog);
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
  g.enableVertexAttribArray(0);
  g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
  const at = (n) => g.getUniformLocation(prog, n), r = at("r"), t = at("t"), k = at("k");
  const still = matchMedia("(prefers-reduced-motion: reduce)"), sys = matchMedia("(prefers-color-scheme: dark)");
  let clock = 9000, prev = 0, raf = 0;

  function draw() {
    const theme = document.documentElement.dataset.theme;
    g.uniform2f(r, c.width, c.height);
    g.uniform1f(t, clock * 0.00022 + 20);
    g.uniform1f(k, theme === "dark" || (!theme && sys.matches) ? 1 : 0);
    g.drawArrays(g.TRIANGLES, 0, 3);
  }
  function size() {
    c.width = Math.max(1, Math.round(innerWidth / 1.5));
    c.height = Math.max(1, Math.round(innerHeight / 1.5));
    g.viewport(0, 0, c.width, c.height);
    draw();
  }
  function loop(ms) {
    raf = requestAnimationFrame(loop);
    const step = ms - prev;
    if (step < 33) return;
    prev = ms;
    clock += Math.min(step, 100);
    draw();
  }
  function play() {
    const on = !document.hidden && document.hasFocus() && !still.matches;
    if (on && !raf) raf = requestAnimationFrame(loop);
    else if (!on && raf) { cancelAnimationFrame(raf); raf = 0; }
  }
  addEventListener("resize", size);
  addEventListener("focus", play);
  addEventListener("blur", play);
  document.addEventListener("visibilitychange", play);
  still.addEventListener("change", play);
  sys.addEventListener("change", draw);
  new MutationObserver(draw).observe(document.documentElement, { attributeFilter: ["data-theme"] });
  size();
  play();
})();
