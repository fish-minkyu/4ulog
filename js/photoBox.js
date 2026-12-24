{
    const $ = (i) => document.getElementById(i),
        SW = 1040,
        SH = 700,
        N = 8,
        AR = SW / SH;
    const mk = (w, h) => {
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        return c;
    };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    let conf = { frame: 0, timer: 3 };
    try {
        Object.assign(conf, JSON.parse(localStorage.getItem("booth2") || "{}"));
    } catch {}
    if (!FRAMES[conf.frame]) conf.frame = 0;
    if (![3, 6, 10].includes(conf.timer)) conf.timer = 3;
    const keep = () => {
        try {
            localStorage.setItem("booth2", JSON.stringify(conf));
        } catch {}
    };
    const imgs = FRAMES.map((f) => {
        const i = new Image();
        i.src = f.src;
        return i;
    });
    let shots = [],
        picks = [],
        stream = null,
        video = null,
        run = 0,
        skip = false,
        downloads = null;
    const inClaude = !!window.claude?.use;
    if (inClaude)
        window.claude
            .use("downloads")
            .then((d) => (downloads = d))
            .catch(() => {});

    /* ---------- photos ---------- */
    function cover(src, sw, sh, mirror, w = SW, h = SH) {
        const c = mk(w, h),
            x = c.getContext("2d");
        let cw = sw,
            ch = sw / AR;
        if (ch > sh) {
            ch = sh;
            cw = sh * AR;
        }
        if (mirror) {
            x.translate(w, 0);
            x.scale(-1, 1);
        }
        x.imageSmoothingQuality = "high";
        x.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, w, h);
        return c;
    }

    /* ---------- screens ---------- */
    const NAMES = ["시작", "프레임", "옵션", "촬영", "사진 선택"],
        AT = { start: 0, frame: 1, opts: 2, shoot: 3, pick: 4, done: 4 };
    document.querySelectorAll(".steps").forEach((o) => {
        const k = AT[o.parentElement.id.slice(2)];
        o.innerHTML = NAMES.map(
            (n, i) =>
                `<li class="${i <= k ? "on" : ""}"${i === k ? ' aria-current="step"' : ""}>${n}</li>`,
        ).join("");
    });
    $("trio").innerHTML = [1, 0, 2]
        .map((i) => `<img alt="" src="${FRAMES[i].src}">`)
        .join("");
    function show(id) {
        for (const s in AT) $("s-" + s).hidden = s !== id;
        $("optframe").src = $("bigframe").src = FRAMES[conf.frame].src;
        if (id === "frame")
            $("frames").children[conf.frame].scrollIntoView({
                block: "nearest",
                inline: "center",
            });
    }
    const say = (id, t) => {
        $(id).textContent = t;
        $(id).hidden = !t;
    };
    function chooser(el, list, cur, fill, set) {
        el.replaceChildren(
            ...list.map((v, i) => {
                const b = document.createElement("button");
                b.type = "button";
                fill(b, v);
                b.setAttribute("aria-pressed", cur() === i);
                b.onclick = () => {
                    set(i);
                    keep();
                    mark(el, i);
                    b.scrollIntoView({
                        block: "nearest",
                        inline: "center",
                        behavior: "smooth",
                    });
                };
                return b;
            }),
        );
    }
    const mark = (el, i) =>
        [...el.children].forEach((c, j) =>
            c.setAttribute("aria-pressed", j === i),
        );
    const T = [3, 6, 10];
    chooser(
        $("frames"),
        FRAMES,
        () => conf.frame,
        (b, f) => {
            const i = new Image();
            i.src = f.src;
            i.alt = "";
            b.append(i, f.name);
        },
        (i) => {
            conf.frame = i;
            $("bigframe").src = FRAMES[i].src;
        },
    );
    chooser(
        $("timers"),
        T,
        () => T.indexOf(conf.timer),
        (b, v) => (b.textContent = v + "초"),
        (i) => (conf.timer = T[i]),
    );
    /* carousel layout (set in CSS): the frame resting in the middle of the carousel is the chosen one */
    let st;
    $("frames").addEventListener("scroll", () => {
        if (getComputedStyle($("frames")).overflowX !== "auto") return;
        clearTimeout(st);
        st = setTimeout(() => {
            const f = $("frames");
            if (!f.clientWidth) return;
            const r = f.getBoundingClientRect(),
                m = r.left + r.width / 2;
            let k = 0,
                d = 1e9;
            [...f.children].forEach((c, i) => {
                const q = c.getBoundingClientRect(),
                    e = Math.abs(q.left + q.width / 2 - m);
                if (e < d) {
                    d = e;
                    k = i;
                }
            });
            conf.frame = k;
            mark(f, k);
            keep();
        }, 120);
    });
    document
        .querySelectorAll("[data-to]")
        .forEach((b) => (b.onclick = () => show(b.dataset.to)));
    $("enter").onclick = () => show("frame");

    let ac = null,
        face = "user",
        guide = true;
    function beep(f, d = 0.09) {
        try {
            ac ??= new (window.AudioContext || window.webkitAudioContext)();
            const o = ac.createOscillator(),
                g = ac.createGain();
            o.frequency.value = f;
            g.gain.value = 0.12;
            g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + d);
            o.connect(g).connect(ac.destination);
            o.start();
            o.stop(ac.currentTime + d);
        } catch {}
    }
    const drop = () => {
        stream?.getTracks().forEach((t) => t.stop());
        stream = null;
    };
    function stopCam() {
        run++;
        drop();
    }
    const flag = (v) => {
        try {
            v
                ? sessionStorage.setItem("booth-resume", "1")
                : sessionStorage.removeItem("booth-resume");
        } catch {}
    };
    async function camera() {
        if (!navigator.mediaDevices?.getUserMedia)
            throw Object.assign(Error(), { name: "NotAllowedError" });
        drop();
        stream = await navigator.mediaDevices.getUserMedia({
            video: {
                width: { ideal: 1920 },
                height: { ideal: 1080 },
                facingMode: face,
            },
            audio: false,
        });
        const v = document.createElement("video");
        v.playsInline = true;
        v.muted = true;
        v.srcObject = stream;
        await v.play();
        video = v;
    }
    async function openStudio() {
        say("msg", "");
        $("open").disabled = true;
        beep(1, 0.01);
        flag(true);
        try {
            await camera();
            flag(false);
            shots = [];
            picks = [];
            reel();
            show("shoot");
            $("begin").hidden = false;
            $("now").hidden = true;
            $("flip").disabled = false;
            $("count").textContent = "";
            $("shotno").textContent = "준비";
            live(++run);
            $("begin").textContent = "촬영 시작";
        } catch (e) {
            stopCam();
            flag(false);
            show("opts");
            say(
                "msg",
                e.name === "NotFoundError"
                    ? "연결된 카메라가 없습니다. 카메라를 연결하거나 사진을 불러와 주세요."
                    : e.name === "NotReadableError"
                      ? "다른 프로그램이 카메라를 쓰고 있습니다. 그 프로그램을 끄고 다시 눌러 주세요."
                      : "여기서는 카메라를 쓸 수 없습니다. 카메라 권한을 허용하거나 크롬 또는 사파리에서 열어 주세요. 사진 불러오기는 바로 쓸 수 있습니다.",
            );
        }
        $("open").disabled = false;
    }
    $("open").onclick = $("again").onclick = openStudio;
    $("flip").onclick = async () => {
        $("flip").disabled = true;
        face = face === "user" ? "environment" : "user";
        try {
            await camera();
        } catch {
            face = "user";
            try {
                await camera();
            } catch {
                stopCam();
                show("opts");
                say("msg", "카메라를 전환하지 못했습니다. 다시 시도해 주세요.");
            }
        }
        $("flip").disabled = false;
    };
    $("guide").onclick = () => {
        guide = !guide;
        $("guide").textContent = guide ? "그림 숨기기" : "그림 보기";
    };
    async function live(id) {
        const v = $("view"),
            x = v.getContext("2d");
        while (id === run) {
            if (stream && video.videoWidth) {
                x.drawImage(
                    cover(
                        video,
                        video.videoWidth,
                        video.videoHeight,
                        face === "user",
                    ),
                    0,
                    0,
                );
                if (guide) {
                    const s = shots.length % 4;
                    x.drawImage(
                        imgs[conf.frame],
                        40,
                        40 + 370 * s,
                        520,
                        350,
                        0,
                        0,
                        SW,
                        SH,
                    );
                }
            }
            await new Promise((r) => requestAnimationFrame(r));
        }
    }
    function reel() {
        $("reel").replaceChildren(
            ...Array.from({ length: N }, (_, i) => {
                const d = document.createElement("div");
                if (shots[i]) {
                    const c = mk(208, 140);
                    c.getContext("2d").drawImage(shots[i], 0, 0, 208, 140);
                    d.append(c);
                } else d.textContent = i + 1;
                return d;
            }),
        );
    }
    $("begin").onclick = async () => {
        const id = run;
        $("begin").hidden = true;
        $("now").hidden = false;
        $("flip").disabled = true;
        while (shots.length < N && id === run) {
            $("shotno").textContent = `${shots.length + 1} / ${N}`;
            skip = false;
            for (let s = conf.timer; s > 0 && !skip; s--) {
                $("count").textContent = s;
                beep(s <= 3 ? 880 : 560);
                for (let k = 0; k < 20 && !skip; k++) {
                    await sleep(50);
                    if (id !== run) return;
                }
            }
            $("count").textContent = "";
            const photo = cover(
                video,
                video.videoWidth,
                video.videoHeight,
                face === "user",
            );
            $("flash").classList.remove("on");
            void $("flash").offsetWidth;
            $("flash").classList.add("on");
            beep(1500, 0.16);
            shots.push(photo);
            reel();
            await sleep(700);
        }
        if (id === run) {
            stopCam();
            toPick();
        }
    };
    $("now").onclick = () => (skip = true);
    $("quit").onclick = () => {
        stopCam();
        show("opts");
    };
    addEventListener("keydown", (e) => {
        if (
            !$("s-shoot").hidden &&
            e.code === "Space" &&
            e.target.tagName !== "BUTTON"
        ) {
            e.preventDefault();
            $("begin").hidden ? (skip = true) : $("begin").click();
        }
        if (!$("s-pick").hidden && /^[1-8]$/.test(e.key) && shots[e.key - 1])
            toggle(e.key - 1);
    });
    $("files").onchange = async (e) => {
        const fs = [...e.target.files].slice(0, N);
        e.target.value = "";
        if (!fs.length) return;
        if (fs.length < 4)
            return say(
                "msg",
                "사진을 4장 이상 골라 주세요. 최대 8장까지 불러옵니다.",
            );
        shots = [];
        picks = [];
        $("open").disabled = true;
        for (const [i, f] of fs.entries()) {
            say("msg", `사진 ${i + 1} / ${fs.length} 불러오는 중입니다.`);
            const u = URL.createObjectURL(f);
            try {
                const im = new Image();
                im.src = u;
                await im.decode();
                shots.push(cover(im, im.naturalWidth, im.naturalHeight, false));
            } catch (err) {
                console.warn(err);
            }
            URL.revokeObjectURL(u);
        }
        $("open").disabled = false;
        if (shots.length < 4)
            return say(
                "msg",
                "열 수 없는 사진이 있어 4장을 채우지 못했습니다. JPG나 PNG 사진으로 다시 골라 주세요.",
            );
        say("msg", "");
        toPick();
    };

    /* ---------- choose and save ---------- */
    function toPick() {
        picks = [];
        show("pick");
        drawShots();
        compose();
    }
    function toggle(i) {
        const k = picks.indexOf(i);
        k >= 0 ? picks.splice(k, 1) : picks.length < 4 && picks.push(i);
        drawShots();
        compose();
    }
    function drawShots() {
        $("left").textContent = `${picks.length} / 4`;
        $("finish").disabled = picks.length < 4;
        $("shots").replaceChildren(
            ...shots.map((s, i) => {
                const b = document.createElement("button"),
                    k = picks.indexOf(i),
                    c = mk(520, 350);
                c.getContext("2d").drawImage(s, 0, 0, 520, 350);
                b.type = "button";
                b.append(c);
                b.setAttribute("aria-pressed", k >= 0);
                b.setAttribute(
                    "aria-label",
                    `${i + 1}번 사진` + (k >= 0 ? `, ${k + 1}번째 칸` : ""),
                );
                if (k >= 0) {
                    const n = document.createElement("b");
                    n.textContent = k + 1;
                    b.append(n);
                }
                b.onclick = () => {
                    toggle(i);
                    $("shots").children[i].focus({ preventScroll: true });
                };
                return b;
            }),
        );
    }
    function compose() {
        const x = $("strip").getContext("2d");
        x.fillStyle = "#fff";
        x.fillRect(0, 0, 1200, 3600);
        for (let i = 0; i < 4; i++) {
            const y = 80 + 740 * i;
            if (shots[picks[i]]) x.drawImage(shots[picks[i]], 80, y, SW, SH);
            else {
                x.fillStyle = "#ececee";
                x.fillRect(80, y, SW, SH);
                x.fillStyle = "#a1a1a6";
                x.font = '600 120px "Pretendard Variable",sans-serif';
                x.textAlign = "center";
                x.fillText(i + 1, 600, y + 400);
            }
        }
        x.imageSmoothingQuality = "high";
        x.drawImage(imgs[conf.frame], 0, 0, 1200, 3600);
    }
    $("finish").onclick = () => {
        $("final").src = $("strip").toDataURL("image/png");
        say("msg2", "");
        show("done");
    };
    $("home").onclick = () => {
        shots = [];
        picks = [];
        show("start");
    };
    async function save() {
        const blob = await new Promise((r) =>
                $("strip").toBlob(r, "image/png"),
            ),
            d = new Date(),
            p = (n) => String(n).padStart(2, "0");
        const filename = `photo_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`;
        const fallback = () =>
            say(
                "msg2",
                "완성된 사진을 길게 누르거나 오른쪽 클릭해서 저장하세요.",
            );
        if (inClaude) {
            if (!downloads) return fallback();
            try {
                await downloads.save({ filename, data: blob });
                say("msg2", "저장을 요청했습니다.");
            } catch {
                fallback();
            }
            return;
        }
        const file = new File([blob], filename, { type: "image/png" });
        if (
            matchMedia("(pointer:coarse)").matches &&
            navigator.canShare?.({ files: [file] })
        ) {
            try {
                await navigator.share({ files: [file] });
            } catch (e) {
                if (e.name !== "AbortError") fallback();
            }
            return;
        }
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 6e4);
        say("msg2", "다운로드 폴더에 저장했습니다.");
    }
    $("save").onclick = save;
    addEventListener("pagehide", stopCam);
    /* allowing the camera can reload the page once: come back to the options screen */
    let back = false;
    try {
        back = sessionStorage.getItem("booth-resume") === "1";
    } catch {}
    flag(false);
    show(back ? "opts" : "start");
    if (back)
        say(
            "msg",
            "카메라 권한이 바뀌었습니다. 촬영하기를 한 번 더 눌러 주세요.",
        );
}
