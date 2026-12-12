// ==UserScript==
// @name         豆瓣一键举报低分评论（石榴红海鲜号 - v6.9.6 Cyber Pop 2000版）
// @namespace    http://tampermonkey.net/
// @version      6.9.6
// @description  Cyber Pop 2000 窗口UI；起手先切至【看过-最新】，保持单例排他锁与【看过最新 → 在看最新 → 看过热门 → 在看热门】循环。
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
    let isNavigating = false;
    let lastHighlightedNameEl = null;
    let currentUrl = window.location.href;
    let mouseX = 0, mouseY = 0;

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
        const active = getAutoStatus() && (isLoopRunning || isNavigating);
        const startBtn = uiRoot.querySelector('[data-a="start"]');
        const stopBtn = uiRoot.querySelector('[data-a="stop"]');
        const labelEl = uiRoot.querySelector('[data-area="sys-label"]');
        if (startBtn) {
            startBtn.disabled = active;
            startBtn.textContent = active ? '▶ RUNNING / 运行中' : '▶ START / 启动';
        }
        if (stopBtn) {
            stopBtn.disabled = !getAutoStatus();
        }
        if (dotEl) {
            dotEl.classList.toggle('active', active);
        }
        if (labelEl) {
            labelEl.textContent = active ? 'SYSTEM ONLINE' : 'SYSTEM STANDBY';
        }
        if (statusText) {
            if (!getAutoStatus()) {
                statusText.textContent = '系统待机中';
            } else if (isNavigating) {
                statusText.textContent = `航道跃迁中 · ${getZoneLabel()}`;
            } else {
                statusText.textContent = `系统运行中 · ${getZoneLabel()}`;
            }
        }
    }

    function ensureLoopAlive() {
        mountRisoPanel();
        if (getAutoStatus() && !isLoopRunning && !isNavigating) {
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
                background-color: #20D9E4;
                background-image:
                    linear-gradient(to right, rgba(255, 244, 223, 0.28) 1px, transparent 1px),
                    linear-gradient(to bottom, rgba(255, 244, 223, 0.28) 1px, transparent 1px);
                background-size: 16px 16px;
                color: #293642;
                border: 2.5px solid #293642;
                border-radius: 6px;
                padding: 10px;
                box-shadow: 5px 5px 0px #293642;
                font-size: 12.5px;
            }
            .win {
                background: #FFF4DF;
                border: 2.5px solid #293642;
                box-shadow: 4px 4px 0px #293642;
                overflow: hidden;
            }
            header {
                display: flex; align-items: center; justify-content: space-between; gap: 8px;
                padding: 6px 9px;
                background-color: #FFCF42;
                background-image: radial-gradient(rgba(41, 54, 66, 0.16) 1px, transparent 0);
                background-size: 5px 5px;
                color: #293642;
                border-bottom: 2.5px solid #293642;
                cursor: move; user-select: none;
            }
            .heading { display: flex; align-items: center; gap: 6px; min-width: 0; }
            .title { font-weight: 900; font-size: 12.5px; letter-spacing: 0.03em; white-space: nowrap; }
            .badge-ver { font-family: monospace; font-size: 11px; font-weight: 800; color: #293642; margin-left: 6px; }
            .win-controls { display: flex; align-items: center; gap: 4px; flex: none; }
            .win-btn {
                width: 18px; height: 18px; padding: 0;
                display: inline-flex; align-items: center; justify-content: center;
                background: #FFF4DF; border: 2px solid #293642; border-radius: 0;
                font-size: 11px; font-weight: 900; line-height: 1; color: #293642; cursor: pointer;
            }
            .win-btn:hover { background: #FF94CE; }
            .body { padding: 9px; }
            .top-grid {
                display: grid; grid-template-columns: 1.35fr 1fr; gap: 8px;
                margin-bottom: 8px;
            }
            .status-box {
                background: #D8FBFB; border: 2px solid #293642; padding: 6px 8px;
                display: flex; flex-direction: column; justify-content: space-between; min-width: 0;
            }
            .sys-head {
                display: flex; align-items: center; gap: 5px;
                font-size: 10px; font-weight: 900; letter-spacing: 0.04em; color: #293642;
                margin-bottom: 3px;
            }
            .dot {
                display: inline-block; width: 8px; height: 8px;
                background: #94a3b8; border: 1.5px solid #293642; flex: none;
            }
            .dot.active { background: #16a34a; }
            .status-main {
                font-weight: 900; font-size: 13px; color: #293642;
                white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
            }
            .prog-box {
                background: #FF94CE; border: 2px solid #293642; padding: 5px 8px;
                display: flex; flex-direction: column; justify-content: space-between;
                position: relative;
            }
            .prog-label {
                font-size: 9.5px; font-weight: 900; letter-spacing: 0.05em; color: #293642;
            }
            .counter {
                font-family: monospace; font-weight: 900; font-size: 15px; color: #293642;
                line-height: 1.15; margin-top: 2px;
            }
            .seg-bar {
                display: grid; grid-template-columns: repeat(14, 1fr); gap: 3px;
                margin-bottom: 8px;
            }
            .seg {
                height: 7px; background: #FFF4DF; border: 1.5px solid #293642;
            }
            .seg.on { background: #20D9E4; }
            .actions {
                display: grid; grid-template-columns: 1.55fr 1fr; gap: 8px;
                margin-bottom: 8px;
            }
            button.act-btn {
                border: 2px solid #293642; border-radius: 0; padding: 6px 8px;
                font-size: 12px; font-weight: 900; color: #293642; cursor: pointer;
                box-shadow: 2.5px 2.5px 0px #293642;
                white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
            }
            button.act-btn:hover:not(:disabled) { filter: brightness(0.97); }
            button.act-btn:active:not(:disabled) { transform: translate(1.5px, 1.5px); box-shadow: 1px 1px 0px #293642; }
            button.act-btn:disabled { opacity: 0.5; cursor: not-allowed; }
            button.start-btn { background: #FF94CE; }
            button.stop-btn { background: #FFCF42; }
            .notice {
                background: #FFFDF7; border: 2px solid #293642; color: #293642;
                padding: 5px 8px; font-size: 11px; font-weight: 700; margin-bottom: 8px; line-height: 1.38;
            }
            .log-frame {
                border: 2px solid #293642; background: #D8FBFB; overflow: hidden;
            }
            .log-bar {
                display: flex; align-items: center; justify-content: space-between;
                background: #20D9E4; border-bottom: 2px solid #293642;
                padding: 3px 7px; font-size: 10px; font-weight: 900; color: #293642;
            }
            .log-wrap {
                background: #E8FDFD; padding: 6px 7px; height: 150px; overflow-y: auto;
                font-family: monospace; font-size: 11px; line-height: 1.45; color: #293642;
            }
            .log-line { margin-bottom: 3px; word-break: break-all; }
            .log-time { color: #0f766e; font-weight: 800; margin-right: 4px; }
            .footer-bar {
                display: flex; align-items: center; justify-content: space-between;
                margin-top: 7px; padding-top: 5px; border-top: 1.5px dashed #293642;
                font-size: 10px; font-weight: 900; color: #293642;
            }
        </style>
        <div class="panel">
            <div class="win">
                <header>
                    <div class="heading">
                        <span class="title">★ SEAFOOD.EXE</span>
                        <span class="badge-ver">V6.9.6</span>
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
                        <span>100% POWER ■</span>
                    </div>
                </div>
            </div>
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
            if (logArea) logArea.style.height = logArea.style.height === '240px' ? '150px' : '240px';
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

        uiRoot.querySelector('[data-a="start"]').onclick = () => startAutoReport();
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
        isNavigating = false;
        if (lastHighlightedNameEl) lastHighlightedNameEl.style.cssText = '';
        if (noticeEl) noticeEl.innerHTML = `<span style="color:#b91c1c;font-weight:700;">⏹ 已停止扫描并释放锁</span>`;
        addLog(`<span style="color:#b91c1c;"><b>🚨 已停止当前扫描任务</b></span>`);
        syncButtonAndStatus();
    }

    async function startAutoReport() {
        mountRisoPanel();
        if (isLoopRunning || isNavigating) {
            console.log('🔒 引擎正在运行中，拒绝并发触发 startAutoReport');
            return;
        }

        isLoopRunning = true;
        isNavigating = false;
        setAutoStatus('true');
        syncButtonAndStatus();

        try {
            // 🎯 起手先切往【看过-最新】（仅当本轮尚未起手跳转时）
            const urlParams = new URLSearchParams(window.location.search);
            if (!hasBootstrapped()) {
                setBootstrapped(true);
                if (urlParams.get('sort') !== 'time' || urlParams.get('status') !== 'P') {
                    const watchedLatestUrl = `${window.location.origin}${window.location.pathname}?sort=time&status=P`;
                    updateProgress(0, 1, `<span style="color:#1d4ed8;">🧭 正在切往【看过-最新】航道...</span>`);
                    await sleep(800);
                    isNavigating = true;
                    isLoopRunning = false;
                    syncButtonAndStatus();
                    window.location.href = watchedLatestUrl;
                    return;
                }
            }

            const pageTransitionDelay = Math.round(4000 + Math.random() * 2000);
            updateProgress(0, 1, `<span style="color:#15803d;">🌊 刚抵达新海域，进行 ${Math.round(pageTransitionDelay / 1000)} 秒深潜观察（防漏抓）...</span>`);
            await sleep(pageTransitionDelay);
            if (!getAutoStatus()) { stopAutoReport(); return; }

            const commentItems = document.querySelectorAll('.comment-item');

            // ==================== 💥 清理区（核心火炮） ====================
            const targetComments = Array.from(commentItems).filter(item => {
                return item.querySelector('.rating.allstar10') || item.querySelector('.rating.allstar20') || item.querySelector('[class*="allstar10"]') || item.querySelector('[class*="allstar20"]');
            });

            if (targetComments.length === 0) {
                addLog(`🔍 当前水域全无低分黑评。5秒后航道跃迁...`);
                await sleep(5000);
                isLoopRunning = false;
                if (getAutoStatus()) await navigateToNextPage();
                return;
            }

            updateProgress(0, targetComments.length, `🎯 发现 ${targetComments.length} 条低分评论，准备清理`);
            let successCount = 0;

            for (let i = 0; i < targetComments.length; i++) {
                if (!getAutoStatus()) { stopAutoReport(); return; }

                const comment = targetComments[i];
                const userName = comment.querySelector('.comment-info a')?.innerText || `未知用户`;
                updateProgress(i + 1, targetComments.length, `🦞 锁定非法暗流：<strong>${userName}</strong>`);
                highlightUserName(comment);

                forceCloseModal();
                await sleep(800);
                comment.scrollIntoView({ behavior: 'smooth', block: 'center' });
                await sleep(1200 + Math.random() * 800);

                if (!getAutoStatus()) { stopAutoReport(); return; }

                let shuffledRoutes = [...SEAFOOD_TARGETS].sort(() => 0.5 - Math.random());

                for (let shot = 1; shot <= 7; shot++) {
                    if (!getAutoStatus()) { stopAutoReport(); return; }

                    await sleep(1000);
                    if (!getAutoStatus()) { stopAutoReport(); return; }

                    const reportSpan = comment.querySelector('.comment-report .report') || comment.querySelector('.report') || Array.from(comment.querySelectorAll('span, a')).find(el => el.innerText.trim() === '投诉' || el.innerText.trim() === '举报');
                    if (!reportSpan) break;

                    await simulateMouseMove(reportSpan);
                    await sleep(300);
                    if (!getAutoStatus()) { stopAutoReport(); return; }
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
                        if (!getAutoStatus()) { stopAutoReport(); return; }

                        dispatchRealClick(parentOption);

                        if (childText && childText.trim() !== "") {
                            addLog(`📂 大分类已点击，等待子选项动画...`);
                            await sleep(1500 + Math.random() * 500);
                            if (!getAutoStatus()) { stopAutoReport(); return; }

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
                                if (!getAutoStatus()) { stopAutoReport(); return; }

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
                        if (!getAutoStatus()) { stopAutoReport(); return; }

                        const submitBtn = document.querySelector('.report-layout-footer button') || Array.from(document.querySelectorAll('.drc-button, button')).find(el => el.innerText.trim() === '提交');
                        if (submitBtn) {
                            await simulateMouseMove(submitBtn);
                            await sleep(300);
                            if (!getAutoStatus()) { stopAutoReport(); return; }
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

                if (!getAutoStatus()) { stopAutoReport(); return; }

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
            if (getAutoStatus()) {
                isNavigating = true;
                syncButtonAndStatus();
                await navigateToNextPage();
            } else {
                syncButtonAndStatus();
            }
        } catch (err) {
            console.error('海鲜引擎运行异常:', err);
            addLog(`<span style="color:#b91c1c;">⚠ 运行异常，准备自动恢复...</span>`);
        } finally {
            isSubmitting = false;
            isLoopRunning = false;
            syncButtonAndStatus();
        }
    }

    async function navigateToNextPage() {
        if (!getAutoStatus()) { isNavigating = false; syncButtonAndStatus(); return; }
        isLoopRunning = false;
        isNavigating = true;
        syncButtonAndStatus();

        const paginator = document.getElementById('paginator');
        if (paginator) {
            const nextBtn = paginator.querySelector('.next') || Array.from(paginator.querySelectorAll('a')).find(el => el.innerText.includes('后页'));
            const href = nextBtn && nextBtn.getAttribute('href');
            if (nextBtn && href && !nextBtn.classList.contains('disabled')) {
                const targetUrl = new URL(href, window.location.href).href;
                addLog(`📄 准备翻往下一页...`);
                nextBtn.click();
                setTimeout(() => {
                    if (getAutoStatus() && window.location.href === currentUrl) {
                        window.location.href = targetUrl;
                    }
                }, 2500);
                setTimeout(() => {
                    if (getAutoStatus() && window.location.href === currentUrl) {
                        isNavigating = false;
                        ensureLoopAlive();
                    }
                }, 8000);
                return;
            }
        }
        await handlePaginatorEnd();
    }

    async function handlePaginatorEnd() {
        if (!getAutoStatus()) { isNavigating = false; syncButtonAndStatus(); return; }
        isNavigating = true;
        syncButtonAndStatus();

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
        if (!getAutoStatus()) {
            isNavigating = false;
            stopAutoReport();
            return;
        }
        window.location.href = newUrl;
        setTimeout(() => {
            if (getAutoStatus() && window.location.href === currentUrl) {
                window.location.assign(newUrl);
            }
        }, 2500);
        setTimeout(() => {
            if (getAutoStatus() && window.location.href === currentUrl) {
                isNavigating = false;
                ensureLoopAlive();
            }
        }, 8000);
    }

    function startUrlListener() {
        setInterval(() => {
            if (window.location.href !== currentUrl) {
                currentUrl = window.location.href;
                isNavigating = false;
                isLoopRunning = false;
            }
            ensureLoopAlive();
        }, 1000);
    }

    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
            ensureLoopAlive();
        }
    });

    window.addEventListener('pageshow', () => {
        isNavigating = false;
        ensureLoopAlive();
    });

    window.addEventListener('load', () => {
        isNavigating = false;
        mountRisoPanel();
        startUrlListener();
        ensureLoopAlive();
    });
    setTimeout(() => {
        isNavigating = false;
        ensureLoopAlive();
    }, 1500);
})();