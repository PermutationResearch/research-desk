"use client";
import React, {useEffect, useRef, useState} from "react";

/**
 * AsciiField —— 用 WebGL 把「流动的噪声场」画成字符画背景
 * ------------------------------------------------------------------
 * 背景全部在 shader 里现算：域扭曲的 fbm 噪声（几层值噪声互相卷）——
 * 所以它一直在动，又不会像正弦叠加那样露出重复的图案。
 *   1. 屏幕按 cellW×cellH 切成网格，每格取场的一个亮度
 *   2. 亮度 → 字符密度表里的一个字符（字形来自预先绘制好的 atlas 纹理）
 *   3. CRT 质感：荧光光晕、RGB 色散、扫描线、荧光粉栅格、屏幕弧度
 *   4. 交互：指针会把场推开一点（像手划过雾），点击扩散出水波
 * CPU 每帧只做一次 drawArrays。
 */

type Props = {
    /** 为 true 时开始入场扫描动画；之前只渲染黑屏 */
    revealed?: boolean;
    /** 入场扫描时长（秒） */
    revealDuration?: number;
    /** 字符宽度（CSS px），高度自动 ×1.6；越小越细腻 */
    cellSize?: number;
    /** 字符密度表，从暗到亮 */
    charset?: string;
    /** 强调色（指针、扫描边缘、水波） */
    accent?: string;
    /** 渲染帧率上限 */
    maxFps?: number;
    className?: string;
    style?: React.CSSProperties;
};

// 前缀是亮度密度表；末尾的 0-9 只给指针用（数字雨），见 uBody / uDigit0
const DIGITS = "0123456789";
const DEFAULT_CHARSET = " .:-~=+*xoeO#%&@" + DIGITS;

const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const MAX_RIPPLES = 8;

const FRAG = `
precision highp float;

#define MAX_RIPPLES ${MAX_RIPPLES}
#define RIPPLE_LIFE 3.2

uniform sampler2D uAtlas;
uniform vec2  uRes;        // 画布尺寸（设备像素）
uniform vec2  uCellSize;   // 单个字符格尺寸（设备像素）
uniform vec2  uGrid;       // 列数, 行数
uniform float uAspect;     // 画布宽高比
uniform float uGlyphs;     // 字符总数（含末尾的数字）
uniform float uBody;       // 亮度密度表里的字符数（不含数字）
uniform float uDigit0;     // 数字 '0' 在 atlas 里的下标
uniform float uTime;
uniform vec4  uMouse;      // x, y, 半径, 强度
uniform vec3  uRipples[MAX_RIPPLES]; // 每个水波: x, y, 产生时间
uniform float uReveal;     // 0..1 入场进度
uniform float uMotion;     // 1 = 正常, 0 = 用户偏好减少动态效果
uniform vec3  uAccent;
uniform vec2  uCurve;      // 屏幕弧度；手机竖屏时为 0（平铺）
uniform float uDpr;        // 设备像素比，用于让扫描线按 CSS 像素对齐

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// 3 个倍频的值噪声：够细，又不至于让集显掉帧
float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
        v += a * vnoise(p);
        p = p * 2.03 + 11.7;
        a *= 0.5;
    }
    return v;
}

/**
 * 背景场：域扭曲的 fbm。先拿一层噪声当偏移量去扭第二层，第二层再扭第三层，
 * 所以纹理是顺着气流卷起来的，而不是一团团高斯光斑。
 * 坐标以短边为 1，横竖屏上颗粒感一致。
 */
float field(vec2 uv) {
    float t = uTime * 0.09 * uMotion;
    // 按屏幕宽度归一：横屏、竖屏上"几团噪声"看起来一样多（否则手机上一整条亮带）
    vec2  p = (uv - 0.5) * vec2(1.0, 1.0 / uAspect) * 2.6;

    vec2 q = vec2(fbm(p + vec2(0.0, t)), fbm(p + vec2(5.2, 1.3) - t));
    vec2 r = vec2(fbm(p + 2.2 * q + vec2(1.7, 9.2) + t * 0.7),
                  fbm(p + 2.2 * q + vec2(8.3, 2.8) - t * 0.6));
    float f = fbm(p + 2.0 * r);

    // 拉开对比：只让一部分区域亮起来，画面才有前后层，不然整屏都是一样的密度
    return 0.16 + 0.82 * smoothstep(0.34, 0.76, f);
}

// 冷白偏青：和页面上的荧光绿强调色形成对比
vec3 fieldColor(float f) {
    return vec3(0.60, 0.74, 1.0) * (0.06 + 1.05 * f);
}

// 4×4 Bayer 有序抖动（0..~0.94）：两档字符之间用棋盘交错，渐变不会摊成一条条色带
float bayer2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }

void main() {
    vec2 screen = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);

    // ---- CRT 屏幕弧度：桶形畸变，四角收成圆角 ----
    vec2 sq = screen / uRes * 2.0 - 1.0;
    sq *= 1.0 + uCurve * dot(sq, sq);
    vec2 edge = smoothstep(vec2(0.0), vec2(0.004, 0.006), 1.0 - abs(sq));
    float screenMask = uCurve.x > 0.0 ? edge.x * edge.y : 1.0;
    if (screenMask <= 0.0 || uReveal <= 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
    vec2 px = (sq * 0.5 + 0.5) * uRes;

    vec2 cell   = floor(px / uCellSize);
    vec2 local  = fract(px / uCellSize);
    vec2 center = (cell + 0.5) * uCellSize;

    float h     = hash21(cell + 17.0);
    float tick  = floor(uTime * 12.0);
    float flick = hash21(cell + vec2(tick * 0.137 + 3.1, tick * 0.291 + 7.7));

    // ---- 开机：显像管那样，一条亮线从中间上下裂开 ----
    vec2  cuv0 = (cell + 0.5) / uGrid;
    float vy   = abs(cuv0.y - 0.5) * 2.0;
    float front = uReveal * 1.5 - vy * 1.2 - h * 0.08;
    if (front <= 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }

    // ---- 水滴波纹：每个点击独立叠加，产生折射位移 + 波峰高光 ----
    // 每个水波是真正的同心波：sin(dist - 波前) 乘一个随距离衰减的包络，
    // 所以波前后面还跟着几圈逐渐变弱的波纹（有水波的样子，而不是一道光）
    vec2  disp   = vec2(0.0);
    float wave   = 0.0;                              // 有符号：正 = 波峰，负 = 波谷
    float splash = 0.0;
    float ringW  = uCellSize.y * 0.72;
    float speed  = max(uRes.x, uRes.y) * 0.3;        // 扩散速度（px/s）
    for (int i = 0; i < MAX_RIPPLES; i++) {
        vec3  r   = uRipples[i];
        float age = uTime - r.z;
        if (age < 0.0 || age > RIPPLE_LIFE) continue;

        vec2  dv   = center - r.xy;
        float dist = length(dv);
        float rad  = speed * age * (1.0 - 0.1 * age);      // 越走越慢
        float x    = dist - rad;
        float life = 1.0 - age / RIPPLE_LIFE;
        // 能量随距离摊开：远的地方弱一些，波才像在扩散而不是印上去的
        float atten = inversesqrt(max(dist, 1.0) * 0.0011 + 0.1);
        float env   = exp(-(x * x) / (ringW * ringW * 7.0));       // 波前附近约两格的包络
        float w     = sin(x * 6.2832 / (ringW * 2.2)) * env * pow(life, 1.25) * atten * 0.55;

        disp  += dv / max(dist, 1.0) * w * uCellSize.y;
        if (abs(w) > abs(wave)) wave = w;
        splash = max(splash, (1.0 - smoothstep(0.0, uCellSize.y * 2.0, dist)) * (1.0 - smoothstep(0.0, 0.18, age)));
    }

    // ---- 指针：把场推开一点，再照亮一点。没有圆框，也就不用画一个圆盘 ----
    vec2  mrel  = center - uMouse.xy;
    float md    = length(mrel) / max(uMouse.z, 1.0);
    float touch = exp(-md * md * 2.0) * uMouse.w;    // 平滑衰减，没有硬边

    vec2 cuv = (cell + 0.5) / uGrid - disp / (uGrid * uCellSize);
    // 指针把场搅一圈：越靠近中心转得越多，往外推开一点。
    // 噪声是高频的，所以这个漩涡在画面上看得很清楚（而且不会像提亮那样留下等高线）。
    vec2  muv = uMouse.xy / (uGrid * uCellSize);
    vec2  rel = cuv - muv;
    float sw  = touch * 0.4;
    float cs  = cos(sw), sn = sin(sw);
    cuv = muv + mat2(cs, -sn, sn, cs) * rel + normalize(rel + vec2(1e-4)) * touch * 0.008;

    vec3 col = fieldColor(field(clamp(cuv, 0.0, 1.0)));

    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    lum = smoothstep(0.02, 0.92, lum + dot(disp, vec2(0.12)) * 0.5);
    // 指针像一束很弱的光：只把这一带的"墨"轻轻显出来，不是一块圆盘
    lum = clamp(lum + touch * 0.2, 0.0, 1.0);
    // 涟漪也改亮度：波峰提亮、波谷压暗（很轻，只是让字动起来）
    lum = clamp(lum + wave * 0.22, 0.0, 1.0);

    // 护眼：饱和度/亮度只做轻微提升
    vec3 base = mix(vec3(lum), col, 1.2) * 1.05;
    vec3 c = base;

    // 有序抖动：亮度落在两档之间时棋盘式交错，渐变就不会摊成色带
    float dither = (bayer4(cell) - 0.5) * 0.85;
    float g = floor(lum * (uBody - 1.0) + 0.5 + dither);

    if (touch > 0.004) {
        // 指针下面下"数字雨"：按列分组，每列有一个往下走的头，头上面拖着一条 0-9 的尾巴。
        // 只有落在指针范围内的列才下雨，所以它是一小块会流动的雨区，不是一群乱飞的点。
        float col  = floor(cell.x);
        float seed = hash21(vec2(col, 3.7));
        float speed = 6.0 + seed * 9.0;                        // 每列速度不同（行/秒）
        float len   = 5.0 + hash21(vec2(col, 9.1)) * 8.0;      // 尾巴长度（行）
        float head  = mod(uTime * speed + seed * 61.0, 46.0);  // 46 行一个循环
        float back  = mod(head - cell.y, 46.0);                // 0 = 雨头，往上越来越大
        float trail = smoothstep(len, 0.0, back);              // 头最亮，尾巴渐暗
        // 只有一部分列在同一时刻下雨，雨区才稀疏；边缘按 touch 淡出
        float active = step(1.0 - touch * 0.85, hash21(vec2(col, floor(uTime * 1.3))));
        // 雨点是有空隙的：每个格子按抖动决定这一刻是否亮，看起来才是往下掉的雨，不是一列刻死的字。
        float speck = hash21(vec2(col, cell.y) + floor(uTime * 8.0) * 0.17);
        if (trail > 0.04 && active > 0.5 && speck < 0.22 + 0.6 * trail) {
            // 数字每 ~0.14s 换一个，雨头再亮一点
            float digit = mod(floor(hash21(vec2(col, cell.y + floor(uTime * 7.0))) * 90.0), 10.0);
            g = uDigit0 + digit;
            float bright = trail * trail + 0.4 * smoothstep(2.5, 0.0, back);
            c += uAccent * (0.05 + 0.3 * bright * touch);
        }
    }

    if (abs(wave) > 0.001) {
        g += wave * 2.2;
        float crest = max(wave, 0.0);
        if (crest > 0.7 && flick < 0.2) g = 1.0 + floor(hash21(cell + tick * 2.7) * (uBody - 1.0));
        // 波峰偏白，后面才落到强调色：像水面反光
        c = mix(c, mix(vec3(0.95), uAccent * 1.1, 0.55), crest * 0.4);
    }
    if (splash > 0.0) {
        g = mix(g, uBody - 1.0, splash * 0.5);
        c = mix(c, vec3(1.0), splash * 0.4);
    }

    // 开场是柔和的竖直擦除：没有亮线、没有闪，只是画面从中间慢慢"显影"
    float cover = smoothstep(0.0, 0.32, front);
    g = clamp(floor(g), 0.0, uGlyphs - 1.0);

    // ---- 字形：atlas 上半是锐利字形，下半是预模糊的“荧光”字形 ----
    // RGB 三通道错开一点点采样 → CRT 色散边
    // 波峰上的色散更明显：水波把 RGB 掰开
    float ca = 0.025 + max(wave, 0.0) * 0.04;
    float aR = texture2D(uAtlas, vec2((g + clamp(local.x - ca, 0.0, 0.999)) / uGlyphs, local.y * 0.5)).a;
    float aG = texture2D(uAtlas, vec2((g + local.x) / uGlyphs, local.y * 0.5)).a;
    float aB = texture2D(uAtlas, vec2((g + clamp(local.x + ca, 0.0, 0.999)) / uGlyphs, local.y * 0.5)).a;
    float glowA = texture2D(uAtlas, vec2((g + local.x) / uGlyphs, 0.5 + local.y * 0.5)).a;

    vec3 rgb = c * vec3(aR, aG, aB) + c * glowA * 0.22;

    // 荧光粉余辉：很薄的一层，只让画面透气，太厚字就糊了
    rgb += col * col * 0.05;

    // ---- 扫描线 + 荧光粉 RGB 栅格 + 缓慢滚动的亮带 ----
    float sp   = fract(screen.y / (3.0 * uDpr));
    float scan = mix(0.94, 1.04, smoothstep(0.0, 0.3, sp) * smoothstep(1.0, 0.62, sp));
    float slot = mod(floor(screen.x), 3.0);
    vec3 mask = vec3(0.95) + 0.05 * vec3(slot == 0.0, slot == 1.0, slot == 2.0) * 2.0 - 0.033;
    float roll = 1.0 + 0.04 * uMotion * smoothstep(0.0, 0.15, 0.15 - abs(fract(screen.y / uRes.y - uTime * 0.07) - 0.5));
    rgb *= scan * mask * roll;

    // 暗角 + 屏幕边缘
    vec2 q = px / uRes - 0.5;
    float vig = clamp(1.15 - dot(q, q) * 1.6, 0.0, 1.0);

    gl_FragColor = vec4(rgb * vig * screenMask * cover, 1.0);
}
`;

function hexToRgb(hex: string): [number, number, number] {
    const n = parseInt(hex.replace("#", ""), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function compile(gl: WebGLRenderingContext, type: number, src: string) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(s) ?? "shader compile error");
    }
    return s;
}

/** 把字符表画成一张横向 atlas：每个字形正好占 cellW×cellH 设备像素 */
function buildAtlas(charset: string, cellW: number, cellH: number, fontFamily: string) {
    // 两行：上行锐利字形，下行同一字形的模糊光晕（用于 CRT 荧光效果）
    const c = document.createElement("canvas");
    c.width = cellW * charset.length;
    c.height = cellH * 2;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${Math.round(cellH * 0.78)}px ${fontFamily}`;
    for (let i = 0; i < charset.length; i++) {
        ctx.fillText(charset[i], i * cellW + cellW / 2, cellH / 2 + 1);
    }
    // 光晕行：把字画在画布外，只让阴影落进来 —— 比 ctx.filter 兼容性更好
    const OFF = 100000;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, cellH, c.width, cellH);
    ctx.clip();
    ctx.shadowColor = "#fff";
    ctx.shadowBlur = Math.max(2, cellH * 0.22);
    ctx.shadowOffsetX = OFF;
    for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < charset.length; i++) {
            ctx.fillText(charset[i], i * cellW + cellW / 2 - OFF, cellH * 1.5 + 1);
        }
    }
    ctx.restore();
    return c;
}

export default function AsciiField({
                                       revealed = true,
                                       revealDuration = 1.8,
                                       cellSize = 7,
                                       charset = DEFAULT_CHARSET,
                                       accent = "#ceff1c",
                                       maxFps = 30,
                                       className,
                                       style,
                                   }: Props) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const revealedRef = useRef(revealed);
    const [fallback, setFallback] = useState(false);

    useEffect(() => {
        revealedRef.current = revealed;
    }, [revealed]);

    useEffect(() => {
        const canvas = canvasRef.current!;
        const gl = canvas.getContext("webgl", {antialias: false, alpha: false, powerPreference: "low-power"});
        if (!gl) {
            setFallback(true);
            return;
        }

        // ---------- 程序 & 几何 ----------
        const link = () => {
            const p = gl.createProgram()!;
            gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERT));
            gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FRAG));
            gl.bindAttribLocation(p, 0, "aPos");
            gl.linkProgram(p);
            if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link error");
            return p;
        };
        let prog: WebGLProgram;
        try {
            prog = link();
        } catch (e) {
            console.error(e);
            setFallback(true);
            return;
        }

        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        const U = (name: string) => gl.getUniformLocation(prog, name);
        const u = {
            atlas: U("uAtlas"), res: U("uRes"), cellSize: U("uCellSize"), grid: U("uGrid"),
            aspect: U("uAspect"), glyphs: U("uGlyphs"), body: U("uBody"), digit0: U("uDigit0"), time: U("uTime"),
            mouse: U("uMouse"), ripples: U("uRipples"), reveal: U("uReveal"), motion: U("uMotion"),
            accent: U("uAccent"), curve: U("uCurve"), dpr: U("uDpr"),
        };

        // 纹理单元 0 = 字形 atlas
        const atlasTex = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, atlasTex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

        gl.useProgram(prog);
        gl.uniform1i(u.atlas, 0);
        gl.uniform1f(u.glyphs, charset.length);
        // 末尾的数字只给指针用：密度表只在前 uBody 个字符里循环
        gl.uniform1f(u.body, charset.replace(/[0-9]/g, "").length || charset.length);
        gl.uniform1f(u.digit0, Math.max(0, charset.indexOf("0")));
        gl.uniform3fv(u.accent, hexToRgb(accent));

        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        gl.uniform1f(u.motion, reduceMotion ? 0 : 1);

        // ---------- 尺寸 / atlas ----------
        const fontFamily =
            getComputedStyle(document.body).getPropertyValue("--font-geist-mono").trim() || "monospace";
        let dpr = 1, cellW = 1, cellH = 1, cols = 1, rows = 1;

        const resize = () => {
            gl.useProgram(prog);
            dpr = Math.min(2, window.devicePixelRatio || 1);
            const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
            const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
            canvas.width = w;
            canvas.height = h;
            gl.viewport(0, 0, w, h);

            cellW = Math.max(4, Math.round(cellSize * dpr));
            cellH = Math.round(cellW * 1.6);
            cols = Math.ceil(w / cellW);
            rows = Math.ceil(h / cellH);

            gl.bindTexture(gl.TEXTURE_2D, atlasTex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, buildAtlas(charset, cellW, cellH, fontFamily));

            gl.uniform2f(u.res, w, h);
            gl.uniform2f(u.cellSize, cellW, cellH);
            gl.uniform2f(u.grid, cols, rows);
            gl.uniform1f(u.aspect, w / h);
            gl.uniform1f(u.dpr, dpr);
            // 竖屏 / 窄屏（手机）上弧度会显得很怪，直接平铺
            const flat = canvas.clientWidth < 768 || canvas.clientWidth < canvas.clientHeight;
            gl.uniform2f(u.curve, flat ? 0 : 0.018, flat ? 0 : 0.028);
        };

        const ro = new ResizeObserver(resize);
        ro.observe(canvas);
        // 字体加载完后重建一次 atlas，避免用到回退字体
        document.fonts?.ready.then(resize);

        // ---------- 交互 ----------
        // px/py: 上一次的位置，用来算速度；lx/ly: 指针位置的迟滞跟随；
        // radius: 影响半径（CSS px，移动越快张得越大）
        const mouse = {x: -9999, y: -9999, px: -9999, py: -9999, lx: -9999, ly: -9999, target: 0, strength: 0, radius: 150};
        // 环形缓冲：每次点击占一个槽位，最多同时存在 MAX_RIPPLES 个水波
        const ripples = new Float32Array(MAX_RIPPLES * 3).fill(-1000);
        let rippleIdx = 0;
        const start = performance.now();
        const now = () => (performance.now() - start) / 1000;

        const onMove = (e: PointerEvent) => {
            mouse.x = e.clientX * dpr;
            mouse.y = e.clientY * dpr;
            // 第一次出现时直接落到指针上，否则场会从屏幕外被推开
            if (mouse.lx < -9998) { mouse.lx = mouse.x; mouse.ly = mouse.y; }
            mouse.target = 1;
        };
        const onLeave = () => { mouse.target = 0; };
        // 触屏没有“悬停”：手指抬起后指针影响淡出，而不是停在最后的位置
        const onUp = (e: PointerEvent) => { if (e.pointerType !== "mouse") mouse.target = 0; };
        const onDown = (e: PointerEvent) => {
            onMove(e);
            const k = rippleIdx * 3;
            ripples[k] = e.clientX * dpr;
            ripples[k + 1] = e.clientY * dpr;
            ripples[k + 2] = now();
            rippleIdx = (rippleIdx + 1) % MAX_RIPPLES;
        };

        window.addEventListener("pointermove", onMove, {passive: true});
        window.addEventListener("pointerdown", onDown, {passive: true});
        window.addEventListener("pointerup", onUp, {passive: true});
        window.addEventListener("pointercancel", onUp, {passive: true});
        document.documentElement.addEventListener("pointerleave", onLeave);

        // ---------- 渲染循环 ----------
        let reveal = 0;
        let last = 0;
        let raf = 0;
        const minDt = 1000 / maxFps;

        const loop = (ts: number) => {
            raf = requestAnimationFrame(loop);
            if (ts - last < minDt - 1) return;
            const dt = Math.min(0.1, (ts - last) / 1000);
            last = ts;

            if (revealedRef.current && reveal < 1) reveal = Math.min(1, reveal + dt / revealDuration);
            const eased = 1 - Math.pow(1 - reveal, 3);

            mouse.strength += (mouse.target - mouse.strength) * Math.min(1, dt * 6);
            // 位置做一点迟滞：影响区像被拖着走，不会跟着指针硬跳（约 50ms 的跟随）
            const follow = Math.min(1, dt * 20);
            mouse.lx += (mouse.x - mouse.lx) * follow;
            mouse.ly += (mouse.y - mouse.ly) * follow;
            // 移动速度 → 影响半径：快速划过时张到 ~210px，停下来收到 150px
            const speed = Math.hypot(mouse.x - mouse.px, mouse.y - mouse.py) / Math.max(dt, 1e-3);
            mouse.px = mouse.x;
            mouse.py = mouse.y;
            const wantR = 58 + Math.min(26, speed * 0.018);
            mouse.radius += (wantR - mouse.radius) * Math.min(1, dt * 5);

            gl.useProgram(prog);
            gl.viewport(0, 0, canvas.width, canvas.height);
            gl.uniform1f(u.time, now());
            gl.uniform1f(u.reveal, eased);
            gl.uniform4f(u.mouse, mouse.lx, mouse.ly, mouse.radius * dpr, mouse.strength);
            gl.uniform3fv(u.ripples, ripples);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        };
        raf = requestAnimationFrame(loop);

        return () => {
            cancelAnimationFrame(raf);
            ro.disconnect();
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerdown", onDown);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
            document.documentElement.removeEventListener("pointerleave", onLeave);
            gl.deleteTexture(atlasTex);
            gl.deleteBuffer(buf);
            gl.deleteProgram(prog);
        };
    }, [cellSize, charset, accent, maxFps, revealDuration]);

    return (
        <div className={className} style={{background: "#000", ...style}} aria-hidden="true">
            {fallback
                ? <div className="field-fallback absolute inset-0"/>
                : <canvas ref={canvasRef} style={{display: "block", width: "100%", height: "100%"}}/>}
        </div>
    );
}
