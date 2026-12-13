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
    uniform vec2 scale, turn, form;
    uniform float t, shape, energy, strands;
    uniform int mode, page;
    uniform float spark;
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

    // A trefoil follows a continuous tube frame along a (2,3) torus knot.
    vec3 knot(float a) {
      float r = .59+.21*cos(3.*a);
      return vec3(r*cos(2.*a),r*sin(2.*a),.32*sin(3.*a));
    }
    vec3 woven(float u, float v, float spread) {
      float a = TAU*u;
      float b = TAU*v;
      float extent = 1.+spread;
      vec3 p = ribbon(u,v,spread);
      if (form.x > .001) {
        vec3 center = knot(a);
        vec3 tangent = normalize(knot(a+.003)-knot(a-.003));
        vec3 side = normalize(cross(tangent,vec3(0.,0.,1.)));
        float twist = b + 3.*a + t*.47;
        vec3 tube = center + extent*(.19*cos(twist)*side+.125*sin(twist)*cross(tangent,side));
        tube.xz = rot(turn.x+.35*sin(t*.41))*tube.xz;
        tube.yz = rot(turn.y+.24*cos(t*.37))*tube.yz;
        tube.xy = rot(.5+t*.13)*tube.xy;
        p = mix(p,tube,form.x);
      }
      if (form.y > .001) {
        float petal = sin(6.*a+b+t*.6);
        float r = .57+extent*(.24*cos(b)+.19*petal);
        vec3 bloom = vec3(r*vec2(cos(a),sin(a)),.23*cos(6.*a+b+t*.6)+.17*sin(b));
        bloom.xy = rot(-t*.12)*bloom.xy;
        bloom.xz = rot(turn.x+.28*cos(t*.46))*bloom.xz;
        bloom.yz = rot(turn.y+.32)*bloom.yz;
        p = mix(p,bloom,form.y);
      }
      return p;
    }

    // A wide coil for History and a folded wave for Analytics. Keep the
    // longitudinal axis in the header as the cross sections rotate.
    vec3 panorama(float u, float v, float spread) {
      float a = u * TAU;
      float b = v * TAU;
      float phase = a*(2.+shape*.25) + t*.58 + turn.x;
      float envelope = sin(3.14159*u);
      vec2 yz;
      if (page == 1) {
        float angle = phase + .6*sin(a+t*.38);
        yz = rot(angle)*vec2(.53+.29*(1.+spread)*cos(b+phase),.18*(1.+spread)*sin(b+phase));
        yz.x += .105*sin(a+t*.5);
      } else {
        // Rotate a closed, non-degenerate cross section along the crest.
        float twist = a*1.5-t*.49;
        yz = rot(twist)*vec2(.14*sin(b),.46*cos(b));
        yz += vec2(.30*sin(phase) + .12*sin(phase+.6*t),.13*cos(phase));
        yz *= 1.+spread;
      }
      yz = rot(turn.y*.6+.12*sin(t*.3))*yz;
      yz *= .36+.64*envelope;
      return vec3((u-.5)*2.,yz);
    }

    vec3 surface(float u, float v, float spread) {
      return page == 0 ? woven(u,v,spread) : panorama(u,v,spread);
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
        world = surface(uv.x,uv.y,0.);
      } else if(mode == 1) {
        float row = float(gl_VertexID / 321);
        uv = vec2(float(gl_VertexID % 321)/320.,hash(row+1.));
        world = surface(uv.x,uv.y,.08+.44*hash(row+31.));
        intensity = .08+.34*hash(row+22.);
      } else {
        float angle = TAU*hash(id+1.) + t*.035;
        world = vec3(cos(angle),sin(angle),hash(id+3.)-.5);
        world.xy *= .58 + hash(id+17.)*.88;
        world.xz = rot(turn.x*.4)*world.xz;
        world.yz = rot(turn.y*.4)*world.yz;
        intensity = (.1+.75*pow(hash(id+11.),4.))*(.72+.28*sin(t+id));
        if (id < 580. || page != 0) {
          float u = fract(hash(id+4.) + t*(.032+.05*hash(id)));
          world = surface(u,hash(id+2.),.12+.94*hash(id+11.));
          world.y += .06*sin(t+id);
          intensity *= 1.2+spark;
        }
        gl_PointSize = 1.+pow(hash(id+9.),5.)*(3.2+spark*2.);
      }
      gl_Position = vec4(world.xy*scale,-world.z*.3,1.-world.z*(page == 0 ? .18 : .045));
    }`;
  const fragment = `#version 300 es
    precision highp float;
    precision highp int;
    in vec3 world;
    in vec2 uv;
    in float intensity;
    uniform int mode, page;
    uniform float spark;
    uniform float t, energy, strands;
    uniform bool light;
    uniform vec2 form;
    out vec4 color;
    void main() {
      vec3 ember = vec3(1.,.24,.065);
      vec3 mauve = vec3(.63,.33,.99);
      float fade = smoothstep(-.74,.64,world.x*.68-world.y*.9+.17*sin(9.*uv.x+t*.35));
      vec3 dye = mix(ember,vec3(1.,.17,.37),smoothstep(.12,.75,fade));
      vec3 cool = mix(mauve,vec3(.12,.92,1.),smoothstep(.72,1.,fade)*form.x);
      dye = mix(dye,cool,smoothstep(.55,1.,fade));
      dye = mix(dye,vec3(1.,.65,.06),form.y*(1.-smoothstep(.2,.58,fade)));
      if (page == 1) {
        dye = mix(vec3(.035,.94,1.),vec3(.22,.26,1.),smoothstep(.05,.55,uv.x));
        dye = mix(dye,vec3(1.,.18,.78),smoothstep(.38,.94,uv.x));
      } else if (page == 2) {
        dye = mix(vec3(.9,1.,.14),vec3(.04,.98,.52),smoothstep(.12,.49,uv.x));
        dye = mix(dye,vec3(.04,.46,1.),smoothstep(.42,.95,uv.x));
      }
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
      silk += spark * dye * (.24+.95*pow(.5+.5*cos(uv.x*6.283-t*2.+spark*6.),10.));
      if(light) silk *= .84;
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
    const names = ["scale","turn","t","shape","energy","strands","mode","light","form","page","spark"];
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
  let page = 0, selected = 1, knot = 1, bloom = 0, spark = 0;
  let hoverX = 0, hoverY = 0;
  let shape = 0, target = 0, energy = 0, count = 0;

  // On devices without WebGL, project curved threads onto the same canvas.
  function drawThreads() {
    const ctx = fallback;
    const { width, height } = canvas;
    const size = Math.min(width,height)*.39;
    ctx.clearRect(0,0,width,height);
    ctx.save();
    ctx.translate(width/2,height*.48);
    if (!page) ctx.rotate(.45+x);
    for(let j=0;j<100;j++) {
      const p = j/100;
      ctx.beginPath();
      for(let i=0;i<=180;i++) {
        const a = i*Math.PI/90;
        const b = p*6.283+time*.28+shape;
        const r = size*(.75+.1*Math.sin(3*a+time*.4)+.28*Math.cos(b)*Math.sin(2*a+b*.6));
        if (page) {
          const wave = Math.sin(a*2+time*.52+x+b*.75);
          ctx.lineTo(width*(i/180-.5),size*(wave*.65+.27*Math.sin(a*(page+1)+b+y)));
        } else {
          const radius = r*(1+.18*bloom*Math.sin(a*6+b));
          ctx.lineTo(radius*Math.cos(a*(1+knot)),radius*Math.sin(a)*(.84+.15*Math.sin(y))+.16*size*Math.sin(2*a+b));
        }
      }
      ctx.strokeStyle = `hsla(${(page === 1 ? 180+p*120 : page === 2 ? 72+p*126 : 378-p*110)%360},95%,${54+20*Math.sin(p*9)**2}%,.8)`;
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
    gl.uniform2f(u.scale,page ? 1 : size/width,page ? 1 : size/height);
    gl.uniform2f(u.form,knot,bloom);
    gl.uniform1i(u.page,page);
    gl.uniform1f(u.spark,spark);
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
      x += (aimX+hoverX-x)*ease;
      y += (aimY+hoverY-y)*ease;
      knot += (Number(selected === 1)-knot)*ease;
      bloom += (Number(selected === 2)-bloom)*ease;
      spark = paused ? 0 : Math.max(0,spark-dt*1.1);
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

  function pulse() {
    if (paused) return;
    spark = 1;
    paint();
  }
  reshape.onclick = () => {
    selected = (selected+1)%3;
    pulse();
    changeShape([0,1,-1][selected]);
  };
  motion.onclick = () => setPaused(!paused);
  reduced.addEventListener("change", () => setPaused(reduced.matches));
  canvas.addEventListener("pointerdown", e => {
    canvas.setPointerCapture(e.pointerId);
    hoverX = hoverY = 0;
    pulse();
    drag = { x:e.clientX, y:e.clientY, baseX:aimX, baseY:aimY };
  });
  canvas.addEventListener("lostpointercapture", () => { drag = null; });
  canvas.addEventListener("pointerleave", () => { hoverX = hoverY = 0; });
  canvas.addEventListener("pointermove", e => {
    if (!drag) {
      if (e.pointerType === "mouse" && !paused) {
        hoverX = (e.offsetX/canvas.clientWidth-.5)*.52;
        hoverY = (e.offsetY/canvas.clientHeight-.5)*.46;
      }
      return;
    }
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
    pulse,
    setPage(name) {
      page = name === "history" ? 1 : name === "analytics" ? 2 : 0;
      x = y = aimX = aimY = hoverX = hoverY = 0;
      resize();
    },
    setScope(scope) {
      selected = scope === "web_search" ? 0 : scope === "rag" ? 2 : 1;
      changeShape([0,1,-1][selected]);
      pulse();
    },
    setState(next) {
      energy = next.state === "working" ? 1.7 : 0;
      count = next.sourceCount;
      if (next.route === "rag" || next.route === "web_search") this.setScope(next.route);
      paint();
    }
  };
}
