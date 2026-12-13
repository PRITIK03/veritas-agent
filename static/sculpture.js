// A rippling torus woven from fine strands. The geometry, lighting and dust
// share the same camera, including while the user rotates it by hand.
function createEvidenceScene() {
  let canvas = document.getElementById("evidence-world");
  const motion = document.getElementById("motion");
  const reshape = document.getElementById("reshape");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let gl = canvas.getContext("webgl2", { antialias: true, alpha: true, powerPreference: "low-power" });

  const vertex = `#version 300 es
    precision highp float;
    uniform vec2 scale, turn;
    uniform float t, shape, energy, strands;
    uniform int mode;
    out vec3 world;
    out vec2 uv;
    out float intensity;
    const float TAU = 6.283185307;
    mat2 rot(float a) { return mat2(cos(a),sin(a),-sin(a),cos(a)); }
    float hash(float a) { return fract(sin(a*39.31)*15381.47); }

    vec3 ribbon(float u, float v, float spread) {
      float a = u * TAU;
      float b = v * TAU + a * 1.5 + .52*sin(a*3.+t*.32) + t*.19;
      float wave = sin(a*3. + t*.38);
      float pulse = .5 + .5*sin(a*2. - t*.47);
      float radius = .66 + .08*wave + shape*.09*cos(4.*a-t*.39);
      float width = .29 + .12*pulse + .03*sin(a*5. + t*.45);
      vec2 crossSection = vec2(cos(b)*width, sin(b)*(.12+.045*wave));
      crossSection *= 1.+spread+.055*sin(b*6.+a*3.+t*.36);
      crossSection = rot(1.5*a + .58*sin(a*2.+t*.38) + t*.18 + shape*.72)*crossSection;
      vec3 p = vec3((radius+crossSection.x)*vec2(cos(a),sin(a)),
                    .27*sin(a*2.-.45+t*.34)+crossSection.y+.07*shape*cos(3.*a+t*.18));
      p.xz = rot(turn.x+.23*sin(t*.27))*p.xz;
      p.yz = rot(turn.y+.48+.12*cos(t*.41))*p.yz;
      p.xy = rot(.59+.1*sin(t*.25))*p.xy;
      return p;
    }

    void main() {
      float id = float(gl_VertexID);
      uv = vec2(0.);
      intensity = 1.;
      if (mode == 0) {
        // A continuous triangle strip, snaking back along alternate rows.
        int row = gl_VertexID / 642;
        int col = (gl_VertexID % 642) / 2;
        uv = vec2(float(row % 2 == 0 ? col : 320-col)/320.,
                  float(row + gl_VertexID % 2)/96.);
        world = ribbon(uv.x,uv.y,0.);
      } else if(mode == 1) {
        float row = floor(id/321.);
        uv = vec2(mod(id,321.)/320.,hash(row+1.));
        world = ribbon(uv.x,uv.y,.08+.44*hash(row+31.));
        intensity = .08+.34*hash(row+22.);
      } else {
        float angle = TAU*hash(id+1.) + t*.035;
        world = vec3(cos(angle),sin(angle),hash(id+3.)-.5);
        world.xy *= .58 + hash(id+17.)*.88;
        world.xz = rot(turn.x*.4)*world.xz;
        world.yz = rot(turn.y*.4)*world.yz;
        intensity = (.1+.75*pow(hash(id+11.),4.))*(.72+.28*sin(t+id));
        gl_PointSize = 1.+pow(hash(id+9.),5.)*3.2;
      }
      gl_Position = vec4(world.xy*scale,-world.z*.3,1.-world.z*.18);
    }`;
  const fragment = `#version 300 es
    precision highp float;
    precision highp int;
    in vec3 world;
    in vec2 uv;
    in float intensity;
    uniform int mode;
    uniform float t, energy, strands;
    uniform bool light;
    out vec4 color;
    void main() {
      vec3 ember = vec3(1.,.24,.065);
      vec3 mauve = vec3(.63,.33,.99);
      float fade = smoothstep(-.74,.64,world.x*.68-world.y*.9+.17*sin(9.*uv.x+t*.35));
      vec3 dye = mix(ember,vec3(1.,.17,.37),smoothstep(.12,.75,fade));
      dye = mix(dye,mauve,smoothstep(.55,1.,fade));
      if(mode != 0) {
        float alpha = intensity;
        if(mode == 2) alpha *= 1.-smoothstep(.18,.5,length(gl_PointCoord-.5));
        color = vec4(light ? dye*.74 : dye+vec3(.3,.25,.15),alpha);
        return;
      }
      vec3 N = normalize(cross(dFdx(world),dFdy(world)));
      float rim = pow(1.-abs(N.z),1.9);
      float diffuse = max(0.,dot(N,normalize(vec3(-.44,.88,.48))));
      float shine = pow(max(0.,dot(N,normalize(vec3(-.34,.4,1.)))),13.);
      float phase = uv.y*142. + 3.*sin(uv.x*12.566+t*.7);
      float aa = fwidth(phase);
      float thread = .5+.5*cos(phase*6.283185);
      thread = mix(thread,.5,smoothstep(.28,1.1,aa));
      float band = .5+.5*sin(uv.y*125.664 + 4.*sin(uv.x*12.566+t*.7));
      float sweep = pow(.5+.5*cos(uv.x*18.85-t*1.35+uv.y*6.283),9.);
      float depth = smoothstep(-.57,.59,world.z);
      float sheen = .24+.36*diffuse+.41*depth+.52*rim+.25*band;
      vec3 silk = dye*(.24+sheen*sheen)*(.46+.79*thread);
      silk += mix(vec3(1.,.69,.36),vec3(.79,.78,1.),fade) *
          (.78*shine + .71*rim + sweep*(.11+energy*.36) + .18*pow(thread,4.));
      silk *= .43+.65*depth;
      if (strands > .5) silk += .38*pow(.5+.5*cos(uv.x*6.283185*strands-t),64.);
      if(light) silk *= .88;
      color = vec4(silk,1.);
    }`;

  function buildProgram() {
    const program = gl.createProgram();
    for (const [kind, src] of [[gl.VERTEX_SHADER,vertex], [gl.FRAGMENT_SHADER,fragment]]) {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const names = ["scale","turn","t","shape","energy","strands","mode","light"];
    return Object.fromEntries(names.map(name => [name, gl.getUniformLocation(program,name)]));
  }

  let uniforms;
  if (gl) {
    try {
      uniforms = buildProgram();
    } catch (error) {
      console.warn("Using the canvas renderer", error);
      const replacement = canvas.cloneNode(false);
      canvas.replaceWith(replacement);
      canvas = replacement;
      gl = null;
    }
  }
  const fallback = !gl && canvas.getContext("2d");
  let time = 0, last = 0, frame = 0, visible = true, paused = reduced.matches;
  let x = 0, y = 0, aimX = 0, aimY = 0, drag = null;
  let shape = 0, target = 0, energy = 0, count = 0;

  // On devices without WebGL, project curved threads onto the same canvas.
  function drawThreads() {
    const ctx = fallback;
    const { width, height } = canvas;
    const size = Math.min(width,height)*.39;
    ctx.clearRect(0,0,width,height);
    ctx.save();
    ctx.translate(width/2,height*.48);
    ctx.rotate(.45+x);
    for(let j=0;j<100;j++) {
      const p = j/100;
      ctx.beginPath();
      for(let i=0;i<=180;i++) {
        const a = i*Math.PI/90;
        const b = p*6.283+time*.28+shape;
        const r = size*(.75+.1*Math.sin(3*a+time*.4)+.28*Math.cos(b)*Math.sin(2*a+b*.6));
        ctx.lineTo(r*Math.cos(a),r*Math.sin(a)*(.84+.15*Math.sin(y))+.16*size*Math.sin(2*a+b));
      }
      ctx.strokeStyle = `hsla(${(378-p*110)%360},95%,${54+20*Math.sin(p*9)**2}%,.8)`;
      ctx.lineWidth = size/235;
      ctx.stroke();
    }
    ctx.restore();
  }

  function draw() {
    if (!gl) return drawThreads();
    const u = uniforms;
    const {width,height} = canvas;
    const size = Math.min(width*.76,height*(window.innerWidth <= 850 ? .76 : .68));
    gl.viewport(0,0,width,height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform2f(u.scale,size/width,size/height);
    gl.uniform2f(u.turn,x,y);
    gl.uniform1f(u.t,time);
    gl.uniform1f(u.shape,shape);
    gl.uniform1f(u.energy,energy);
    gl.uniform1f(u.strands,count);
    gl.uniform1i(u.light,document.documentElement.dataset.theme === "light");
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.uniform1i(u.mode,0);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,642*96);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.uniform1i(u.mode,1);
    for(let row=0;row<26;row++) gl.drawArrays(gl.LINE_STRIP,row*321,321);
    gl.uniform1i(u.mode,2);
    gl.drawArrays(gl.POINTS,0,980);
    gl.depthMask(true);
  }

  function tick(now) {
    frame = 0;
    if (!visible || document.hidden || gl?.isContextLost()) return;
    const dt = Math.min(.05,(now-last)/1000);
    if (paused || dt >= .016) {
      last = now;
      if (!paused) time += dt*(.75+energy);
      const ease = paused ? 1 : 1-Math.exp(-dt*6);
      x += (aimX-x)*ease;
      y += (aimY-y)*ease;
      shape += (target-shape)*ease;
      draw();
    }
    if (!paused) paint();
  }
  function paint() {
    if (!frame) frame = requestAnimationFrame(tick);
  }
  function resize() {
    const ratio = Math.min(devicePixelRatio,1.8,1500/Math.max(canvas.clientWidth,1));
    canvas.width = Math.max(1,Math.round(canvas.clientWidth*ratio));
    canvas.height = Math.max(1,Math.round(canvas.clientHeight*ratio));
    paint();
  }
  function setPaused(value) {
    paused = value;
    motion.classList.toggle("paused",paused);
    motion.title = paused ? "Play animation" : "Pause animation";
    motion.setAttribute("aria-label",motion.title);
    paint();
  }
  function changeShape(value) {
    target = value;
    aimX += .6;
    paint();
  }

  reshape.onclick = () => changeShape(target === 1 ? -1 : target+1);
  motion.onclick = () => setPaused(!paused);
  reduced.addEventListener("change", () => setPaused(reduced.matches));
  canvas.addEventListener("pointerdown", e => {
    canvas.setPointerCapture(e.pointerId);
    drag = { x:e.clientX, y:e.clientY, baseX:aimX, baseY:aimY };
  });
  canvas.addEventListener("lostpointercapture", () => { drag = null; });
  canvas.addEventListener("pointermove", e => {
    if (!drag) return;
    aimX = drag.baseX+(e.clientX-drag.x)*.009;
    aimY = drag.baseY+(e.clientY-drag.y)*.009;
    paint();
  });
  canvas.addEventListener("webglcontextlost", e => e.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => { uniforms = buildProgram(); paint(); });
  document.addEventListener("visibilitychange",paint);
  new MutationObserver(paint).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; paint(); }).observe(canvas);
  setPaused(paused);
  resize();
  return {
    setScope(scope) { changeShape(scope === "web_search" ? 1 : scope === "rag" ? -1 : 0); },
    setState(next) {
      energy = next.state === "working" ? 1.7 : 0;
      count = next.sourceCount;
      if (next.route === "rag" || next.route === "web_search") this.setScope(next.route);
      paint();
    }
  };
}
