// ==UserScript==
// @name         豆瓣一键举报低分评论（石榴红海鲜号 - v6.9.12 Cherry Soda版）
// @namespace    http://tampermonkey.net/
// @version      6.9.12
// @description  Cherry Soda 窗口UI；起手先切至【看过-最新】，非手动暂停掉回待机时5秒后原地继续本页，保持【看过最新 → 在看最新 → 看过热门 → 在看热门】循环。
// @author       海鲜
// @match        *://movie.douban.com/subject/36466246/comments*
// @match        *://movie.douban.com/subject/37069655/comments*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function() {
    'use strict';
        // 禁止在 iframe 中运行
    if (window.top !== window.self) {
        return;
    }

    // 检查当前域名
    if (location.hostname !== 'movie.douban.com') {
        return;
    }

    // 检查是否属于指定页面
    const allowedPaths = [
        '/subject/36466246/comments',
        '/subject/37069655/comments'
    ];

    const currentPath = location.pathname.replace(/\/$/, '');

    if (!allowedPaths.includes(currentPath)) {
        return;
    }

    // 🛡️【核心防卡死锁】：全静默拦截原生 alert 与 confirm
    const noop = () => {};
    if (typeof unsafeWindow !== 'undefined') {
        unsafeWindow.alert = noop;
        unsafeWindow.confirm = () => true;
    }
    window.alert = noop;
    window.confirm = () => true;

    // 🔬 【净化版海鲜弹药库】
    const SEAFOOD_TARGETS = [
        ["引战", ""],
        ["影响评分公正性", ""],
        ["辱骂攻击", "人身攻击"], ["辱骂攻击", "侮辱谩骂"],
        ["网络暴力", "歧视偏见"], ["网络暴力", "谩骂攻击"], ["网络暴力", "煽动性"],
        ["饭圈乱象", "网络水军"], ["饭圈乱象", "造谣爆料"], ["饭圈乱象", "干扰舆论"],
        ["不实信息", "虚假新闻"], ["不实信息", "社会谣言"]
    ];

    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    let uiRoot, panel, dotEl, statusText, noticeEl, logArea;
    let isSubmitting = false;
    let isLoopRunning = false;
    let isRecovering = false;
    let lastHighlightedNameEl = null;
    let currentUrl = window.location.href;
    let mouseX = 0, mouseY = 0;
    let watchdogTimer = null;
    const pageMountTime = Date.now();

    document.addEventListener('mousemove', (e) => {
        mouseX = e.clientX;
        mouseY = e.clientY;
    });

    const getAutoStatus = () => {
        try { return localStorage.getItem('db_auto_report_running') === 'true'; }
        catch (e) { return false; }
    };
    const setAutoStatus = (val) => {
        try { localStorage.setItem('db_auto_report_running', String(val)); }
        catch (e) { console.error('存储状态失败', e); }
    };

    const hasBootstrapped = () => {
        try { return sessionStorage.getItem('db_seafood_bootstrapped') === 'true'; }
        catch (e) { return false; }
    };
    const setBootstrapped = (val) => {
        try { sessionStorage.setItem('db_seafood_bootstrapped', val ? 'true' : 'false'); }
        catch (e) { console.error('存储起手标记失败', e); }
    };

    function getRescueKey() {
        return `db_seafood_rescued_${window.location.href}`;
    }

    function hasRescuedCurrentUrl() {
        try { return sessionStorage.getItem(getRescueKey()) === 'true'; }
        catch (e) { return false; }
    }

    function markRescuedCurrentUrl() {
        try { sessionStorage.setItem(getRescueKey(), 'true'); }
        catch (e) { console.error('存储救援标记失败', e); }
    }

    function getZoneLabel() {
        const urlParams = new URLSearchParams(window.location.search);
        const statusLabel = urlParams.get('status') === 'P' ? '看过' : '在看';
        const sortLabel = urlParams.get('sort') === 'time' ? '最新' : '热门';
        return `${statusLabel}·${sortLabel}`;
    }

    async function simulateMouseMove(toEl) {
        if (!toEl || !getAutoStatus()) return;
        try {
            const rect = toEl.getBoundingClientRect();
            const targetX = rect.left + rect.width / 2 + (Math.random() * 10 - 5);
            const targetY = rect.top + rect.height / 2 + (Math.random() * 6 - 3);
            const startX = mouseX || window.innerWidth / 2;
            const startY = mouseY || window.innerHeight / 2;
            const controlX = startX + (targetX - startX) * 0.5 + (Math.random() * 100 - 50);
            const controlY = startY + (targetY - startY) * 0.5 + (Math.random() * 100 - 50);
            const steps = 12;

            for (let i = 0; i <= steps; i++) {
                if (!getAutoStatus()) return;
                const t = i / steps;
                const currX = (1 - t) * (1 - t) * startX + 2 * (1 - t) * t * controlX + t * t * targetX;
                const currY = (1 - t) * (1 - t) * startY + 2 * (1 - t) * t * controlY + t * t * targetY;
                document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, view: window, clientX: currX, clientY: currY }));
                if (i % 4 === 0) await sleep(10);
            }
        } catch (e) { console.log('微扰'); }
    }

    function dispatchRealClick(element) {
        if (!element) return;
        const opts = { bubbles: true, cancelable: true, view: window };
        element.dispatchEvent(new MouseEvent('mouseover', opts));
        element.dispatchEvent(new MouseEvent('mousedown', opts));
        element.dispatchEvent(new MouseEvent('mouseup', opts));
        element.dispatchEvent(new MouseEvent('click', opts));
    }

    async function waitForSkeletonToFade(timeout = 15000) {
        const startTime = Date.now();
        while (Date.now() - startTime < timeout) {
            if (!getAutoStatus()) return false;
            const hasSkeleton = Array.from(document.querySelectorAll('.report-dialog div, [class*="skeleton"], [class*="loading"]')).length > 0;
            const dialogText = document.querySelector('.report-layout-body, .drc-modal-body, .report-dialog')?.innerText || "";
            const isTextLoaded = dialogText.includes("不实信息") || dialogText.includes("辱骂攻击") || dialogText.includes("违法违规") || dialogText.includes("饭圈乱象") || dialogText.includes("引战") || dialogText.includes("影响评分");

            if (!hasSkeleton && isTextLoaded) {
                return true;
            }
            await sleep(250);
        }
        return false;
    }

    function updateProgressBar(current, total) {
        if (!uiRoot) return;
        const barEl = uiRoot.querySelector('[data-area="seg-bar"]');
        if (!barEl) return;
        const segments = barEl.querySelectorAll('.seg');
        const ratio = total > 0 ? Math.min(1, Math.max(0, current / total)) : 0;
        const activeCount = Math.round(ratio * segments.length);
        segments.forEach((seg, idx) => {
            seg.classList.toggle('on', idx < activeCount);
        });
    }

    function syncButtonAndStatus() {
        if (!uiRoot) return;
        const running = getAutoStatus() && (isLoopRunning || isRecovering);
        const startBtn = uiRoot.querySelector('[data-a="start"]');
        const stopBtn = uiRoot.querySelector('[data-a="stop"]');
        const labelEl = uiRoot.querySelector('[data-area="sys-label"]');
        if (startBtn) {
            startBtn.disabled = running;
            startBtn.textContent = running ? '▶ RUNNING / 运行中' : '▶ START / 启动';
        }
        if (stopBtn) {
            stopBtn.disabled = !getAutoStatus();
        }
        if (dotEl) {
            dotEl.classList.toggle('active', running);
        }
        if (labelEl) {
            labelEl.textContent = running ? 'SYSTEM ONLINE' : 'SYSTEM STANDBY';
        }
        if (statusText) {
            if (isRecovering) {
                statusText.textContent = `5秒后继续本页 · ${getZoneLabel()}`;
            } else {
                statusText.textContent = running ? `系统运行中 · ${getZoneLabel()}` : '系统待机中';
            }
        }
    }

    async function scheduleStandbyResume() {
        if (!getAutoStatus() || isLoopRunning || isRecovering) return;
        isRecovering = true;
        setBootstrapped(true);
        syncButtonAndStatus();
        addLog(`⏳ 检测到待机暂停，5秒后继续当前页...`);
        await sleep(5000);
        isRecovering = false;
        if (getAutoStatus() && !isLoopRunning) {
            startAutoReport();
        } else {
            syncButtonAndStatus();
        }
    }

    function ensurePageTakeover(trigger = 'takeover') {
        currentUrl = window.location.href;
        mountRisoPanel();
        const auto = getAutoStatus();
        const diagMsg = `🛰 接管探测 [${trigger}]: auto=${auto}, loop=${isLoopRunning}, recov=${isRecovering}, ready=${document.readyState}, q=${window.location.search || '(none)'}`;
        console.log(diagMsg);
        if (auto && !isLoopRunning && !isRecovering) {
            addLog(`<span style="color:#0369a1;">${diagMsg}</span>`);
            startAutoReport();
        } else {
            syncButtonAndStatus();
        }
    }

    function mountRisoPanel() {
        if (document.getElementById('seafood-riso-host')) return;
        const host = document.createElement('div');
        host.id = 'seafood-riso-host';
        host.style.cssText = 'position:fixed;top:80px;right:20px;z-index:2147483647;';
        document.body.appendChild(host);

        uiRoot = host.attachShadow({ mode: 'open' });
        const segHtml = Array.from({ length: 14 }, () => `<span class="seg"></span>`).join('');
        uiRoot.innerHTML = `
        <style>
            * { box-sizing: border-box; font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", monospace, sans-serif; }
            .panel {
                position: fixed; top: 80px; right: 20px; width: 356px;
                background-color: #84BECA;
                background-image:
                    linear-gradient(to right, rgba(255, 244, 223, 0.28) 1px, transparent 1px),
                    linear-gradient(to bottom, rgba(255, 244, 223, 0.28) 1px, transparent 1px);
                background-size: 16px 16px;
                color: #78232C;
                border: 2.5px solid #78232C;
                border-radius: 6px;
                padding: 10px;
                box-shadow: 5px 5px 0px #78232C;
                font-size: 12.5px;
            }
            .win {
                background: #FFF5E9;
                border: 2.5px solid #78232C;
                box-shadow: 4px 4px 0px #78232C;
                overflow: hidden;
            }
            header {
                display: flex; align-items: center; justify-content: space-between; gap: 8px;
                padding: 6px 9px;
                background-color: #F3A4AC;
                background-image: radial-gradient(rgba(41, 54, 66, 0.16) 1px, transparent 0);
                background-size: 5px 5px;
                color: #78232C;
                border-bottom: 2.5px solid #78232C;
                cursor: move; user-select: none;
            }
            .heading { display: flex; align-items: center; gap: 6px; min-width: 0; }
            .title { font-weight: 900; font-size: 12.5px; letter-spacing: 0.03em; white-space: nowrap; }
            .badge-ver { font-family: monospace; font-size: 11px; font-weight: 800; color: #78232C; margin-left: 6px; }
            .win-controls { display: flex; align-items: center; gap: 4px; flex: none; }
            .win-btn {
                width: 18px; height: 18px; padding: 0;
                display: inline-flex; align-items: center; justify-content: center;
                background: #FFF5E9; border: 2px solid #78232C; border-radius: 0;
                font-size: 11px; font-weight: 900; line-height: 1; color: #78232C; cursor: pointer;
            }
            .win-btn:hover { background: #FEDAB8; }
            .body { padding: 9px; }
            .top-grid {
                display: grid; grid-template-columns: 1.35fr 1fr; gap: 8px;
                margin-bottom: 8px;
            }
            .status-box {
                background: #D9EEED; border: 2px solid #78232C; padding: 6px 8px;
                display: flex; flex-direction: column; justify-content: space-between; min-width: 0;
            }
            .sys-head {
                display: flex; align-items: center; gap: 5px;
                font-size: 10px; font-weight: 900; letter-spacing: 0.04em; color: #78232C;
                margin-bottom: 3px;
            }
            .dot {
                display: inline-block; width: 8px; height: 8px;
                background: #94a3b8; border: 1.5px solid #78232C; flex: none;
            }
            .dot.active { background: #EF4067; }
            .status-main {
                font-weight: 900; font-size: 13px; color: #78232C;
                white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
            }
            .prog-box {
                background: #FEDAB8; border: 2px solid #78232C; padding: 5px 8px;
                display: flex; flex-direction: column; justify-content: space-between;
                position: relative;
            }
            .prog-label {
                font-size: 9.5px; font-weight: 900; letter-spacing: 0.05em; color: #78232C;
            }
            .counter {
                font-family: monospace; font-weight: 900; font-size: 15px; color: #78232C;
                line-height: 1.15; margin-top: 2px;
            }
            .seg-bar {
                display: grid; grid-template-columns: repeat(14, 1fr); gap: 3px;
                margin-bottom: 8px;
            }
            .seg {
                height: 7px; background: #FFF5E9; border: 1.5px solid #78232C;
            }
            .seg.on { background: #84BECA; }
            .actions {
                display: grid; grid-template-columns: 1.55fr 1fr; gap: 8px;
                margin-bottom: 8px;
            }
            button.act-btn {
                border: 2px solid #78232C; border-radius: 0; padding: 6px 8px;
                font-size: 12px; font-weight: 900; color: #78232C; cursor: pointer;
                box-shadow: 2.5px 2.5px 0px #78232C;
                white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
            }
            button.act-btn:hover:not(:disabled) { filter: brightness(0.97); }
            button.act-btn:active:not(:disabled) { transform: translate(1.5px, 1.5px); box-shadow: 1px 1px 0px #78232C; }
            button.act-btn:disabled { opacity: 0.5; cursor: not-allowed; }
            button.start-btn { background: #FEDAB8; }
            button.stop-btn { background: #F3A4AC; }
            .notice {
                background: #FFFDF7; border: 2px solid #78232C; color: #78232C;
                padding: 5px 8px; font-size: 11px; font-weight: 700; margin-bottom: 8px; line-height: 1.38;
            }
            .log-frame {
                border: 2px solid #78232C; background: #D9EEED; overflow: hidden;
            }
            .log-bar {
                display: flex; align-items: center; justify-content: space-between;
                background: #84BECA; border-bottom: 2px solid #78232C;
                padding: 3px 7px; font-size: 10px; font-weight: 900; color: #78232C;
            }
            .log-wrap {
                background: #FFFAF1; padding: 6px 7px; height: 150px; overflow-y: auto;
                font-family: monospace; font-size: 11px; line-height: 1.45; color: #78232C;
            }
            .log-line { margin-bottom: 3px; word-break: break-all; }
            .log-time { color: #A45660; font-weight: 800; margin-right: 4px; }
            .footer-bar {
                display: flex; align-items: center; justify-content: space-between;
                margin-top: 7px; padding-top: 5px; border-top: 1.5px dashed #78232C;
                font-size: 10px; font-weight: 900; color: #78232C;
            }
        
            /* All For Esther */
            .panel{width:min(356px,94vw);top:min(80px,6vh);max-height:92vh;overflow:auto;padding:11px;
              background:conic-gradient(#fff8e66e 25%,transparent 0 50%,#fff8e66e 0 75%,transparent 0) 0 0/24px 24px #84BECA;
              border-color:#BE0001;border-radius:9px;box-shadow:5px 5px #BE0001,inset 2px 2px #fff8e8}
            .win{border:2px solid #78232C;border-radius:4px;box-shadow:3px 3px #78232C}
            header{touch-action:none;padding:9px 8px;gap:6px;background:radial-gradient(#be000126 1px,transparent 1px) 0 0/5px 5px #F3A4AC}
            .title{background:#BE0001;color:#FFF5E9;font-size:15px;font-weight:1000;letter-spacing:1px;padding:4px 8px;border:2px solid #78232C;border-radius:4px;text-shadow:1.5px 1.5px #78232C;box-shadow:2px 2px #78232C}
            .badge-ver{background:#FEDAB8;color:#BE0001;border:1.5px solid #78232C;border-radius:3px;padding:3px 5px;margin:0;font:900 10px monospace;white-space:nowrap}
            .win-btn{width:21px;height:21px;font-size:14px;border-radius:3px;box-shadow:2px 2px #78232C}
            .body{padding:10px}
            .status-box,.prog-box{padding:9px 10px;border-radius:3px}
            .dot{border-radius:50%}
            .status-main{color:#BE0001;font-size:16px}
            .counter{font:bold 22px Georgia,serif;color:#BE0001}
            .seg-bar{margin:12px 0}
            .seg{height:10px;box-shadow:0 1px #78232C}
            .seg.on{background:#EF4067}
            .actions{grid-template-columns:1.35fr 1fr;margin-bottom:12px}
            button.act-btn{border-radius:3px;font-size:13px;padding:9px 8px;box-shadow:3px 3px #78232C}
            button.start-btn{background:#EF4067;color:#FFFAF1;text-shadow:1px 1px #A51632}
            button.stop-btn{background:#FEDAB8}
            .notice{background:#FFFAF1;border:2px dashed #78232C;border-radius:3px;padding:9px;line-height:1.8;margin-bottom:10px}
            .notice:before{content:"✦ SYSTEM NOTICE";display:block;width:fit-content;background:#F3A4AC;border:1.5px solid #78232C;border-radius:3px;padding:2px 6px;margin-bottom:5px;font:900 10px monospace}
            .log-frame{border-radius:3px;box-shadow:2px 2px #78232C}
            .log-bar{background:#BE0001;color:#FFF5E9;padding:7px 9px;font:900 11px monospace;letter-spacing:1px}
            .log-wrap{background:repeating-linear-gradient(transparent 0 23px,#84beca38 23px 24px) 0 8px #FFFAF1;padding:8px;line-height:24px;scrollbar-color:#F3A4AC #FFF5E9}
            .log-line{margin:0}
            .footer-bar{margin-top:12px;padding-top:7px;color:#BE0001}
            .battery{display:inline-block;vertical-align:middle;width:26px;height:12px;margin:0 3px;border:2px solid #78232C;background:repeating-linear-gradient(90deg,#EF4067 0 4px,#FFF5E9 4px 6px);position:relative}
            .battery:after{content:"";position:absolute;right:-5px;top:1px;width:3px;height:6px;background:#78232C}
            .signature{display:flex;align-items:center;gap:4px;margin:10px 3px 0;font:bold 12px Georgia,serif;letter-spacing:1.4px}
            .signature i{height:13px;width:13px;border:1.5px solid #78232C;border-radius:50%}
            .signature i:first-child{margin-left:auto}
            @media(max-width:360px){.badge-ver{display:none}.title{font-size:13px;padding:4px}}
            /* ====================================
   Cherry Soda Compact UI v6.9.14
   ★ All For Esther
   ==================================== */

.panel {
    width: min(328px, 94vw) !important;
    max-height: 92vh !important;
    top: min(60px, 5vh);
    padding: 8px !important;

    display: flex !important;
    flex-direction: column !important;
    overflow: hidden !important;

    background-color: #84BECA !important;
    background-image: conic-gradient(
        rgba(255,248,230,.43) 25%,
        transparent 0 50%,
        rgba(255,248,230,.43) 0 75%,
        transparent 0
    ) !important;
    background-size: 24px 24px !important;

    border: 2px solid #BE0001 !important;
    border-radius: 8px !important;

    box-shadow:
        4px 4px 0 #BE0001,
        inset 2px 2px 0 #FFF8E8 !important;
}

.win {
    background: #FFF5E9 !important;
    border: 2px solid #78232C !important;
    border-radius: 4px !important;
    box-shadow: 3px 3px 0 #78232C !important;

    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
}

header {
    padding: 6px 7px !important;
    flex-shrink: 0;
    gap: 5px !important;

    background-color: #F3A4AC !important;
    background-image: radial-gradient(
        rgba(190,0,1,.15) 1px,
        transparent 1px
    ) !important;
    background-size: 5px 5px !important;
}

.heading {
    gap: 5px !important;
}

.title {
    background: #BE0001 !important;
    color: #FFF5E9 !important;

    font-size: 14px !important;
    font-weight: 1000 !important;
    letter-spacing: .5px !important;
    white-space: nowrap !important;

    padding: 3px 6px !important;
    border: 2px solid #78232C !important;
    border-radius: 4px !important;

    text-shadow: 1px 1px 0 #78232C !important;
    box-shadow: 2px 2px 0 #78232C !important;
}

.badge-ver {
    background: #FEDAB8 !important;
    color: #BE0001 !important;
    border: 1.5px solid #78232C !important;

    border-radius: 3px !important;
    padding: 2px 4px !important;
    margin: 0 !important;

    font: 900 9px monospace !important;
    white-space: nowrap;
}

.win-controls {
    gap: 3px !important;
}

.win-btn {
    width: 19px !important;
    height: 19px !important;
    font-size: 12px !important;

    background: #FFF5E9 !important;
    color: #78232C !important;
    border-radius: 3px !important;
    box-shadow: 2px 2px 0 #78232C !important;
}

.win-btn:hover {
    background: #FEDAB8 !important;
}

.body {
    padding: 7px !important;
    min-height: 0;
    overflow: auto;
}

.body[hidden] {
    display: none !important;
}

/* 状态卡片 */

.top-grid {
    display: grid !important;
    grid-template-columns: minmax(0, 1fr) 90px !important;
    gap: 6px !important;
    margin-bottom: 6px !important;
}

.status-box,
.prog-box {
    padding: 6px 7px !important;
    border: 2px solid #78232C !important;
    border-radius: 3px !important;
    box-shadow: 2px 2px 0 #78232C !important;
}

.status-box {
    background: #D9EEED !important;
    min-width: 0 !important;
}

.prog-box {
    background: #FEDAB8 !important;
}

.sys-head,
.prog-label {
    font-size: 9px !important;
    letter-spacing: .4px !important;
    margin-bottom: 3px !important;
}

.dot {
    width: 7px !important;
    height: 7px !important;
    border-radius: 50% !important;
}

.dot.active {
    background: #EF4067 !important;
}

/* 完整显示系统运行状态 */

.status-main {
    color: #BE0001 !important;
    font-size: 11.5px !important;
    font-weight: 800 !important;
    letter-spacing: 0 !important;

    line-height: 1.4 !important;
    white-space: normal !important;
    overflow: visible !important;
    text-overflow: clip !important;
    overflow-wrap: anywhere !important;

    margin-top: 2px !important;
    height: auto !important;
}

.counter {
    font: bold 18px Georgia, serif !important;
    color: #BE0001 !important;
    margin-top: 2px !important;
}

/* 进度条 */

.seg-bar {
    margin: 8px 0 !important;
    gap: 3px !important;
}

.seg {
    height: 8px !important;
    background: #FFFAF1 !important;
    border: 1.5px solid #78232C !important;
}

.seg.on {
    background: #EF4067 !important;
}

/* 按钮 */

.actions {
    grid-template-columns: 1.35fr 1fr !important;
    gap: 7px !important;
    margin-bottom: 8px !important;
}

button.act-btn {
    padding: 6px 7px !important;
    font-size: 12px !important;
    border-radius: 3px !important;
    box-shadow: 2px 2px 0 #78232C !important;
}

button.start-btn {
    background: #EF4067 !important;
    color: #FFF5E9 !important;
}

button.stop-btn {
    background: #FEDAB8 !important;
    color: #78232C !important;
}

/* 通知区域 */

.notice {
    background: #FFFAF1 !important;
    border: 2px dashed #78232C !important;
    border-radius: 3px !important;

    padding: 6px !important;
    margin-bottom: 7px !important;

    line-height: 1.5 !important;
    font-size: 11px !important;
}

.notice::before {
    content: "✦ SYSTEM NOTICE" !important;

    display: block;
    width: fit-content;

    background: #F3A4AC !important;
    border: 1.5px solid #78232C !important;
    border-radius: 3px;

    padding: 2px 5px !important;
    margin-bottom: 4px !important;

    font: 900 9px monospace !important;
}

/* 紧凑日志 */

.log-frame {
    border: 2px solid #78232C !important;
    border-radius: 3px !important;
    box-shadow: 2px 2px 0 #78232C !important;
}

.log-bar {
    background: #BE0001 !important;
    color: #FFF5E9 !important;

    padding: 5px 7px !important;
    font: 900 10px monospace !important;
    letter-spacing: .8px !important;
}

.log-wrap {
    height: 120px;
    overflow-y: auto;

    padding: 5px 6px !important;

    font-size: 11px !important;
    line-height: 18px !important;

    background: repeating-linear-gradient(
        transparent 0 17px,
        rgba(132,190,202,.22) 17px 18px
    ) 0 5px #FFFAF1 !important;
}

.log-line {
    margin: 0 !important;
    padding: 0 !important;
    line-height: 18px !important;
    font-size: 11px !important;
}

.log-time {
    color: #A45660 !important;
    font-size: 10px !important;
    font-weight: 700 !important;
    margin-right: 3px !important;
}

/* 底部状态 */

.footer-bar {
    margin-top: 8px !important;
    padding-top: 5px !important;
    font-size: 9px !important;
    color: #BE0001 !important;
}

/* 固定底部署名 */

.signature {
    display: flex !important;
    flex-shrink: 0 !important;
    align-items: center !important;

    margin: 8px 3px 0 !important;
    gap: 4px !important;

    color: #78232C !important;
    font: bold 12px Georgia, serif !important;
    letter-spacing: 1.3px !important;
    line-height: 18px !important;
}

.signature i {
    width: 12px !important;
    height: 12px !important;
    border: 1.5px solid #78232C !important;
    border-radius: 50% !important;
}

.signature i:first-child {
    margin-left: auto !important;
}

/* 如果旧版没有署名元素，自动补上 */

.panel:not(:has(.signature))::after {
    content: "★ All For Esther";
    display: block;
    flex-shrink: 0;

    margin: 8px 3px 0;
    color: #78232C;

    font: bold 12px Georgia, serif;
    letter-spacing: 1.3px;
    line-height: 18px;

    background:
        radial-gradient(circle, #F3A4AC 5px, #78232C 5px 6px, transparent 6px)
            right 64px center / 12px 12px no-repeat,
        radial-gradient(circle, #84BECA 5px, #78232C 5px 6px, transparent 6px)
            right 48px center / 12px 12px no-repeat,
        radial-gradient(circle, #EF4067 5px, #78232C 5px 6px, transparent 6px)
            right 32px center / 12px 12px no-repeat,
        radial-gradient(circle, #FEDAB8 5px, #78232C 5px 6px, transparent 6px)
            right 16px center / 12px 12px no-repeat,
        radial-gradient(circle, #BE0001 5px, #78232C 5px 6px, transparent 6px)
            right center / 12px 12px no-repeat;
}

/* 滚动条 */

::-webkit-scrollbar {
    width: 6px;
}

::-webkit-scrollbar-track {
    background: #FFF5E9;
}

::-webkit-scrollbar-thumb {
    background: #F3A4AC;
    border: 1px solid #78232C;
    border-radius: 3px;
}

@media (max-width: 350px) {
    .badge-ver {
        display: none !important;
    }

    .title {
        font-size: 12px !important;
    }
}
        </style>
        <div class="panel">
            <div class="win">
                <header>
                    <div class="heading">
                        <span class="title">★ 海鲜号低分清理</span>
                        <span class="badge-ver">V6.9.12</span>
                    </div>
                    <div class="win-controls">
                        <button class="win-btn" data-a="min" aria-label="最小化" aria-expanded="true">−</button>
                        <button class="win-btn" data-a="box" aria-label="展开日志">□</button>
                        <button class="win-btn" data-a="close-min" aria-label="折叠">×</button>
                    </div>
                </header>
                <div class="body" data-area="body">
                    <div class="top-grid">
                        <div class="status-box">
                            <div class="sys-head">
                                <span class="dot" data-area="dot"></span>
                                <span data-area="sys-label">SYSTEM STANDBY</span>
                            </div>
                            <div class="status-main" data-area="status">系统待机中</div>
                        </div>
                        <div class="prog-box">
                            <div class="prog-label">PROGRESS</div>
                            <div class="counter" data-area="counter">0 / 0</div>
                        </div>
                    </div>
                    <div class="seg-bar" data-area="seg-bar">${segHtml}</div>
                    <div class="actions">
                        <button class="act-btn start-btn" data-a="start">▶ START / 启动</button>
                        <button class="act-btn stop-btn" data-a="stop" disabled>II 暂停</button>
                    </div>
                    <div class="notice" data-area="notice">起手先切【看过-最新】，按 看过最新 → 在看最新 → 看过热门 → 在看热门 循环。</div>
                    <div class="log-frame">
                        <div class="log-bar">
                            <span>▣ SYSTEM LOG</span>
                            <span>◇ ◇ ◇</span>
                        </div>
                        <div class="log-wrap" data-area="log"></div>
                    </div>
                    <div class="footer-bar">
                        <span>♥ CONNECTED</span>
                        <span>100% POWER <i class="battery"></i></span>
                    </div>
                </div>
            </div>
            <div class="signature">★ All For Esther<i style="background:#F3A4AC"></i><i style="background:#84BECA"></i><i style="background:#EF4067"></i><i style="background:#FEDAB8"></i><i style="background:#BE0001"></i></div>
        </div>`;

        panel = uiRoot.querySelector('.panel');
        dotEl = uiRoot.querySelector('[data-area="dot"]');
        statusText = uiRoot.querySelector('[data-area="status"]');
        noticeEl = uiRoot.querySelector('[data-area="notice"]');
        logArea = uiRoot.querySelector('[data-area="log"]');

        const minBtn = uiRoot.querySelector('[data-a="min"]');
        const boxBtn = uiRoot.querySelector('[data-a="box"]');
        const closeMinBtn = uiRoot.querySelector('[data-a="close-min"]');
        const bodyEl = uiRoot.querySelector('[data-area="body"]');

        const toggleCollapse = (forceState) => {
            const collapsed = typeof forceState === 'boolean' ? forceState : !bodyEl.hidden;
            bodyEl.hidden = collapsed;
            minBtn.textContent = collapsed ? '+' : '−';
            minBtn.setAttribute('aria-expanded', String(!collapsed));
        };

        minBtn.onclick = () => toggleCollapse();
        closeMinBtn.onclick = () => toggleCollapse(true);
        boxBtn.onclick = () => {
            toggleCollapse(false);
            if (logArea) logArea.style.height = logArea.style.height === '210px' ? '120px' : '210px';
        };

        const headerEl = uiRoot.querySelector('header');
        let drag = null;
        headerEl.addEventListener('pointerdown', e => {
            if (e.target.closest('button')) return;
            const r = panel.getBoundingClientRect();
            drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
            headerEl.setPointerCapture(e.pointerId);
        });
        headerEl.addEventListener('pointermove', e => {
            if (!drag) return;
            const x = Math.max(6, Math.min(window.innerWidth - panel.offsetWidth - 6, e.clientX - drag.dx));
            const y = Math.max(6, Math.min(window.innerHeight - panel.offsetHeight - 6, e.clientY - drag.dy));
            panel.style.left = x + 'px';
            panel.style.top = y + 'px';
            panel.style.right = 'auto';
            panel.style.bottom = 'auto';
        });
        headerEl.addEventListener('pointerup', () => { drag = null; });

        uiRoot.querySelector('[data-a="start"]').onclick = () => {
            if (!getAutoStatus() && !isRecovering) {
                setBootstrapped(false);
            }
            startAutoReport();
        };
        uiRoot.querySelector('[data-a="stop"]').onclick = () => stopAutoReport();

        syncButtonAndStatus();
    }

    function addLog(msg) {
        if (!logArea) return;
        const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
        const row = document.createElement('div');
        row.className = 'log-line';
        const timeSpan = document.createElement('span');
        timeSpan.className = 'log-time';
        timeSpan.textContent = `[${time}]`;
        const textSpan = document.createElement('span');
        textSpan.innerHTML = msg;
        row.append(timeSpan, textSpan);
        logArea.appendChild(row);
        if (logArea.children.length > 120) logArea.firstChild.remove();
        logArea.scrollTop = logArea.scrollHeight;
    }

    function updateProgress(current, total, statusMsg) {
        mountRisoPanel();
        if (uiRoot) {
            const counterEl = uiRoot.querySelector('[data-area="counter"]');
            if (counterEl) counterEl.textContent = `${current} / ${total}`;
            updateProgressBar(current, total);
        }
        if (noticeEl && statusMsg) {
            noticeEl.innerHTML = statusMsg;
        }
        if (statusMsg) {
            addLog(statusMsg);
        }
        syncButtonAndStatus();
    }

    function forceCloseModal() {
        const closeBtn = document.querySelector('.drc-modal-close') || document.querySelector('.close') || document.querySelector('[class*="modal-close"]');
        if (closeBtn) { closeBtn.click(); return true; }
        return false;
    }

    function highlightUserName(commentItem) {
        if (lastHighlightedNameEl) { lastHighlightedNameEl.style.cssText = ''; }
        let nameEl = commentItem.querySelector('.comment-info a') || commentItem.querySelector('.comment-info');
        if (nameEl) {
            nameEl.style.cssText = `background:rgba(214,40,40,0.08);border:1px dashed rgba(214,40,40,0.4);padding:2px 6px;border-radius:4px;font-weight:bold;color:#ff4d4d;display:inline-block;`;
            lastHighlightedNameEl = nameEl;
        }
    }

    function stopAutoReport() {
        setAutoStatus('false');
        setBootstrapped(false);
        localStorage.setItem('db_auto_report_running', 'false');
        localStorage.removeItem('db_auto_report_refreshed');
        isSubmitting = false;
        isLoopRunning = false;
        isRecovering = false;
        if (lastHighlightedNameEl) lastHighlightedNameEl.style.cssText = '';
        if (noticeEl) noticeEl.innerHTML = `<span style="color:#b91c1c;font-weight:700;">⏹ 已停止扫描并释放锁</span>`;
        addLog(`<span style="color:#b91c1c;"><b>🚨 已停止当前扫描任务</b></span>`);
        syncButtonAndStatus();
    }

    async function startAutoReport() {
        mountRisoPanel();
        if (isLoopRunning) {
            console.log('🔒 引擎正在运行中，拒绝并发触发 startAutoReport');
            return;
        }

        isLoopRunning = true;
        isRecovering = false;
        setAutoStatus('true');
        syncButtonAndStatus();
        addLog(`<span style="color:#0f766e;">▶ 正式拉起 startAutoReport: ${window.location.search || '(none)'}</span>`);

        // 🎯 起手先切往【看过-最新】（仅当本轮尚未起手跳转时）
        const urlParams = new URLSearchParams(window.location.search);
        if (!hasBootstrapped()) {
            setBootstrapped(true);
            if (urlParams.get('sort') !== 'time' || urlParams.get('status') !== 'P') {
                const watchedLatestUrl = `${window.location.origin}${window.location.pathname}?sort=time&status=P`;
                updateProgress(0, 1, `<span style="color:#1d4ed8;">🧭 正在切往【看过-最新】航道...</span>`);
                await sleep(800);
                isLoopRunning = false;
                window.location.href = watchedLatestUrl;
                return;
            }
        }

        const pageTransitionDelay = Math.round(4000 + Math.random() * 2000);
        updateProgress(0, 1, `<span style="color:#15803d;">🌊 刚抵达新海域，进行 ${Math.round(pageTransitionDelay / 1000)} 秒深潜观察（防漏抓）...</span>`);
        await sleep(pageTransitionDelay);
        if (!getAutoStatus()) { isLoopRunning = false; stopAutoReport(); return; }

        const commentItems = document.querySelectorAll('.comment-item');

        // ==================== 💥 清理区（核心火炮） ====================
        const targetComments = Array.from(commentItems).filter(item => {
            return item.querySelector('.rating.allstar10') || item.querySelector('.rating.allstar20') || item.querySelector('[class*="allstar10"]') || item.querySelector('[class*="allstar20"]');
        });

        if (targetComments.length === 0) {
            addLog(`🔍 当前水域全无低分黑评。5秒后航道跃迁...`);
            await sleep(5000);
            isLoopRunning = false;
            if (getAutoStatus()) navigateToNextPage();
            return;
        }

        updateProgress(0, targetComments.length, `🎯 发现 ${targetComments.length} 条低分评论，准备清理`);
        let successCount = 0;

        for (let i = 0; i < targetComments.length; i++) {
            if (!getAutoStatus()) { isLoopRunning = false; stopAutoReport(); return; }

            const comment = targetComments[i];
            const userName = comment.querySelector('.comment-info a')?.innerText || `未知用户`;
            updateProgress(i + 1, targetComments.length, `🦞 锁定非法暗流：<strong>${userName}</strong>`);
            highlightUserName(comment);

            forceCloseModal();
            await sleep(800);
            comment.scrollIntoView({ behavior: 'smooth', block: 'center' });
            await sleep(1200 + Math.random() * 800);

            if (!getAutoStatus()) { isLoopRunning = false; stopAutoReport(); return; }

            let shuffledRoutes = [...SEAFOOD_TARGETS].sort(() => 0.5 - Math.random());

            for (let shot = 1; shot <= 7; shot++) {
                if (!getAutoStatus()) { isLoopRunning = false; stopAutoReport(); return; }

                await sleep(1000);
                if (!getAutoStatus()) { isLoopRunning = false; stopAutoReport(); return; }

                const reportSpan = comment.querySelector('.comment-report .report') || comment.querySelector('.report') || Array.from(comment.querySelectorAll('span, a')).find(el => el.innerText.trim() === '投诉' || el.innerText.trim() === '举报');
                if (!reportSpan) break;

                await simulateMouseMove(reportSpan);
                await sleep(300);
                if (!getAutoStatus()) { isLoopRunning = false; stopAutoReport(); return; }
                reportSpan.dispatchEvent(new MouseEvent('click', { bubbles: true, view: window }));

                addLog(`📡 [${userName}] 第 ${shot}/7 发：探测弹窗加载...`);
                const ready = await waitForSkeletonToFade(15000);
                if (!ready) {
                    addLog(`<span style="color:#d97706;">⚠ 弹窗加载超时，清理强关并跳过本次。</span>`);
                    forceCloseModal();
                    await sleep(1500);
                    continue;
                }

                const [parentText, childText] = shuffledRoutes[(shot - 1) % shuffledRoutes.length];
                addLog(`⏱ 第 ${shot}/7 发装填：[${parentText}${childText ? ' - ' + childText : ''}]...`);

                const parentOption = await new Promise((resolve) => {
                    const startTime = Date.now();
                    const interval = setInterval(() => {
                        const found = Array.from(document.querySelectorAll('.report-reason-item-title')).find(el => el.innerText.replace(/\s+/g, '').includes(parentText));
                        if (found) { clearInterval(interval); resolve(found); }
                        else if (Date.now() - startTime > 4000) { clearInterval(interval); resolve(null); }
                    }, 150);
                });

                if (parentOption) {
                    await simulateMouseMove(parentOption);
                    if (!getAutoStatus()) { isLoopRunning = false; stopAutoReport(); return; }

                    dispatchRealClick(parentOption);

                    if (childText && childText.trim() !== "") {
                        addLog(`📂 大分类已点击，等待子选项动画...`);
                        await sleep(1500 + Math.random() * 500);
                        if (!getAutoStatus()) { isLoopRunning = false; stopAutoReport(); return; }

                        let childOption = Array.from(document.querySelectorAll('.report-reason-item-subs-item')).find(el => {
                            const cleanText = el.innerText.replace(/\s+/g, '');
                            return cleanText.includes(childText);
                        });

                        if (!childOption) {
                            childOption = Array.from(document.querySelectorAll('div, button, span, label, p, li')).find(el => {
                                const cleanText = el.innerText.replace(/\s+/g, '');
                                return cleanText.includes(childText) && cleanText.length < 15;
                            });
                        }

                        if (childOption) {
                            await simulateMouseMove(childOption);
                            await sleep(400);
                            if (!getAutoStatus()) { isLoopRunning = false; stopAutoReport(); return; }

                            dispatchRealClick(childOption);

                            const innerRadio = childOption.querySelector('input[type="radio"]') || childOption.parentNode.querySelector('input[type="radio"]');
                            if (innerRadio) {
                                innerRadio.checked = true;
                                innerRadio.dispatchEvent(new Event('change', { bubbles: true }));
                            }
                        } else {
                            addLog(`<span style="color:#d97706;">⚠ 子选项 [${childText}] 寻轨失败，强制清场跳过。</span>`);
                            forceCloseModal();
                            await sleep(1500);
                            continue;
                        }
                    } else {
                        addLog(`⚡ 大类 [${parentText}] 无二级子类，直接进入提交状态...`);
                        await sleep(400);
                    }

                    const waitBeforeSubmit = 2000 + Math.random() * 1000;
                    await sleep(waitBeforeSubmit);
                    if (!getAutoStatus()) { isLoopRunning = false; stopAutoReport(); return; }

                    const submitBtn = document.querySelector('.report-layout-footer button') || Array.from(document.querySelectorAll('.drc-button, button')).find(el => el.innerText.trim() === '提交');
                    if (submitBtn) {
                        await simulateMouseMove(submitBtn);
                        await sleep(300);
                        if (!getAutoStatus()) { isLoopRunning = false; stopAutoReport(); return; }
                        if (!isSubmitting) {
                            isSubmitting = true;
                            submitBtn.click();
                            addLog(`<span style="color:#15803d;">✔ 第 ${shot}/7 发成功投送！[${parentText}${childText ? '➔' + childText : ''}]</span>`);
                            successCount++;
                            await sleep(2500);
                            isSubmitting = false;
                        }
                    }
                } else {
                    addLog(`<span style="color:#b91c1c;">✘ 一级大类 [${parentText}] 未加载响应</span>`);
                }

                forceCloseModal();
                await sleep(1500);
            }

            if (!getAutoStatus()) { isLoopRunning = false; stopAutoReport(); return; }

            if (successCount > 0 && successCount % 2 === 0 && i < targetComments.length - 1) {
                const deepWaitTime = Math.round(8000 + Math.random() * 4000);
                updateProgress(i + 1, targetComments.length, `<span style="color:#b45309;">💤 避险休眠：海鲜号静默深潜 ${Math.round(deepWaitTime / 1000)} 秒...</span>`);
                await sleep(deepWaitTime);
            } else if (i < targetComments.length - 1) {
                const waitTime = Math.round(3000 + Math.random() * 2000);
                addLog(`⏱ 规避行为规律分析，散热 ${Math.round(waitTime / 1000)} 秒...`);
                await sleep(waitTime);
            }
        }

        isLoopRunning = false;
        syncButtonAndStatus();
        if (getAutoStatus()) navigateToNextPage();
    }

    async function navigateToNextPage() {
        if (!getAutoStatus()) return;
        isLoopRunning = false;
        const paginator = document.getElementById('paginator');
        if (paginator) {
            const nextBtn = paginator.querySelector('.next') || Array.from(paginator.querySelectorAll('a')).find(el => el.innerText.includes('后页'));
            if (nextBtn && nextBtn.getAttribute('href') && !nextBtn.classList.contains('disabled')) {
                nextBtn.click();
            } else {
                await handlePaginatorEnd();
            }
        } else {
            await handlePaginatorEnd();
        }
    }

    async function handlePaginatorEnd() {
        if (!getAutoStatus()) return;
        const urlParams = new URLSearchParams(window.location.search);
        const curStatus = urlParams.get('status') || 'N';
        const curSort = urlParams.get('sort') || 'new_score';

        // 航道轮转：看过-最新 -> 在看-最新 -> 看过-热门 -> 在看-热门 -> 看过-最新
        let nextSort = 'time';
        let nextStatus = 'P';

        if (curSort === 'time' && curStatus === 'P') {
            nextSort = 'time';
            nextStatus = 'N';
        } else if (curSort === 'time' && curStatus !== 'P') {
            nextSort = 'new_score';
            nextStatus = 'P';
        } else if (curSort !== 'time' && curStatus === 'P') {
            nextSort = 'new_score';
            nextStatus = 'N';
        } else {
            nextSort = 'time';
            nextStatus = 'P';
        }

        const fromDesc = `${curStatus === 'P' ? '看过' : '在看'}-${curSort === 'time' ? '最新' : '热门'}`;
        const toDesc = `${nextStatus === 'P' ? '看过' : '在看'}-${nextSort === 'time' ? '最新' : '热门'}`;
        const newUrl = `${window.location.origin}${window.location.pathname}?sort=${nextSort}&status=${nextStatus}`;
        addLog(`🚀 跨海区精准跃迁：[从 ${fromDesc} ➔ 前往 ${toDesc}]`);
        await sleep(2000);
        window.location.href = newUrl;
    }

    function startWatchdogListener() {
        if (watchdogTimer) return;
        watchdogTimer = setInterval(() => {
            if (window.location.href !== currentUrl) {
                currentUrl = window.location.href;
                if (getAutoStatus() && !isLoopRunning && !isRecovering) {
                    mountRisoPanel();
                    startAutoReport();
                }
                return;
            }

            if (getAutoStatus() && !isLoopRunning && !isRecovering) {
                mountRisoPanel();
                // 进入新页面超过 6 秒仍停留在待机且未拉起，尝试安全重载一次（每 URL 仅限 1 次）
                if (Date.now() - pageMountTime > 6000 && !hasRescuedCurrentUrl()) {
                    markRescuedCurrentUrl();
                    addLog(`<span style="color:#b45309;">♻ 新页接管超时，执行一次安全重载恢复...</span>`);
                    window.location.reload();
                    return;
                }
                scheduleStandbyResume();
            }
        }, 1000);
    }

    mountRisoPanel();
    startWatchdogListener();

    document.addEventListener('DOMContentLoaded', () => {
        ensurePageTakeover('DOMContentLoaded');
    });

    window.addEventListener('load', () => {
        ensurePageTakeover('load');
    });

    window.addEventListener('pageshow', () => {
        ensurePageTakeover('pageshow');
    });

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            ensurePageTakeover('visibilitychange');
        }
    });

    window.addEventListener('focus', () => {
        ensurePageTakeover('focus');
    });

    [800, 1500, 3000].forEach((delay) => {
        setTimeout(() => {
            ensurePageTakeover(`timer-${delay}ms`);
        }, delay);
    });
})();