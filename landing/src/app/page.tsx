"use client";
import {motion, AnimatePresence, LayoutGroup, type Transition} from "motion/react";
import {useCallback, useEffect, useRef, useState} from "react";
import {flushSync} from "react-dom";
import Script from "next/script";
import AsciiField from "@/app/components/AsciiField";

// 每个词的首字母连起来正好是标题（TITLE = "RESEARCH"）
const sentence = "Read Every Source, Examine All Reasoning, Cite Honestly.";
const words = sentence.split(" ");

// 开场曲：把音频放到 public/audio/all-caps.mp3（版权原因不随仓库分发）。
// 点 logo 那一下解锁播放（浏览器要求用户手势），光标按下 Play 时淡出停掉。
const MUSIC_SRC = "/audio/all-caps.mp3";
const MUSIC_VOLUME = 0.11;
// 收尾那一下的开机声（Playstation 2 Startup Noise，去掉前 2 秒、压低到 0.45 再编码）
const TRANSITION_SRC = "/audio/ps2-startup.mp3";

// ---------------- 缓动 ----------------
const EASE_OUT = [0.16, 1, 0.3, 1] as const;      // easeOutQuint：入场
const EASE_IN_OUT = [0.76, 0, 0.24, 1] as const;  // easeInOutQuart：变形/位移

// ---------------- 节奏（秒） ----------------
const IN_DUR = 0.9;          // 每词入场时长
const IN_STAGGER = 0.08;     // 入场错峰
const HOLD = 1.5;            // 整句停留
const COLLAPSE_DUR = 0.75;   // 非首字母收拢
const COLLAPSE_STAGGER = 0.035;
const GROW_DUR = 0.9;        // RESEARCH 放大
const MARK_DELAY = 0.7;      // RESEARCH 开始放大后多久冒出脚注标
const MARK_DUR = 1.25;       // 脚注标弹出 → 停留 → 消失
// 大标题停留到脚注标刚好消失，再飞入方框
const TITLE_HOLD = MARK_DELAY + MARK_DUR - GROW_DUR;
const FLY_DUR = 1.05;        // 大标题 → 方框内小标题

const TOTAL_IN = (words.length - 1) * IN_STAGGER + IN_DUR;
const TOTAL_COLLAPSE = (words.length - 1) * COLLAPSE_STAGGER + COLLAPSE_DUR;

type Phase = "wait" | "in" | "collapse" | "title" | "block";

const TIMELINE: [Phase, number][] = [
    ["collapse", TOTAL_IN + HOLD],
    ["title", TOTAL_IN + HOLD + TOTAL_COLLAPSE - 0.2],
    ["block", TOTAL_IN + HOLD + TOTAL_COLLAPSE - 0.2 + GROW_DUR + TITLE_HOLD],
];

// ---------------- Swarm 开场（public/swarm-cursors.js 的 session 模式） ----------------
// 同一群光标从头陪到尾：
// 0. 黑屏中间是灰色的 logo，光标们飞进来围着它转；下方用多国语言轮流写“点击图标”，等访客点击
//    （这一下点击也让浏览器允许播放声音）。点下去 logo 一弹、爆开一圈光，光标被冲散再聚拢
// 1. 一个光标把 logo 拖到那句话下方（够低，光标绕着它转圈时不挡字）
// 2. 光标把整句话画出来，画完后围着 logo 转圈，一个光标去点底部的 Play
// 3. 页面播放收拢动画：RESEARCH 放大，一个光标飞过去拍它一下 → 弹出脚注标 → 飞进方框位置
// 4. 底部的进度条弹出来：第二轮重建的头两个 layer 是“把 logo 缩小并拖进方框”（其他光标一起摸着它端过去）
//    和“从上往下给它上色”；logo 一放好，一个光标给它上色的同时，其他光标就一个接一个去干活：
//    重建电视（玻璃屏、复制出来的扫描线）和方框；先干完的光标绕着屏幕中间（方框外面一圈）转
// 6. 全部完成后 Play 出现，一个光标按下；光标从两边散开离场，然后电视“开机”：一震一闪，视频亮起并开始播放
// 光标绕圈是扁椭圆：横向约 ±140px，纵向约 ±70px（ORBIT_* 两个参数）
type SwarmSession = {
    readonly alive: boolean;
    gather(ms: number): Promise<void>;
    logoShow(o: () => { x: number; y: number; size: number }): void;
    logoDrag(getTo: () => { x: number; y: number; size: number }): Promise<void>;
    logoPaint(): Promise<void>;
    logoClick(): Promise<void>;
    pressLogo(): void;
    orbit(target: boolean | (() => { x: number; y: number })): void;
    tap(get: () => { x: number; y: number }): Promise<void>;
    build(o: { prepare: () => void; logo?: () => { x: number; y: number; size: number } }): Promise<void>;
    clickPlay(): Promise<void>;
    reveal(): void;
    relayout(): void;
    leave(): Promise<void>;
    close(): void;
};
type SwarmSessionOpts = {
    logo: { svg: string; color: string; glow?: string };
    crew?: number;
    builds?: number;
    tempo?: number;
    orbitScale?: number;
    orbitSquash?: number;
    onAbort?: () => void;
};
type StartSession = (opts: SwarmSessionOpts) => SwarmSession | null;

declare global {
    interface Window {
        SwarmCursors?: { session?: StartSession };
    }
}

/** 等 swarm 脚本加载好；超时（或被 CSP 拦掉）就返回 null，走普通动画开场 */
function waitForSwarm(ms: number) {
    return new Promise<StartSession | null>((resolve) => {
        const t0 = performance.now();
        const tick = () => {
            const session = window.SwarmCursors?.session;
            if (session) return resolve(session);
            if (performance.now() - t0 > ms) return resolve(null);
            setTimeout(tick, 50);
        };
        tick();
    });
}

const SWARM_CREW = 7;         // 光标数量
const ORBIT_SCALE = 0.6;      // 绕圈大小
const ORBIT_SQUASH = 0.5;     // 绕圈压扁程度（纵向 / 横向）
const ORBIT_HALF_H = 80;      // 椭圆纵向半径 + 光标本身的高度，用来算 logo 要放多低才不挡字
const LOGO_INTRO_SIZE = 60;   // 开场时屏幕中间 logo 的大小（和原来的 favicon 开场一样）
const LOGO_PARKED_SIZE = 60;  // 停在句子下方时的大小（保持开场的大 logo；拖进方框前光标会先把它缩小）

// 开场等待点击时 logo 下方轮流显示的提示
const CLICK_PROMPTS = [
    {lang: "en", text: "Click the icon"},
    {lang: "zh-CN", text: "点击图标"},
    {lang: "ja", text: "アイコンをクリック"},
    {lang: "ko", text: "아이콘을 클릭하세요"},
    {lang: "fr", text: "Cliquez sur l’icône"},
    {lang: "de", text: "Klicke auf das Symbol"},
    {lang: "es", text: "Haz clic en el icono"},
    {lang: "ru", text: "Нажмите на значок"},
];
const PROMPT_STEP = 1.5; // 每种语言停留（秒）

// 第二轮里背景视频的替身：一块关着的 CRT 屏幕（深灰玻璃、圆角、四周压暗、左上角一点反光），
// 光标会把它当成一块媒体框画出来（所以“视频一开始是黑的”），开机那一闪时换成真正的字符视频
const TV_GLASS =
    "data:image/svg+xml," +
    encodeURIComponent(
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 160 90' preserveAspectRatio='none'>" +
        "<defs>" +
        "<radialGradient id='g' cx='50%' cy='46%' r='72%'>" +
        "<stop offset='0' stop-color='#1d2126'/><stop offset='.55' stop-color='#0d0f12'/><stop offset='1' stop-color='#030304'/>" +
        "</radialGradient>" +
        "<radialGradient id='s' cx='22%' cy='10%' r='45%'>" +
        "<stop offset='0' stop-color='#fff' stop-opacity='.07'/><stop offset='1' stop-color='#fff' stop-opacity='0'/>" +
        "</radialGradient>" +
        "</defs>" +
        "<rect width='160' height='90' fill='#000'/>" +
        "<rect x='1.4' y='1.8' width='157.2' height='86.4' rx='5' ry='7.5' fill='url(#g)'/>" +
        "<rect x='1.4' y='1.8' width='157.2' height='86.4' rx='5' ry='7.5' fill='url(#s)'/></svg>",
    );

// 按词拆“首字母/其余”，首字母连起来正好是 RESEARCH
type Split = { pre: string; first: string; post: string };
const splitWord = (w: string): Split => {
    const m = w.match(/[A-Za-z0-9]/);
    if (!m) return {pre: "", first: w.charAt(0), post: w.slice(1)};
    const i = m.index ?? 0;
    return {pre: w.slice(0, i), first: w[i], post: w.slice(i + 1)};
};
const splits = words.map(splitWord);

// 研究聊天的地址：构建时可以用 NEXT_PUBLIC_CHAT_URL 写死（部署到正式域名时用这个），
// 本地开发则读 public/chat.json —— scripts/start-research-chat.mjs 每次启动都会写新地址，
// 因为那个服务的路径里带一个每次都会变的 token。
const APP_URL = process.env.NEXT_PUBLIC_CHAT_URL || "/chat";
const CHAT_JSON = "/chat.json";

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

const TITLE = splits.map((s) => s.first).join(""); // "RESEARCH"

/** 用页面字体在 100px 下实际排一次，返回文字宽度 */
function measureAt100(text: string) {
    const el = document.createElement("span");
    el.textContent = text;
    el.style.cssText = "position:absolute;visibility:hidden;white-space:pre;font-size:100px;font-weight:700;";
    document.body.appendChild(el);
    const width = el.getBoundingClientRect().width;
    el.remove();
    return width;
}

/** 按当前窗口算字号：整句一行放得下，RESEARCH 放大后不撑满屏幕 */
function computeSizes() {
    const W = window.innerWidth;
    const avail = W - (W >= 640 ? 160 : 32); // 减去 main 的左右 padding（p-4 / sm:p-20）
    return {
        // 整句必须一行放下（换行会在收拢时跳行）；句子比原来长，手机上的下限要放到 8px，
        // 否则 390px 宽的手机上会被下限顶宽、折成两行
        small: clamp((avail * 0.94) / (measureAt100(sentence) / 100), 8, 40),
        // 手机上不撑满屏幕（太压迫），只占 65% 宽；桌面最大 120px
        big: clamp((avail * (W < 640 ? 0.65 : 0.9)) / (measureAt100(TITLE) / 100), 32, 120),
        kerns: splits.map(kernAfterFirst),
    };
}

/**
 * 首字母和后半截分成两个盒子后，字体里这两个字之间的字距调整（kerning）就没了，
 * 比如 “To” 本来挨得很紧，拆开后 “ouch” 会往右挪一点。量出这个差值（em），
 * 加回到后半截的 margin-left 上，拆字版就和整词版逐像素对齐（swarm 交接时不会抽一下）。
 */
function kernAfterFirst({first, post}: Split) {
    if (!post) return 0;
    return (measureAt100(first + post) - measureAt100(first) - measureAt100(post)) / 100;
}

/** 内容块里各元素的统一入场：上浮 + 去模糊（swarm 开场时直接是最终状态，由光标画出来） */
const fadeUp = (delay: number, animated = true) => ({
    initial: animated ? {opacity: 0, y: 8, filter: "blur(6px)"} : false,
    animate: {opacity: 1, y: 0, filter: "blur(0px)"},
    transition: {duration: 0.7, ease: EASE_OUT, delay} satisfies Transition,
});

// ---------------- 小组件 ----------------

/** 非首字母部分：宽度收为 0，首字母自然向中间滑拢 */
function Rest({text, idx, collapsed, animated, kern = 0}: {
    text: string; idx: number; collapsed: boolean; animated: boolean; kern?: number;
}) {
    if (!text) return null;
    return (
        <motion.span
            className="inline-block overflow-hidden whitespace-nowrap align-bottom title-ink"
            initial={animated ? {opacity: 0, y: 24, filter: "blur(10px)"} : false}
            // kern：把首字母和后半截之间的字距调整补回来（见 kernAfterFirst），收拢时一起归零
            animate={collapsed
                ? {opacity: 0, y: -6, filter: "blur(6px)", width: 0, marginLeft: "0em"}
                : {opacity: 1, y: 0, filter: "blur(0px)", width: "auto", marginLeft: `${kern}em`}}
            transition={collapsed
                ? {duration: COLLAPSE_DUR, ease: EASE_IN_OUT, delay: idx * COLLAPSE_STAGGER}
                : {duration: IN_DUR, ease: EASE_OUT, delay: idx * IN_STAGGER}}
        >
            {text}
        </motion.span>
    );
}

/**
 * 第一轮 swarm 拍快照用的整句：每个词是一整段文字，光标按词来敲（而不是 “U” + “plift” 分开敲）。
 * 排版和下面拆成首字母的版本一致，点下 Play 的那一刻无缝换成拆字版再开始收拢。
 */
const WordsLine = ({fontSize}: { fontSize: number }) => (
    // 整句一个文本节点：光标一次只往一个节点里敲字。
    // 拆成 8 个词节点时，swarm 会同时往 8 个盒子里写，打字过程中画布上会留下
    // 别的词的残影（Read Read…）。宽度也先按整句量好，打一半时不会重排。
    <div className="relative flex justify-center items-end font-bold" style={{fontSize}}>
        <span
            className="inline-block whitespace-nowrap leading-[1.25] title-ink"
            style={{width: `${(measureAt100(sentence) * fontSize) / 100}px`}}
        >
            {sentence}
        </span>
    </div>
);

const LOGO_POINTS =
    "91.08,49.15 122.88,49.15 122.88,73.73 91.08,73.73 113.58,96.23 96.15,113.58 73.73,91.08 73.73,122.88 49.15,122.88 49.15,91.08 26.64,113.58 9.3,96.23 31.72,73.73 0,73.73 0,49.15 31.72,49.15 9.3,26.73 26.64,9.3 49.15,31.72 49.15,0 73.73,0 73.73,31.72 96.24,9.3 113.58,26.64 91.08,49.15";
// swarm 里被光标拖来拖去、上色的那个 logo：和下面的 <Logo/> 同形同色同光晕，最后无缝换成真的
const LOGO_SWARM = {
    svg: `<svg viewBox="0 0 123 123" fill="currentColor"><polygon points="${LOGO_POINTS}"/></svg>`,
    color: "#ceff1c",
    glow: "drop-shadow(0 0 12px rgba(206,255,28,0.45))",
};

/**
 * 开场提示：logo 下方一行小字，多国语言轮流“点击图标”，切换时去模糊 + 轻微上浮。
 * 位置在光标绕圈的椭圆之下，不会被挡住。
 */
function ClickPrompt() {
    const [i, setI] = useState(0);
    useEffect(() => {
        const t = setInterval(() => setI((k) => (k + 1) % CLICK_PROMPTS.length), PROMPT_STEP * 1000);
        return () => clearInterval(t);
    }, []);
    const p = CLICK_PROMPTS[i];
    return (
        <motion.div
            className="pointer-events-none fixed inset-x-0 z-20 flex flex-col items-center"
            style={{top: `calc(50% + ${LOGO_INTRO_SIZE / 2 + ORBIT_HALF_H + 10}px)`}}
            initial={{opacity: 0, y: 10, filter: "blur(8px)"}}
            animate={{opacity: 1, y: 0, filter: "blur(0px)", transition: {duration: 0.8, ease: EASE_OUT, delay: 0.6}}}
            exit={{opacity: 0, y: 6, filter: "blur(10px)", transition: {duration: 0.45, ease: EASE_IN_OUT}}}
            aria-live="polite"
        >
            {/* 一个小小的上指箭头，轻轻上下浮动，指向 logo */}
            <motion.span
                className="block h-2 w-2 rotate-45 border-l border-t border-accent/70"
                animate={{y: [0, -4, 0]}}
                transition={{duration: 1.6, ease: "easeInOut", repeat: Infinity}}
                aria-hidden="true"
            />
            <div className="mt-3 grid place-items-center">
                <AnimatePresence initial={false}>
                    <motion.p
                        key={p.lang}
                        lang={p.lang}
                        className="[grid-area:1/1] whitespace-nowrap font-mono text-[11px] uppercase tracking-[0.28em] text-white/55"
                        initial={{opacity: 0, y: 8, filter: "blur(6px)"}}
                        animate={{opacity: 1, y: 0, filter: "blur(0px)", transition: {duration: 0.5, ease: EASE_OUT}}}
                        exit={{opacity: 0, y: -6, filter: "blur(6px)", transition: {duration: 0.3, ease: EASE_IN_OUT}}}
                    >
                        {p.text}
                    </motion.p>
                </AnimatePresence>
            </div>
        </motion.div>
    );
}

const Logo = () => (
    <svg viewBox="0 0 123 123" aria-hidden="true" fill="currentColor"
         className="w-8 h-8 md:w-10 md:h-10 text-accent drop-shadow-[0_0_12px_rgba(206,255,28,0.45)]">
        <polygon points={LOGO_POINTS}/>
    </svg>
);

/** 大标题右上角弹出的脚注标：弹性冒出 → 轻微晃动 → 下沉模糊消失，像刚给标题加了一条引用 */
const Footnote = ({delay = MARK_DELAY}: { delay?: number }) => (
    // 外层负责定位（字号用 em，跟随标题一起放大），内层负责动画
    <span
        className="pointer-events-none absolute right-0 top-0 translate-x-[40%] -translate-y-[60%]"
        style={{fontSize: "0.42em"}}
        aria-hidden="true"
    >
        <motion.span
            className="block whitespace-nowrap font-bold text-accent drop-shadow-[0_0_12px_rgba(206,255,28,0.55)]"
            initial={{opacity: 0, scale: 0, rotate: 14, y: -8}}
            animate={{
                opacity: [0, 1, 1, 1, 0],
                scale: [0, 1.18, 0.95, 1, 0.85],
                rotate: [14, 0, 0, 0, 0],
                y: [-8, 0, 0, 0, 12],
                filter: ["blur(4px)", "blur(0px)", "blur(0px)", "blur(0px)", "blur(4px)"],
            }}
            transition={{duration: MARK_DUR, delay, times: [0, 0.18, 0.3, 0.76, 1], ease: "easeOut"}}
        >
            1
        </motion.span>
    </span>
);

const ArrowIcon = () => (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"
         className="w-3 h-3 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5">
        <path d="M7 17L17 7M17 7H7M17 7V17" stroke="currentColor" strokeWidth={3}/>
    </svg>
);

/** 方框四角的强调色角标 */
const CORNERS = [
    {cls: "-top-1 -left-1 border-t border-l", from: {x: 8, y: 8}},
    {cls: "-top-1 -right-1 border-t border-r", from: {x: -8, y: 8}},
    {cls: "-bottom-1 -left-1 border-b border-l", from: {x: 8, y: -8}},
    {cls: "-bottom-1 -right-1 border-b border-r", from: {x: -8, y: -8}},
];

// ---------------- 页面 ----------------

export default function Home() {
    const [phase, setPhase] = useState<Phase>("wait");
    const [sizes, setSizes] = useState<{ small: number; big: number; kerns: number[] } | null>(null);
    // null = 还没决定；true = swarm 开场（元素都是静态的，由光标画出来）；false = 普通动画开场
    const [swarm, setSwarm] = useState<boolean | null>(null);
    const [wordsOnly, setWordsOnly] = useState(false); // 第一轮快照：整句按整词排
    const [cardShown, setCardShown] = useState(false); // 方框（标题以外的部分）是否可见
    const [standIn, setStandIn] = useState(false);     // 第二轮快照：背景视频的黑屏替身
    const [tvOn, setTvOn] = useState(false);           // 全部完成后：电视开机，视频亮起并播放
    const [mark, setMark] = useState(false);           // swarm：光标拍了 RESEARCH 一下 → 冒出脚注标
    const [prompt, setPrompt] = useState(false);       // swarm：开场等待点击 logo 的多国语言提示
    const [chatUrl, setChatUrl] = useState(APP_URL);    // Open chat 的目标，见 CHAT_JSON

    // 本地研究聊天每次启动地址都不同：先按构建时的地址渲染，读到 chat.json 再换上去。
    useEffect(() => {
        let alive = true;
        fetch(CHAT_JSON, {cache: "no-store"})
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                if (alive && data && typeof data.url === "string" && data.url) setChatUrl(data.url);
            })
            .catch(() => undefined);
        return () => { alive = false; };
    }, []);

    const logoRef = useRef<HTMLDivElement>(null);      // 方框里的真 logo（swarm 把 logo 拖到这里）
    const titleRef = useRef<HTMLDivElement>(null);     // 收拢/放大中的标题（光标去拍它）
    const cardRef = useRef<HTMLDivElement>(null);      // 方框（第二阶段光标在它下方转圈）

    // 开场曲：一个 audio 元素 + 淡入淡出。把 mp3 直接拖到页面上也能立刻开唱
    // （拖放本身是用户手势，浏览器允许出声），不用放文件、不用改地址。
    const musicRef = useRef<HTMLAudioElement | null>(null);
    // 电视开机的一声：PS2 开机声（截掉前 2 秒、压低过），跟着开场曲一起预载
    const transitionRef = useRef<HTMLAudioElement | null>(null);
    // 喇叭键的静音状态：音乐、开机声都跟着它
    const mutedRef = useRef(false);
    const fadeAudio = useCallback((m: HTMLAudioElement | null, to: number, ms: number) => {
        if (!m) return Promise.resolve();
        const from = m.volume;
        const t0 = performance.now();
        return new Promise<void>((resolve) => {
            const tick = () => {
                const k = Math.min(1, (performance.now() - t0) / ms);
                m.volume = Math.max(0, Math.min(1, from + (to - from) * k));
                if (k < 1) return;
                clearInterval(timer);
                resolve();
            };
            // 用定时器而不是 requestAnimationFrame：面板在后台时 rAF 会被暂停，
            // 淡入会卡在 0 音量上，听起来就是"没有声音"。
            const timer = setInterval(tick, 25);
            tick();
        });
    }, []);

    const fadeTo = useCallback((to: number, ms: number) => {
        return fadeAudio(musicRef.current, to, ms);
    }, [fadeAudio]);

    useEffect(() => {
        const param = new URLSearchParams(location.search).get("music");
        const src = param && param !== "off" ? param : MUSIC_SRC;
        const load = (url: string, autoplay: boolean) => {
            musicRef.current?.pause();
            const a = new Audio(url);
            a.loop = true;
            a.volume = 0;
            a.muted = mutedRef.current;
            // 挂到 DOM 上（隐藏）：方便在控制台确认它真的在放，也避免个别浏览器压掉音量
            a.style.display = "none";
            document.body.appendChild(a);
            musicRef.current = a;
            if (autoplay) {
                // 直接把音量放到目标值再播：后台标签里淡入可能永远走不完
                a.volume = MUSIC_VOLUME;
                a.play().catch(() => undefined);
            }
        };

        // 开机声：预载，等电视亮起那一刻再播
        if (!transitionRef.current) {
            const tr = new Audio(TRANSITION_SRC);
            tr.preload = "auto";
            // 文件本身已经压到 0.45，这里再降一档：0.6 → 0.28 → 0.16（合计约原始音量的 1/14）
            tr.volume = 0.16;
            tr.muted = mutedRef.current;
            tr.style.display = "none";
            document.body.appendChild(tr);
            transitionRef.current = tr;
        }

        if (param) {
            if (param !== "off") load(src, false);
        } else {
            // 先看看默认文件在不在，不在就安静开场，不留下 404 噪音
            fetch(src, {method: "HEAD"})
                .then((r) => { if (r.ok) load(src, false); })
                .catch(() => undefined);
        }

        const onDragOver = (e: DragEvent) => {
            if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
        };
        // WebKit（Tern 的 WebView）只允许在用户手势的同一个任务里启动媒体。
        // 开场里的 play() 在几个 await 之后才跑，已经不算手势了，所以这里抓住第一次交互。
        const unlock = () => {
            const m = musicRef.current;
            if (m) {
                m.volume = MUSIC_VOLUME;
                m.play().catch(() => undefined);
            }
            window.removeEventListener("pointerdown", unlock, true);
            window.removeEventListener("keydown", unlock, true);
        };
        window.addEventListener("pointerdown", unlock, true);
        window.addEventListener("keydown", unlock, true);

        const onDrop = (e: DragEvent) => {
            const file = e.dataTransfer?.files?.[0];
            if (!file || !file.type.startsWith("audio/")) return;
            e.preventDefault();
            load(URL.createObjectURL(file), true);
        };
        window.addEventListener("dragover", onDragOver);
        window.addEventListener("drop", onDrop);
        return () => {
            window.removeEventListener("dragover", onDragOver);
            window.removeEventListener("drop", onDrop);
            window.removeEventListener("pointerdown", unlock, true);
            window.removeEventListener("keydown", unlock, true);
            musicRef.current?.pause();
            musicRef.current?.remove();
        };
    }, [fadeTo, fadeAudio]);

    useEffect(() => {
        let cancelled = false;
        let aborted = false;
        const timers: ReturnType<typeof setTimeout>[] = [];
        const at = (s: number, fn: () => void) => {
            timers.push(setTimeout(fn, s * 1000));
        };
        const wait = (s: number) => new Promise<void>((resolve) => at(s, resolve));
        // 每一步之后检查：被跳过（Esc / ✕）或组件卸载就停下
        const STOP = Symbol("stop");
        const step = async <T, >(p: Promise<T>) => {
            const v = await p;
            if (aborted || cancelled) throw STOP;
            return v;
        };

        // 等字体加载完，按真实字宽算字号，保证整句和 RESEARCH 在任何屏幕上都不换行
        // 自定义字体是按需加载的，显式 load 一次再量，避免量到回退字体
        const fontsReady = document.fonts
            ? document.fonts.load('700 100px "MyFont"', TITLE).then(() => document.fonts.ready)
            : Promise.resolve();
        // 窗口大小变了：重新算字号；swarm 正在重建的话，让它按新排版重新拍一次快照
        let sized = computeSizes();

        let session: SwarmSession | null = null;
        let onKey: ((e: KeyboardEvent) => void) | null = null;
        let resizeT: ReturnType<typeof setTimeout> | undefined;
        const onResize = () => {
            clearTimeout(resizeT);
            resizeT = setTimeout(() => {
                if (cancelled) return;
                sized = computeSizes();
                flushSync(() => setSizes(sized));
                session?.relayout();
            }, 120);
        };

        Promise.all([fontsReady.catch(() => undefined), waitForSwarm(4000)]).then(([, startSession]) => {
            if (cancelled) return;
            sized = computeSizes();
            setSizes(sized);
            window.addEventListener("resize", onResize);

            // 普通动画开场（swarm 脚本没加载到 / 被 CSP 拦截）
            const plain = () => {
                setSwarm(false);
                setCardShown(true);
                setPhase("in");
                TIMELINE.forEach(([p, t]) => at(t, () => setPhase(p)));
            };
            if (!startSession) return plain();

            // 按 Esc / ✕ 跳过：直接到最终画面
            const finish = () => {
                aborted = true;
                fadeTo(0, 250).then(() => musicRef.current?.pause());
                timers.forEach(clearTimeout);
                if (onKey) window.removeEventListener("keydown", onKey);
                setPrompt(false);
                setWordsOnly(false);
                setPhase("block");
                setCardShown(true);
                setStandIn(false);
                setTvOn(true);
            };

            const s = startSession({
                logo: LOGO_SWARM,
                crew: SWARM_CREW,
                builds: 2,
                tempo: 0.65, // 放慢节奏：让开场曲有呼吸的空间，别一眨眼就播完 // 第一段收尾停在“未完待续”的和弦上，第二段才落到完整的大和弦
                orbitScale: ORBIT_SCALE,
                orbitSquash: ORBIT_SQUASH,
                onAbort: finish,
            });
            if (!s) return plain();
            session = s;
            setSwarm(true);

            // swarm 的尺寸框/角标是它自己量的，长句子上量出来比实际字小一圈（574×18 对 1203×47），
            // 框永远套不住字。它只是装饰，所以把这一层覆盖关掉，只留光标和打字。
            // 覆盖层的宿主是会话启动后才挂上去的，所以隔一会儿再看，直到找到为止。
            const hideOverlay = (tries: number) => {
                const host = [...document.querySelectorAll("*")].find((el) => el.shadowRoot?.querySelector(".ov"));
                if (host?.shadowRoot) {
                    const hide = document.createElement("style");
                    hide.textContent = ".ov,.badges,.rulers,.ruler{display:none !important}";
                    host.shadowRoot.appendChild(hide);
                    // 那个喇叭按钮也要管住音乐：它给按钮加 .off 类表示静音，
                    // 所以盯住 class 就能同时覆盖点击和 M 快捷键。
                    const btn = host.shadowRoot.querySelector<HTMLButtonElement>('[data-a="sound"]');
                    if (btn) {
                        const sync = () => {
                            const off = btn.classList.contains("off");
                            mutedRef.current = off;
                            if (musicRef.current) musicRef.current.muted = off;
                            if (transitionRef.current) transitionRef.current.muted = off;
                        };
                        new MutationObserver(sync).observe(btn, {attributes: true, attributeFilter: ["class"]});
                        sync();
                    }
                    return;
                }
                if (tries < 200) timers.push(setTimeout(() => hideOverlay(tries + 1), 50));
            };
            hideOverlay(0);

            // 下面这些位置都是函数，每帧按当前窗口 / 排版重新算，调整窗口时 logo 和光标会跟着走
            const center = () => ({x: window.innerWidth / 2, y: window.innerHeight / 2, size: LOGO_INTRO_SIZE});
            // logo 停在句子下方，低到光标绕着它转圈时碰不到之后放大的 RESEARCH（行高 1.25），
            // 又不压到底部的控制条（约 64px 高）
            const parked = () => {
                const H = window.innerHeight;
                return {
                    x: window.innerWidth / 2,
                    y: Math.min(H / 2 + sized.big * 0.625 + ORBIT_HALF_H + 14, H - ORBIT_HALF_H - 64),
                    size: LOGO_PARKED_SIZE,
                };
            };
            // 第二阶段没活干的光标绕着屏幕中间转：一圈套在方框外面的椭圆，不挡方框里的字
            const ring = () => {
                const r = cardRef.current?.getBoundingClientRect();
                const W = window.innerWidth;
                const H = window.innerHeight;
                if (!r) return {x: W / 2, y: H / 2};
                return {
                    x: r.left + r.width / 2,
                    y: r.top + r.height / 2,
                    rx: Math.min(r.width / 2 + 60, W / 2 - 16),
                    ry: Math.min(r.height / 2 + 72, H / 2 - 70),
                };
            };
            // 方框里真 logo 的位置和大小（方框隐藏时也已经排好版）
            const home = () => {
                const r = logoRef.current?.querySelector("svg")?.getBoundingClientRect();
                return r ? {x: r.left + r.width / 2, y: r.top + r.height / 2, size: r.width} : parked();
            };
            // 光标拍 RESEARCH 的位置：右半边、偏上（脚注标从右上角冒出来）
            const titleSpot = () => {
                const r = titleRef.current?.getBoundingClientRect();
                return r ? {x: r.right - r.width * 0.16, y: r.top + r.height * 0.45} : center();
            };

            const run = async () => {
                // 0. 黑屏中间一个灰色 logo，光标们飞进来围着它转；画布先透明，让页面上的提示文字露出来。
                //    等访客点击 logo（或按 Enter / 空格）
                s.orbit(true);
                s.reveal();
                s.logoShow(center);
                setPrompt(true);
                onKey = (e: KeyboardEvent) => {
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        s.pressLogo();
                    }
                };
                window.addEventListener("keydown", onKey);
                await step(s.logoClick());
                window.removeEventListener("keydown", onKey);
                setPrompt(false);

                // 这一下点击同时是浏览器允许出声的手势：开场曲从这里开始
                if (musicRef.current) {
                    musicRef.current.volume = MUSIC_VOLUME;
                    musicRef.current.play().catch(() => { /* 没放音频就安静开场 */ });
                }

                await step(wait(0.9)); // 冲击波散开、光标重新聚拢

                // 1. 一个光标把 logo 拖到句子下方
                await step(s.logoDrag(parked));

                // 2. 光标把整句话一词一词画出来；画完围着 logo 转圈，一个光标去点 Play
                await step(s.build({
                    prepare: () => flushSync(() => {
                        setPhase("in");
                        setWordsOnly(true);
                    }),
                }));
                // 第一次 Play 只是让句子收拢，曲子继续放
                await step(s.clickPlay());

                // 3. 画布变透明，页面播放收拢动画：RESEARCH 放大 → 光标拍它一下弹出脚注标 → 飞进方框位置
                s.reveal();
                flushSync(() => setWordsOnly(false));
                await step(wait(0.25));
                setPhase("collapse");
                await step(wait(TOTAL_COLLAPSE - 0.2));
                setPhase("title");
                await step(wait(GROW_DUR * 0.8));
                await step(s.tap(titleSpot));
                setMark(true);
                await step(wait(MARK_DUR + 0.1));
                setPhase("block");
                await step(wait(FLY_DUR + 0.15));
                // 卡顿时飞入动画可能还没走完：等标题每个字母都真正落定（没有残留的位移），再拍第二轮的快照，
                // 否则画布上保留的标题会停在半空中的位置
                for (let i = 0; i < 60; i++) {
                    const letters = [...document.querySelectorAll("main [data-swarm-keep] > span")];
                    if (letters.length && letters.every((e) => getComputedStyle(e).transform === "none")) break;
                    await step(wait(0.05));
                }

                // 4. 第二轮重建开始，底部进度条弹出。头两个 layer：一个光标把 logo 缩小、拖到方框里它的位置
                //    （其他光标一起摸着它端过去），再从上往下给它上色；logo 一放好大家就开工重建电视和方框，
                //    先干完的围着中间转，标题保持不动
                s.orbit(ring);
                await step(s.build({
                    prepare: () => flushSync(() => {
                        setCardShown(true);
                        setStandIn(true);
                    }),
                    logo: home,
                }));
                // 和第一段一样：建完才出现 Play，一个光标去按
                // 最后一次 Play 才是"开始看"的那一刻：曲子在这里慢慢淡出（4 秒，不是一刀切）
                const lastPlay = s.clickPlay();
                fadeTo(0, 4000).then(() => musicRef.current?.pause());
                await step(lastPlay);

                // 6. 光标从两边散开离场，然后电视开机：一震一闪，视频亮起并开始播放
                await step(s.leave());
                await step(wait(0.2));
                s.close();
                flushSync(() => {
                    setStandIn(false);
                    setTvOn(true);
                });
                // 电视开机这一下：用采样（PS2 开机声，已截掉前 2 秒并压低）代替合成音
                transitionRef.current?.play().catch(() => undefined);
                // 6 秒后两秒淡出，别让开机声一直拖到空闲的页面上
                at(6, () => { fadeAudio(transitionRef.current, 0, 2000).then(() => transitionRef.current?.pause()); });
            };
            run().catch((err) => {
                if (err !== STOP) console.error(err);
            });
        });
        return () => {
            cancelled = true;
            musicRef.current?.pause();
            timers.forEach(clearTimeout);
            clearTimeout(resizeT);
            window.removeEventListener("resize", onResize);
            if (onKey) window.removeEventListener("keydown", onKey);
        };
    }, [fadeTo, fadeAudio]);

    const animated = swarm === false;               // 普通开场：各元素自己做入场动画
    const collapsed = phase !== "wait" && phase !== "in";
    const tv = animated ? phase === "block" : tvOn; // 背景视频亮起 + 播放
    const decor = animated || tvOn;                 // 扫描线 / 亮带 / 颗粒 / 压暗：电视开了才有

    return (
        <div className="fixed inset-0 overflow-hidden overscroll-none touch-none select-none">
            {/* 背景：程序化渐变场 + 字符画，电视“开机”时从中心开始“解码”扫描入场（swarm 不拍它，用下面的黑屏替身） */}
            <div data-swarm-ignore="">
                <AsciiField revealed={tv} revealDuration={2.4} className="fixed inset-0 z-0"/>
            </div>
            {/* 第二轮重建时的“关着的电视”：只有一块黑玻璃；开机时撤掉 */}
            {standIn && (
                <div className="pointer-events-none fixed inset-0 z-0" aria-hidden="true">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={TV_GLASS} alt="" draggable={false} className="absolute inset-0 h-full w-full"/>
                </div>
            )}
            {decor && (
                <>
                    {/* 中心压暗，保证文字可读 */}
                    <div className="pointer-events-none fixed inset-0 z-0 bg-[radial-gradient(ellipse_at_center,rgba(0,0,0,0.35)_0%,rgba(0,0,0,0)_55%)]"/>
                    {/* 扫描线交给 shader 里的细纹，页面上不再叠一层硬条纹 */}
                    {/* 全屏胶片颗粒 */}
                    <div className="grain pointer-events-none fixed inset-0 z-30 opacity-[0.06] mix-blend-overlay"/>
                </>
            )}
            {/* 开场：多国语言轮流提示“点击图标” */}
            <AnimatePresence>{prompt && <ClickPrompt/>}</AnimatePresence>

            <main className="relative z-10 grid h-full place-items-center p-4 sm:p-20">
                {sizes && phase !== "wait" && (
                    <LayoutGroup>
                        {phase !== "block" ? (
                            wordsOnly ? (
                                /* 第一轮 swarm：整句由光标一词一词画出来 */
                                <WordsLine fontSize={sizes.small}/>
                            ) : (
                                /* 阶段 1~3：整句入场 → 非首字母收拢 → RESEARCH 放大 */
                                <div
                                    ref={titleRef}
                                    className={`relative flex flex-wrap justify-center items-end font-bold${mark && !animated ? " title-boop" : ""}`}
                                    style={{
                                        fontSize: phase === "title" ? sizes.big : sizes.small,
                                        letterSpacing: phase === "title" ? "-0.012em" : "0.02em",
                                        transition: `font-size ${GROW_DUR}s cubic-bezier(${EASE_IN_OUT.join(",")}), letter-spacing ${GROW_DUR}s cubic-bezier(${EASE_IN_OUT.join(",")})`,
                                    }}
                                >
                                    {splits.map(({pre, first, post}, idx) => (
                                        <span key={idx} className="inline-flex items-end leading-[1.25]">
                                            {idx > 0 && (
                                                <motion.span
                                                    className="inline-block"
                                                    initial={{width: "0.3em"}}
                                                    animate={{width: collapsed ? "0em" : "0.3em"}}
                                                    transition={{duration: COLLAPSE_DUR, ease: EASE_IN_OUT, delay: idx * COLLAPSE_STAGGER}}
                                                />
                                            )}
                                            <Rest text={pre} idx={idx} collapsed={collapsed} animated={animated}/>
                                            <motion.span
                                                layoutId={`initial-${idx}`}
                                                className="inline-block title-ink"
                                                initial={animated ? {opacity: 0, y: 24, filter: "blur(10px)"} : false}
                                                animate={{opacity: 1, y: 0, filter: "blur(0px)"}}
                                                transition={{duration: IN_DUR, ease: EASE_OUT, delay: idx * IN_STAGGER}}
                                            >
                                                {first}
                                            </motion.span>
                                            <Rest text={post} idx={idx} collapsed={collapsed} animated={animated} kern={sizes.kerns[idx]}/>
                                        </span>
                                    ))}
                                    {/* 普通开场：放大后自己冒出来；swarm 开场：光标拍了一下才冒 */}
                                    {phase === "title" && (animated ? <Footnote/> : mark && <Footnote delay={0}/>)}
                                </div>
                            )
                        ) : (
                            /* 阶段 4：大标题飞入方框位置；swarm 开场时方框先隐藏，第二轮由光标画出来 */
                            <div
                                ref={cardRef}
                                className="group relative w-full max-w-[40rem]"
                                style={cardShown ? undefined : {visibility: "hidden"}}
                                onPointerMove={(e) => {
                                    // 卡片的聚光跟着指针走：给集团内的渐变一个圆心
                                    const r = e.currentTarget.getBoundingClientRect();
                                    e.currentTarget.style.setProperty("--mx", `${e.clientX - r.left}px`);
                                    e.currentTarget.style.setProperty("--my", `${e.clientY - r.top}px`);
                                }}
                            >
                                {/* 玻璃底板：先横向展开成一条线，再纵向打开 */}
                                <motion.div
                                    className="absolute inset-0 overflow-hidden bg-black/70 backdrop-blur-xl ring-1 ring-white/10 shadow-[0_40px_120px_-30px_rgba(0,0,0,0.95)]"
                                    initial={animated ? {clipPath: "inset(50% 50% 50% 50%)"} : false}
                                    animate={{clipPath: ["inset(50% 50% 50% 50%)", "inset(50% 0% 50% 0%)", "inset(0% 0% 0% 0%)"]}}
                                    transition={{duration: 1.0, times: [0, 0.45, 1], ease: EASE_IN_OUT, delay: 0.1}}
                                >
                                    <div className="grain absolute inset-0 opacity-[0.08] mix-blend-overlay"/>
                                    <div className="absolute inset-0 bg-[radial-gradient(120%_80%_at_0%_0%,rgba(206,255,28,0.08),transparent_55%)]"/>
                                    {/* 指针聚光：同一个径向渐变，圆心跟着指针（CSS 变量由上面的 onPointerMove 写） */}
                                    <div
                                        className="absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
                                        style={{
                                            background:
                                                "radial-gradient(230px circle at var(--mx, 50%) var(--my, 50%), rgba(206,255,28,0.16), rgba(206,255,28,0.04) 45%, transparent 72%)",
                                        }}
                                    />
                                    <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/40 to-transparent"/>
                                    <div className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent"/>
                                    {/* 一次性的光泽扫过（swarm 开场时在电视亮起的那一下） */}
                                    {(animated || tvOn) && (
                                        <motion.div
                                            className="absolute inset-y-0 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/[0.08] to-transparent"
                                            initial={{left: "-40%"}}
                                            animate={{left: "140%"}}
                                            transition={{duration: 1.3, ease: EASE_IN_OUT, delay: animated ? 1.0 : 0.35}}
                                        />
                                    )}
                                </motion.div>

                                {CORNERS.map(({cls, from}, i) => (
                                    <motion.span
                                        key={i}
                                        className={`absolute size-3 border-accent ${cls}`}
                                        initial={animated ? {opacity: 0, ...from} : false}
                                        animate={{opacity: 1, x: 0, y: 0}}
                                        transition={{duration: 0.6, ease: EASE_OUT, delay: 0.9}}
                                    />
                                ))}

                                <div className="relative flex flex-col md:flex-row gap-6 md:gap-8 p-6 md:p-8">
                                    {/* 左：Logo + 标题 + 副标题 */}
                                    <div className="flex flex-col flex-1">
                                        <div className="flex items-center gap-2">
                                            {/* swarm 开场时由光标拖过来、上色的就是它；第二轮快照不拍（画布上已经有那个 logo 了） */}
                                            <motion.div
                                                ref={logoRef}
                                                data-swarm-ignore=""
                                                initial={animated ? {opacity: 0, scale: 0.4, rotate: -180} : false}
                                                animate={{opacity: 1, scale: 1, rotate: 0}}
                                                transition={{type: "spring", stiffness: 140, damping: 16, delay: 0.85}}
                                                whileHover={{rotate: 90}}
                                            >
                                                <Logo/>
                                            </motion.div>
                                            {/* 标题：一直可见（方框隐藏时也是）；第二轮 swarm 里保留原样，不重画 */}
                                            <span
                                                data-swarm-keep=""
                                                className="inline-flex text-3xl md:text-4xl font-bold leading-[1.25] tracking-[0.02em]"
                                                style={{visibility: "visible"}}
                                            >
                                                {splits.map(({first}, idx) => (
                                                    <motion.span
                                                        key={idx}
                                                        layoutId={`initial-${idx}`}
                                                        className="inline-block title-ink"
                                                        transition={{layout: {duration: FLY_DUR, ease: EASE_IN_OUT}}}
                                                    >
                                                        {first}
                                                    </motion.span>
                                                ))}
                                            </span>
                                        </div>
                                        <motion.p
                                            className="mt-2 pl-10 md:pl-12 font-mono text-[11px] leading-relaxed tracking-wide text-white/50"
                                            {...fadeUp(1.0, animated)}
                                        >
                                            Every answer opens the source it came from.
                                        </motion.p>
                                    </div>

                                    {/* 分隔线 */}
                                    <motion.div
                                        className="hidden md:block w-px self-stretch origin-top bg-gradient-to-b from-transparent via-white/20 to-transparent"
                                        initial={animated ? {scaleY: 0} : false}
                                        animate={{scaleY: 1}}
                                        transition={{duration: 0.8, ease: EASE_IN_OUT, delay: 0.95}}
                                    />

                                    {/* 右：链接 / 版权 */}
                                    <div className="flex flex-col md:items-end gap-1.5 md:min-w-[9rem]">
                                        <motion.a
                                            href={chatUrl}
                                            // 同一个标签里打开：终端里的 webview 会拦 target=_blank
                                            className="group relative inline-flex items-center gap-1.5 self-start md:self-end font-mono text-xs uppercase tracking-[0.18em] text-white/85 transition-colors hover:text-accent after:absolute after:left-0 after:-bottom-0.5 after:h-px after:w-full after:origin-right after:scale-x-0 after:bg-accent after:transition-transform after:duration-300 hover:after:origin-left hover:after:scale-x-100"
                                            {...fadeUp(1.1, animated)}
                                        >
                                            Open chat
                                            <ArrowIcon/>
                                        </motion.a>
                                        <div className="flex-1 min-h-3"/>
                                        <motion.p
                                            className="font-mono text-[10px] uppercase leading-relaxed tracking-[0.16em] text-white/35 md:text-right"
                                            {...fadeUp(1.3, animated)}
                                        >
                                            © RESEARCH CHAT
                                            <br/>
                                            sources first.
                                        </motion.p>
                                    </div>
                                </div>

                                {/* 方框下方一行小字：源码仓库 + 许可证（第二轮由光标敲出来） */}
                                <motion.p
                                    className="absolute inset-x-0 top-full mt-4 flex justify-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-white/35"
                                    {...fadeUp(1.4, animated)}
                                >
                                    <a href="https://github.com/CtrlcvsNya/uwu.cat" target="_blank" rel="noreferrer"
                                       className="transition-colors hover:text-accent">
                                        Adapted from uwu.cat
                                    </a>
                                    <span aria-hidden="true">·</span>
                                    <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer license"
                                       className="transition-colors hover:text-accent">
                                        CC BY-SA 4.0
                                    </a>
                                </motion.p>
                            </div>
                        )}
                    </LayoutGroup>
                )}
            </main>
            {/* Swarm 光标（基于 Joel Califa 的 Swarm），只由上面的开场调用：不显示悬浮按钮、不绑快捷键 */}
            <Script src="/swarm-cursors.js" strategy="afterInteractive" data-trigger="none" data-hotkey=""/>
        </div>
    );
}
