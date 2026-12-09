// 寫實畫質：按頂部列的畫質按鈕切換（預設一般版）。網址 ?style=real 或 ?style=normal 可指定。
// 做法：先從太陽方向畫一張深度圖（影子），再用逐像素光照畫場景，材質由顏色與面向推斷、以雜訊即時產生。
window.RealStyle = (() => {
  const KEY = "town-style";
  const wanted = () => {
    const param = new URLSearchParams(location.search).get("style");
    if (param === "real" || param === "normal") return param === "real";
    try { return localStorage.getItem(KEY) === "real"; } catch { return false; }
  };
  const remember = (on) => { try { localStorage.setItem(KEY, on ? "real" : "normal"); } catch {} };
  // 畫質按鈕（world.js 載入後才接線）
  document.addEventListener("DOMContentLoaded", () => {
    const button = document.querySelector("#style-btn");
    if (!button || !window.World?.canReal) return;
    const paint = () => {
      const on = window.World.realStyle();
      button.hidden = false;
      button.setAttribute("aria-pressed", String(on));
      button.title = on ? "目前是寫實畫質，點一下換回一般畫質（較省電、較順）" : "目前是一般畫質，點一下換成寫實畫質（有影子與材質）";
      button.querySelector(".ico").textContent = on ? "✨" : "🎨";
      button.querySelector(".lbl").textContent = on ? " 寫實畫質" : " 一般畫質";
    };
    button.addEventListener("click", () => { remember(window.World.setStyle(!window.World.realStyle())); paint(); });
    paint();
  });

  const SHADOW_VS = `attribute vec3 point;uniform vec3 center,lr,lu,ld;uniform float radius;
    void main(){vec3 p=point-center;gl_Position=vec4(dot(p,lr)/radius,dot(p,lu)/radius,-dot(p,ld)/60.0,1.0);}`;
  // 深度打包進 RGBA，不需要深度貼圖擴充
  const SHADOW_FS = `precision highp float;
    void main(){vec4 e=fract(gl_FragCoord.z*vec4(1.0,255.0,65025.0,16581375.0));gl_FragColor=e-e.yzww*vec4(1.0/255.0,1.0/255.0,1.0/255.0,0.0);}`;

  const MAIN_VS = `attribute vec3 point;attribute vec3 color;varying vec3 tint;varying vec3 world;
    uniform vec3 eye,right,up,front;uniform vec2 scale,offset;
    void main(){vec3 p=point-eye;float z=dot(p,front);
      gl_Position=vec4(dot(p,right)*scale.x+offset.x*z,dot(p,up)*scale.y+offset.y*z,1.0067*z-.8027,z);tint=color;world=point;}`;

  const MAIN_FS = `#extension GL_OES_standard_derivatives : enable
    precision highp float;
    varying vec3 tint;varying vec3 world;
    uniform vec3 front,center,lr,lu,ld,light,haze;uniform vec4 fog;uniform float radius,time,texel,sea,mode;
    uniform sampler2D shadowMap;
    float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
    float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
    float fbm(vec2 p){return noise(p)*.55+noise(p*2.7)*.3+noise(p*6.9)*.15;}
    // 石板：不規則格子，回傳（到石縫的距離, 石塊亂數）
    vec2 stones(vec2 p){vec2 i=floor(p),f=fract(p);float a=8.0,b=8.0,id=0.0;
      for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(float(x),float(y));
        vec2 o=vec2(hash(i+g),hash(i+g+17.3));float d=length(g+o*.8+.1-f);
        if(d<a){b=a;a=d;id=hash(i+g+5.1);}else if(d<b)b=d;}
      return vec2(b-a,id);}
    float waves(vec2 p){return noise(p*.55+vec2(time*.35,time*.2))*.6+noise(p*1.4-vec2(time*.5,-time*.3))*.3+noise(p*3.3+vec2(-time*.8,time*.6))*.1;}
    float shadowAt(vec3 n){
      vec3 p=world+n*.06-center;
      vec2 uv=vec2(dot(p,lr),dot(p,lu))/radius*.5+.5;
      if(uv.x<0.0||uv.x>1.0||uv.y<0.0||uv.y>1.0)return 1.0;
      float depth=-dot(p,ld)/60.0*.5+.5,lit=0.0;
      float bias=.0006+.0016*(1.0-max(dot(n,ld),0.0));
      for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
        vec4 s=texture2D(shadowMap,uv+vec2(float(x),float(y))*texel*1.3);
        float d=dot(s,vec4(1.0,1.0/255.0,1.0/65025.0,1.0/16581375.0));
        lit+=depth-bias>d?0.0:1.0;
      }
      return lit/9.0;
    }
    void main(){
      vec3 n=normalize(cross(dFdx(world),dFdy(world)));
      if(dot(n,front)>0.0)n=-n;
      vec3 c=tint;float gloss=0.0;
      bool flat_=n.y>.9;
      float greenness=c.g-max(c.r,c.b);
      bool ground=flat_&&world.y<.015&&world.y>-.05,road=flat_&&world.y>=.015&&world.y<.12;
      if(mode>1.5&&road&&c.b>c.r+.15){
        // 自然單元的河流
        float h=waves(world.xz*2.2),spec=pow(max(h-.45,0.0)*1.9,3.0);
        c*=.72+h*.5;c+=vec3(.9,.97,1.0)*spec*.55;
      }else if(sea>.5&&world.y<-.36&&flat_){
        // 水面：波浪法線、天空反射與陽光閃爍
        vec2 p=world.xz;float h=waves(p),hx=waves(p+vec2(.25,0.0)),hz=waves(p+vec2(0.0,.25));
        vec3 wn=normalize(vec3((h-hx)*2.4,1.0,(h-hz)*2.4));
        float fres=pow(1.0-max(dot(wn,-front),0.0),3.0);
        vec3 deep=vec3(.05,.27,.38),shallow=vec3(.16,.52,.58);
        c=mix(deep,shallow,h);c=mix(c,haze*1.05,clamp(fres*1.6,0.0,.75));
        float spec=pow(max(dot(reflect(-ld,wn),-front),0.0),60.0);
        float sh=mix(.72,1.0,shadowAt(vec3(0,1,0)));
        c=c*sh+vec3(1.0,.95,.82)*spec*.9*sh;
        c=mix(c,haze,smoothstep(fog.x+12.0,fog.y+30.0,length(world.xz-fog.zw))*.8);
        gl_FragColor=vec4(min(c,vec3(1.0)),1.0);return;
      }
      if(flat_&&world.y<-.36){
        // 島外的地面：大範圍的淡淡雲影
        c*=.9+fbm(world.xz*.14)*.2;
      }else if(mode>.5&&mode<1.5&&(ground||road)&&c.b>c.r+.1){
        // 科技站：金屬地磚與接縫
        vec2 g=world.xz*(road?1.5:.75),f=abs(fract(g)-.5);
        float seam=smoothstep(.45,.49,max(f.x,f.y));
        c*=.9+hash(floor(g))*.16+(noise(world.xz*11.0)-.5)*.08;
        c=mix(c,c*(road?.72:1.28),seam);gloss=.3;
      }else if(ground&&greenness>.02){
        // 草地：深淺斑塊加細草紋
        float big=fbm(world.xz*.45),fine=noise(world.xz*vec2(19.0,11.0));
        c*=.74+big*.42+(fine-.5)*.3;
        c=mix(c,vec3(.55,.47,.27),smoothstep(.62,.82,fbm(world.xz*.9+31.0))*.35);
        c.g*=1.02;
      }else if(ground&&abs(c.r-c.b)>.05){
        // 泥土、沙地：斑塊與顆粒
        c*=.82+fbm(world.xz*.6)*.26+(noise(world.xz*17.0)-.5)*.22;
      }else if(road&&c.r>c.b+.08&&c.r>.6){
        // 道路：石板與石縫
        vec2 s=stones(world.xz*2.3);
        c*=.78+s.y*.3+(noise(world.xz*14.0)-.5)*.16;
        c=mix(c*.68,c,smoothstep(.02,.13,s.x));
        c=mix(vec3(dot(c,vec3(.333))),c,.82);
      }else if(greenness>.08&&world.y>.3){
        // 樹葉：一簇簇的明暗
        vec2 p=vec2(world.x+world.z*.7,world.y+world.z*.4);
        c*=.68+noise(p*7.0)*.4+noise(p*17.0)*.24;
      }else if(n.y>.25&&n.y<.92&&world.y>2.32){
        // 屋頂：一排排交錯的瓦片
        float row=world.y*6.5,col=(abs(n.x)>abs(n.z)?world.z:world.x)*4.2+mod(floor(row),2.0)*.5;
        float edge=smoothstep(0.0,.22,fract(row))*smoothstep(0.0,.09,fract(col));
        c*=(.82+hash(vec2(floor(col),floor(row)))*.3)*mix(.6,1.0,edge)*(.9+fract(row)*.2);
        gloss=.18;
      }else if(c.r>c.g&&c.g>c.b&&c.r<.76&&c.r-c.b>.14&&c.g<.56){
        // 木料：拉長的木紋
        vec2 p=abs(n.y)>.7?world.xz:vec2(world.x+world.z,world.y);
        float grain=noise(vec2(p.x*3.0,p.y*26.0))*.6+noise(vec2(p.x*26.0,p.y*2.0))*.4;
        c*=.76+grain*.48;
      }else if(abs(n.y)<.25&&world.y>.2){
        // 牆面：灰泥顆粒與牆腳髒污
        vec2 p=vec2(world.x+world.z,world.y);
        c*=.9+noise(p*13.0)*.14+(fbm(p*1.7)-.5)*.14;
        c*=mix(.82,1.0,smoothstep(.2,1.1,world.y));
      }else{
        c*=.94+noise(world.xz*9.0+world.y*7.0)*.12;
      }
      // 光照：天空與地面的環境光 + 有影子的太陽光
      float sh=shadowAt(n),sun=max(dot(n,ld),0.0)*sh;
      vec3 amb=mix(vec3(.50,.45,.40),vec3(.58,.66,.78),n.y*.5+.5);
      c*=amb*.87+vec3(1.08,.96,.78)*sun*.6;
      if(gloss>0.0)c+=vec3(1.0,.93,.8)*pow(max(dot(reflect(-ld,n),-front),0.0),18.0)*gloss*sh;
      c*=light;
      // 對比與飽和
      float l=dot(c,vec3(.299,.587,.114));c=mix(vec3(l),c,1.06);c=mix(c,c*c*(3.0-2.0*c),.28);
      c=mix(c,haze,smoothstep(fog.x,fog.y,length(world.xz-fog.zw))*.82);
      gl_FragColor=vec4(clamp(c,0.0,1.0),1.0);
    }`;

  const normalize = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const ld = normalize([-.52, .72, .46]);
  const lr = normalize(cross([0, 1, 0], ld));
  const lu = cross(ld, lr);

  function create(gl) {
    if (!gl.getExtension("OES_standard_derivatives")) return null;
    const build = (vs, fs, names) => {
      const program = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source); gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
      }
      gl.bindAttribLocation(program, 0, "point"); gl.bindAttribLocation(program, 1, "color");
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      const u = Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(program, n)]));
      return { program, u };
    };
    const shadow = build(SHADOW_VS, SHADOW_FS, ["center", "lr", "lu", "ld", "radius"]);
    const main = build(MAIN_VS, MAIN_FS, ["eye", "right", "up", "front", "scale", "offset", "center", "lr", "lu", "ld", "light", "haze", "fog", "radius", "time", "texel", "sea", "mode", "shadowMap"]);

    const size = Math.min(window.innerWidth < 700 ? 1024 : 2048, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const map = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, map);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, size, size);
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, map, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) return null;

    const draw = (buffer, count) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, i * 12); }
      gl.drawArrays(gl.TRIANGLES, 0, count);
    };
    const lightUniforms = (u, view) => {
      gl.uniform3fv(u.center, view.center); gl.uniform3fv(u.lr, lr); gl.uniform3fv(u.lu, lu); gl.uniform3fv(u.ld, ld);
      gl.uniform1f(u.radius, view.radius);
    };

    // view: { buffers:[[buffer,count]...], width, height, eye, right, up, front, scale, offset, center, radius, light, haze, fog, time, sea }
    return function render(view) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.viewport(0, 0, size, size);
      gl.clearColor(1, 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(shadow.program);
      lightUniforms(shadow.u, view);
      for (const [buffer, count] of view.buffers) draw(buffer, count);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, view.width, view.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(main.program);
      const u = main.u;
      lightUniforms(u, view);
      for (const k of ["eye", "right", "up", "front", "light", "haze"]) gl.uniform3fv(u[k], view[k]);
      gl.uniform2fv(u.scale, view.scale); gl.uniform2fv(u.offset, view.offset);
      gl.uniform4fv(u.fog, view.fog);
      gl.uniform1f(u.time, view.time % 600); gl.uniform1f(u.texel, 1 / size); gl.uniform1f(u.sea, view.sea ? 1 : 0); gl.uniform1f(u.mode, view.mode || 0);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, map); gl.uniform1i(u.shadowMap, 0);
      for (const [buffer, count] of view.buffers) draw(buffer, count);
    };
  }
  return { create, wanted };
})();
