// ==UserScript==
// @name         豆瓣一键举报低分评论（石榴红海鲜号 - v6.9.12 Cherry Soda版）
// @namespace    http://tampermonkey.net/
// @version      6.9.12
// @description  Cherry Soda 粉色波点手账窗口UI；起手先切至【看过-最新】，非手动暂停掉回待机时5秒后原地继续本页，保持【看过最新 → 在看最新 → 看过热门 → 在看热门】循环。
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

    // 填入拼贴原图地址（支持 HTTPS 或 Base64 Data URL；加载失败或留空则使用内置手账拼贴备用样式）
    const BIRTHDAY_ART_URL = 'https://raw.giteeusercontent.com/tangzaibeiwoshuxinxin/pomegranate-red-seafood-cruise/raw/master/birthday.png';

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
                statusText.textContent = running ? `系统运行中 · ${getZoneLabel()}` : `系统待机中 · ${getZoneLabel()}`;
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

    function applyScrapbookArt() {
        if (!BIRTHDAY_ART_URL || !uiRoot) return;
        const birthdayImage = new Image();
        birthdayImage.onload = () => {
            const birthdayPanel = uiRoot.querySelector('.panel');
            if (!birthdayPanel) return;
            const safeUrl = String(birthdayImage.src).replace(/"/g, '%22');
            birthdayPanel.style.setProperty('--art', `url("${safeUrl}")`);
            birthdayPanel.classList.add('has-art');
        };
        birthdayImage.onerror = () => {
            console.warn('[Scrapbook UI] 图片加载失败，使用备用拼贴文字样式。');
        };
        birthdayImage.src = BIRTHDAY_ART_URL;
    }

    function mountRisoPanel() {
        if (document.getElementById('seafood-riso-host')) return;
        const host = document.createElement('div');
        host.id = 'seafood-riso-host';
        host.style.cssText = 'position:fixed;top:4vh;right:min(16px,3vw);z-index:2147483647;';
        document.body.appendChild(host);

        uiRoot = host.attachShadow({ mode: 'open' });
        const segHtml = Array.from({ length: 12 }, () => `<span class="seg"></span>`).join('');
        uiRoot.innerHTML = `
        <style>
            :host {
                --paper: #FFF6E9;
                --cream: #FFFBF2;
                --brown: #583024;
                --chocolate: #633A2B;
                --pink: #FFB7C7;
                --rose: #E84A70;
                --blue: #BEDAF1;
                --mint: #DCE8DF;
                --yellow: #FFE4AB;
                --wine: #A42648;
                --line: #D6B69D;
                --art: none;
            }

            * {
                box-sizing: border-box;
                font-family: "PingFang SC", "Microsoft YaHei", sans-serif;
            }

            [hidden] {
                display: none !important;
            }

            /* =========================================
               粉色波点手账外框
               ========================================= */
            .panel {
                position: fixed;
                top: 4vh;
                right: min(16px, 3vw);
                width: min(328px, 94vw);
                max-height: 92vh;
                display: flex;
                flex-direction: column;
                padding: 8px;
                background-color: #FBD9E3;
                background-image: radial-gradient(circle, #D96D91 1.6px, transparent 2.4px);
                background-size: 15px 15px;
                border: 1px solid #E4AFBC;
                border-radius: 10px;
                color: var(--brown);
                font-size: 12px;
                line-height: 1.4;
                box-shadow: 1px 4px 14px #562A2840, inset 0 0 0 2px #FFFFFF55;
            }

            .win {
                display: flex;
                flex-direction: column;
                min-height: 0;
                background: var(--paper);
                border-radius: 6px 6px 0 0;
                overflow: hidden;
                box-shadow: 1px 2px 4px #8D5B4530;
            }

            /* =========================================
               巧克力色撕纸标题栏
               ========================================= */
            header {
                display: flex;
                justify-content: space-between;
                align-items: center;
                flex-shrink: 0;
                padding: 6px 8px;
                gap: 5px;
                background-color: var(--chocolate);
                background-image:
                    repeating-linear-gradient(123deg, #FFFFFF08 0 1px, transparent 1px 3px),
                    repeating-linear-gradient(22deg, #00000005 0 1px, transparent 1px 4px);
                color: #FFC2CE;
                cursor: move;
                user-select: none;
                touch-action: none;
                border-bottom: 2px dashed #F4DDC7;
            }

            .heading {
                display: flex;
                align-items: center;
                gap: 6px;
                min-width: 0;
            }

            .title {
                font-family: "Comic Sans MS", "Chalkboard SE", Georgia, serif;
                font-size: 12.5px;
                font-style: italic;
                font-weight: 900;
                letter-spacing: 0.8px;
                color: #FFC2CE;
                white-space: nowrap;
                transform: rotate(-1deg);
            }

            .badge-ver {
                font-family: monospace;
                font-size: 9px;
                color: #FFE3CB;
                opacity: .88;
                white-space: nowrap;
            }

            .win-controls {
                display: flex;
                align-items: center;
                gap: 5px;
                flex-shrink: 0;
            }

            /* =========================================
               纸片按钮
               ========================================= */
            button {
                appearance: none;
                font-family: inherit;
                font-weight: 800;
                color: var(--brown);
                background: #FFF2DD;
                border: 1px solid #B98D72;
                border-radius: 4px;
                cursor: pointer;
                box-shadow: 0 2px 1px #65372638, inset 0 0 0 1px #FFFFFF88;
                transition: transform .12s ease, filter .12s ease;
            }

            button:hover:not(:disabled) {
                filter: brightness(1.05);
                transform: translateY(-1px);
            }

            button:active:not(:disabled) {
                transform: translateY(1px);
                box-shadow: none;
            }

            button:disabled {
                cursor: default;
                opacity: .62;
            }

            .win-btn {
                width: 20px;
                height: 20px;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                padding: 0;
                background: #FFF1DB;
                font-size: 14px;
                line-height: 16px;
                border-radius: 4px 3px 5px 3px;
            }

            .win-btn:nth-child(1) { transform: rotate(-3deg); }
            .win-btn:nth-child(2) { transform: rotate(2deg); }
            .win-btn:nth-child(3) { transform: rotate(-2deg); }
            .win-btn:hover { background: var(--pink); }

            .body {
                min-height: 0;
                padding: 0 8px 6px;
                overflow-y: auto;
                overflow-x: hidden;
                scrollbar-width: thin;
                scrollbar-color: #DD94A7 var(--paper);
                background: radial-gradient(#B8835A0A 1px, transparent 1px), var(--paper);
                background-size: 4px 4px;
            }

            /* =========================================
               拼贴横幅
               ========================================= */
            .birthday-hero {
                position: relative;
                display: block;
                width: calc(100% + 16px);
                margin: 0 -8px 5px;
                aspect-ratio: 1030 / 409;
                background-image: var(--art);
                background-position: 50% 13%;
                background-size: 108.93% auto;
                background-repeat: no-repeat;
                background-color: #FFF5E6;
                overflow: hidden;
            }

            .birthday-fallback {
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                width: 100%;
                height: 100%;
                background:
                    radial-gradient(circle at 12% 30%, #F5A7BB 2px, transparent 3px),
                    radial-gradient(circle at 90% 65%, #A9D6E3 2px, transparent 3px),
                    #FFF5E6;
                background-size: 42px 38px;
            }

            .birthday-fallback .happy {
                font-family: "Chalkboard SE", "Comic Sans MS", cursive;
                font-size: 17px;
                font-weight: 900;
                font-style: italic;
                color: #D64745;
                transform: rotate(-5deg);
            }

            .birthday-letters {
                display: flex;
                align-items: center;
                gap: 2px;
                margin: 2px 0 4px;
            }

            .birthday-letters i {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                width: 22px;
                height: 28px;
                font-family: Georgia, serif;
                font-size: 22px;
                font-weight: 900;
                font-style: normal;
                border: 1px solid #FFFFFF99;
                box-shadow: 1px 2px 2px #75513A30;
            }

            .birthday-letters i:nth-child(1) { background: #EFA6B7; color: #973D4D; transform: rotate(-10deg); }
            .birthday-letters i:nth-child(2) { background: #A9D6E3; color: #527F9B; transform: rotate(6deg); }
            .birthday-letters i:nth-child(3) { background: #D7A8B7; color: #54302D; transform: rotate(-5deg); }
            .birthday-letters i:nth-child(4) { background: #FFF0D8; color: #DD4D79; transform: rotate(4deg); }
            .birthday-letters i:nth-child(5) { background: #739CC7; color: #FFD0D7; transform: rotate(-6deg); }
            .birthday-letters i:nth-child(6) { background: #F8D799; color: #397567; transform: rotate(5deg); }
            .birthday-letters i:nth-child(7) { background: #ECC1D6; color: #A14674; transform: rotate(-4deg); }

            .birthday-cn {
                color: var(--brown);
                font-size: 14px;
                font-weight: 900;
                letter-spacing: 2px;
                border-bottom: 2px solid #E97891;
                transform: rotate(-2deg);
            }

            .has-art .birthday-fallback {
                display: none;
            }

            /* =========================================
               便签式状态卡片
               ========================================= */
            .top-grid {
                display: grid;
                grid-template-columns: minmax(0, 1fr) 102px;
                gap: 7px;
            }

            .status-box,
            .prog-box {
                position: relative;
                padding: 6px 8px;
                min-width: 0;
                border: 1px solid #FFFFFF99;
                border-radius: 7px 5px 8px 4px;
                box-shadow: 0 2px 2px #88563435, inset 0 0 0 1px #FFFFFF40;
            }

            .status-box { background: var(--mint); }
            .prog-box { background: var(--yellow); text-align: center; border-radius: 5px 8px 4px 7px; }

            .sys-head,
            .prog-label {
                display: flex;
                align-items: center;
                gap: 5px;
                font: bold 10px Georgia, serif;
                letter-spacing: .7px;
                color: var(--brown);
            }

            .prog-label { justify-content: center; }

            .dot {
                width: 7px;
                height: 7px;
                flex-shrink: 0;
                background: #764232;
                border-radius: 1px;
            }

            .dot.active { background: #318065; }

            .status-main {
                margin-top: 4px;
                font-size: 11.5px;
                font-weight: 800;
                color: var(--brown);
                line-height: 1.4;
                white-space: normal;
                overflow-wrap: anywhere;
            }

            .counter {
                margin-top: 2px;
                font: italic bold 19px Georgia, serif;
                color: var(--brown);
            }

            /* =========================================
               蜡笔进度条
               ========================================= */
            .seg-bar {
                display: flex;
                gap: 3px;
                margin: 8px 0;
            }

            .seg {
                flex: 1;
                height: 8px;
                border: 1px solid #774231;
                border-radius: 1px;
                background: #FFF9EB;
            }

            .seg:nth-child(odd) { transform: rotate(-1deg); }
            .seg:nth-child(even) { transform: rotate(1deg); }

            .seg.on {
                background-color: #E84A70;
                background-image: repeating-linear-gradient(130deg, #FFFFFF38 0 1px, transparent 1px 3px);
                box-shadow: inset 0 0 2px #FFFFFF60;
            }

            /* =========================================
               粉蓝操作按钮
               ========================================= */
            .actions {
                display: grid;
                grid-template-columns: minmax(0, 1fr) 102px;
                gap: 7px;
            }

            button.act-btn {
                padding: 6px 5px;
                border-radius: 7px 6px 8px 5px;
                font-size: 12px;
                font-weight: 900;
                letter-spacing: .5px;
                white-space: nowrap;
            }

            button.start-btn {
                background-color: var(--pink);
                background-image: repeating-linear-gradient(125deg, #FFFFFF10 0 1px, transparent 1px 3px);
                border-color: #DF8092;
                color: var(--brown);
            }

            button.stop-btn {
                background: var(--blue);
                border-color: #88B1D3;
                color: var(--brown);
            }

            /* =========================================
               手账便签通知区
               ========================================= */
            .birthday-wish {
                position: relative;
                margin: 10px 0 6px;
                padding: 6px 10px 6px 16px;
                background:
                    linear-gradient(90deg, transparent 11px, #EDABB6 11px 12px, transparent 12px),
                    repeating-linear-gradient(transparent 0 16px, #BAD8E2 16px 17px),
                    #FFFAF0;
                border-radius: 2px 4px 3px 2px;
                box-shadow: 1px 2px 3px #75423130;
                font-size: 11px;
                line-height: 17px;
            }

            .birthday-wish::before,
            .birthday-wish::after {
                content: "";
                position: absolute;
                top: -3px;
                width: 25px;
                height: 8px;
                opacity: .85;
            }

            .birthday-wish::before {
                left: -3px;
                background:
                    repeating-linear-gradient(90deg, #FFFFFF55 0 3px, transparent 3px 6px),
                    repeating-linear-gradient(0deg, #FFFFFF44 0 3px, transparent 3px 6px),
                    #E89198;
                transform: rotate(-20deg);
            }

            .birthday-wish::after {
                right: -3px;
                background: radial-gradient(white 1px, transparent 1px) 0 0 / 5px 5px, #90BAD9;
                transform: rotate(18deg);
            }

            .wish-title {
                display: flex;
                align-items: center;
                justify-content: space-between;
                font: bold 10px Georgia, serif;
                line-height: 17px;
                color: var(--brown);
                letter-spacing: .8px;
            }

            .wish-title b { color: #C8364C; }
            .wish-date { font: italic 9px Georgia, serif; color: #A76158; }

            .notice {
                padding: 2px 2px 0;
                font-size: 11px;
                font-weight: 700;
                line-height: 1.45;
                color: #785044;
                overflow-wrap: anywhere;
            }

            /* =========================================
               活页手账日志
               ========================================= */
            .log-frame {
                position: relative;
                margin-top: 6px;
                padding: 0 5px 3px 15px;
                border: 1px solid #D3B398;
                border-radius: 5px;
                background:
                    radial-gradient(ellipse 5px 3px at 4px 11px, #E694A6 65%, #8D514D 80%, transparent 100%) left top / 10px 22px repeat-y,
                    #FFFBF1;
                box-shadow: 1px 2px 3px #75423120;
            }

            .log-bar {
                display: flex;
                align-items: center;
                justify-content: space-between;
                padding: 5px 0;
                border-bottom: 1px solid #A8C8DA;
                font: bold 10px Georgia, serif;
                letter-spacing: 1px;
                color: var(--brown);
            }

            .log-wrap {
                height: 85px;
                overflow-y: auto;
                background: repeating-linear-gradient(transparent 0 16px, #BCD4DF 16px 17px);
                font-size: 11px;
                line-height: 17px;
                scrollbar-width: thin;
            }

            .log-wrap.expanded {
                height: 204px;
            }

            .log-line {
                margin: 0;
                padding: 0;
                font-size: 11px;
                line-height: 17px;
                overflow-wrap: anywhere;
            }

            .log-time {
                margin-right: 4px;
                color: #805448;
                font: 10px monospace;
            }

            /* =========================================
               底部状态
               ========================================= */
            .footer-bar {
                display: flex;
                align-items: center;
                justify-content: space-between;
                padding: 6px 2px 0;
                font: bold 9px Georgia, serif;
                letter-spacing: .6px;
                color: #754B3A;
            }

            .battery {
                display: inline-block;
                width: 21px;
                height: 9px;
                vertical-align: middle;
                border: 1px solid #733B35;
                background: repeating-linear-gradient(90deg, #E75175 0 3px, #FFF9EE 3px 4px);
            }

            /* =========================================
               手写署名
               ========================================= */
            .signature {
                display: flex;
                align-items: center;
                justify-content: space-between;
                flex-shrink: 0;
                padding: 8px 12px;
                background: #633A2B;
                border-radius: 0 0 6px 6px;
                color: #FFC2CE;
            }

            .signature-text {
                font-family: "Chalkboard SE", "Comic Sans MS", Georgia, cursive;
                font-size: 15px;
                font-style: italic;
                font-weight: 800;
                letter-spacing: .5px;
            }

            .signature-colors {
                display: flex;
                align-items: center;
                gap: 4px;
            }

            .signature-colors i {
                display: block;
                width: 12px;
                height: 12px;
                border: 1px solid #FFF5E990;
                border-radius: 3px 4px 2px 4px;
            }

            .has-art .signature {
                display: block;
                padding: 0;
                width: 100%;
                aspect-ratio: 1030 / 128;
                background-image: var(--art);
                background-position: center 95.4%;
                background-size: 108.93% auto;
                background-repeat: no-repeat;
            }

            .has-art .signature-text,
            .has-art .signature-colors {
                display: none;
            }

            /* =========================================
               滚动条 & 响应式
               ========================================= */
            ::-webkit-scrollbar { width: 6px; }
            ::-webkit-scrollbar-track { background: #FFF5E6; }
            ::-webkit-scrollbar-thumb { background: #E8A2B1; border: 1px solid #B17482; border-radius: 3px; }
            ::selection { background: #FFB7C7; color: #583024; }

            @media (max-width: 350px) {
                .badge-ver { display: none; }
                .title { font-size: 12px; }
                .birthday-letters i { width: 20px; height: 26px; font-size: 20px; }
            }
        </style>

        <div class="panel">
            <div class="win">
                <header>
                    <div class="heading">
                        <span class="title">SEAFOOD ／ v6.9.12</span>
                    </div>
                    <div class="win-controls">
                        <button class="win-btn" data-a="min" aria-label="最小化" aria-expanded="true">−</button>
                        <button class="win-btn" data-a="box" aria-label="展开日志">□</button>
                        <button class="win-btn" data-a="close-min" aria-label="折叠">×</button>
                    </div>
                </header>

                <div class="body" data-area="body">
                    <div class="birthday-hero" role="img" aria-label="Cherry Soda Seafood 海鲜号低分清理">
                        <div class="birthday-fallback">
                            <div class="happy">♡ Cherry Soda ♡</div>
                            <div class="birthday-letters">
                                <i>S</i><i>E</i><i>A</i><i>F</i><i>O</i><i>O</i><i>D</i>
                            </div>
                            <div class="birthday-cn">海鲜号低分清理</div>
                        </div>
                    </div>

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
                        <button class="act-btn stop-btn" data-a="stop" disabled>Ⅱ 暂停</button>
                    </div>

                    <div class="birthday-wish">
                        <div class="wish-title">
                            <span><b>♡</b> SYSTEM NOTICE</span>
                            <span class="wish-date">v6.9.12</span>
                        </div>
                        <div class="notice" data-area="notice">起手先切【看过-最新】，按 看过最新 → 在看最新 → 看过热门 → 在看热门 循环。</div>
                    </div>

                    <div class="log-frame">
                        <div class="log-bar">
                            <span>■ SYSTEM LOG</span>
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

            <div class="signature" aria-label="Cherry Soda v6.9.12">
                <span class="signature-text">★ Cherry Soda v6.9.12</span>
                <div class="signature-colors">
                    <i style="background:#FFF2DB"></i>
                    <i style="background:#9FCDE4"></i>
                    <i style="background:#CEB2D8"></i>
                    <i style="background:#F3A4B8"></i>
                    <i style="background:#D83462"></i>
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
            if (logArea) logArea.classList.toggle('expanded');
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

        applyScrapbookArt();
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