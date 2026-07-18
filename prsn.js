// ==UserScript==
// @name         豆瓣一键举报低分评论（石榴红海鲜号 - v6.5.0 经典大循环版）
// @namespace    http://tampermonkey.net/
// @version      6.5.0
// @description  完全基于 v6.2.4 纯净修复版核心。彻底拔除受限的 status=D 幻觉，完美实现：想看最新 -> 想看热门 -> 看过最新 -> 看过热门 -> 想看最新 的无限大循环。
// @author       海鲜
// @match        *://movie.douban.com/subject/36466246/comments*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function() {
    'use strict';

    // 🔬 【净化版海鲜弹药库】—— 100%原封不动复刻你原本的黄金满载阵列
    const SEAFOOD_TARGETS = [
        // ==================== 🔥 核心压制区（已净化敏感分类） 🔥 ====================
        // 【第一轮装填】
        ["辱骂攻击", "人身攻击"], ["辱骂攻击", "侮辱谩骂"],
        ["网络暴力", "歧视偏见"], ["网络暴力", "谩骂攻击"], ["网络暴力", "煽动性"], ["网络暴力", "其他网暴"],

        // 【第二轮重复装填】
        ["辱骂攻击", "人身攻击"], ["辱骂攻击", "侮辱谩骂"],
        ["网络暴力", "歧视偏见"], ["网络暴力", "谩骂攻击"], ["网络暴力", "煽动性"], ["网络暴力", "其他网暴"],

        // 【第三轮重复装填】
        ["辱骂攻击", "人身攻击"], ["辱骂攻击", "侮辱谩骂"],
        ["网络暴力", "歧视偏见"], ["网络暴力", "谩骂攻击"], ["网络暴力", "煽动性"], ["网络暴力", "其他网暴"],


        // ==================== 🗺️ 常规防御区 ====================
        // 饭圈乱象大类
        ["饭圈乱象", "网络水军"], ["饭圈乱象", "挂人引战"], ["饭圈乱象", "造谣爆料"],
        ["饭圈乱象", "干扰舆论"], ["饭圈乱象", "鼓动粉丝"], ["饭圈乱象", "内容来源"], ["饭圈乱象", "未成年"],

        // 不实信息大类
        ["不实信息", "其他不实"], ["不实信息", "虚假新闻"], ["不实信息", "社会谣言"],
        ["不实信息", "时政谣言"], ["不实信息", "科普类"],

        // 违法违规大类（仅保留基础有害）
        ["违法违规", "有害"]
    ];

    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    let panel, statusText, progressFill, logArea, statusGlow;
    let isSubmitting = false;
    let lastHighlightedNameEl = null;
    let currentUrl = window.location.href;
    let mouseX = 0, mouseY = 0;

    document.addEventListener('mousemove', (e) => {
        mouseX = e.clientX;
        mouseY = e.clientY;
    });

    const getAutoStatus = () => {
        try { return localStorage.getItem('db_auto_report_running') === 'true'; }
        catch(e) { return false; }
    };
    const setAutoStatus = (val) => {
        try { localStorage.setItem('db_auto_report_running', val); }
        catch(e) { console.error('存储状态失败', e); }
    };

    // 贝塞尔曲线算法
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
        } catch(e) { console.log('微扰'); }
    }

    // ⚡【底层物理事件解耦分发器】
    function dispatchRealClick(element) {
        if (!element) return;
        const opts = { bubbles: true, cancelable: true, view: window };
        element.dispatchEvent(new MouseEvent('mouseover', opts));
        element.dispatchEvent(new MouseEvent('mousedown', opts));
        element.dispatchEvent(new MouseEvent('mouseup', opts));
        element.dispatchEvent(new MouseEvent('click', opts));
    }

    // 🕵️‍♂️ 【15秒耐力扩容探针】—— 保持原版稳定的检测规则
    async function waitForSkeletonToFade(timeout = 15000) {
        const startTime = Date.now();
        while (Date.now() - startTime < timeout) {
            if (!getAutoStatus()) return false;
            const hasSkeleton = Array.from(document.querySelectorAll('.report-dialog div, [class*="skeleton"], [class*="loading"]')).length > 0;
            const dialogText = document.querySelector('.report-layout-body, .drc-modal-body, .report-dialog')?.innerText || "";
            const isTextLoaded = dialogText.includes("不实信息") || dialogText.includes("辱骂攻击") || dialogText.includes("违法违规") || dialogText.includes("饭圈乱象");

            if (!hasSkeleton && isTextLoaded) {
                return true;
            }
            await sleep(250);
        }
        return false;
    }

    const injectStyles = () => {
        if (document.getElementById('seafood-styles')) return;
        const style = document.createElement('style');
        style.id = 'seafood-styles';
        style.textContent = `
            @keyframes seafood-float {
                0% { transform: translateY(0px); filter: drop-shadow(0 0 1px rgba(214, 40, 40, 0.4)); }
                50% { transform: translateY(-3px); filter: drop-shadow(0 0 8px rgba(214, 40, 40, 0.8)); }
                100% { transform: translateY(0px); filter: drop-shadow(0 0 1px rgba(214, 40, 40, 0.4)); }
            }
            #start-report-btn { backdrop-filter: blur(8px); box-shadow: 0 4px 15px rgba(214, 40, 40, 0.2); border: 1px solid rgba(214, 40, 40, 0.3) !important; }
            #fancy-log-area::-webkit-scrollbar { width: 5px; }
            #fancy-log-area::-webkit-scrollbar-thumb { background: rgba(214, 40, 40, 0.25); border-radius: 10px; }
        `;
        document.head.appendChild(style);
    };

    function createFloatButton() {
        injectStyles();
        if (document.getElementById('start-report-btn')) return;
        const btn = document.createElement('button');
        btn.id = 'start-report-btn';
        btn.innerText = getAutoStatus() ? '🐳 海鲜号深海下网中...' : '🐟 开启海鲜雷达';
        btn.style.cssText = `position:fixed;top:80px;right:20px;z-index:9999;padding:12px 20px;color:#fff;border:none;border-radius:30px;cursor:pointer;font-weight:600;transition:all 0.3s;`;
        btn.style.backgroundColor = getAutoStatus() ? 'rgba(28, 20, 20, 0.95)' : 'rgba(214, 40, 40, 0.85)';
        btn.addEventListener('click', () => getAutoStatus() ? stopAutoReport() : startAutoReport());
        document.body.appendChild(btn);
    }

    function showProgressPanel(total) {
        injectStyles();
        if (panel) { panel.style.display = 'block'; logArea.innerHTML = ''; updateProgress(0, total, '🌊 海鲜号破浪前进！'); return; }
        panel = document.createElement('div');
        panel.style.cssText = `position:fixed;top:145px;right:20px;width:380px;background:rgba(14,16,20,0.92);backdrop-filter:blur(16px);border:1px solid rgba(214, 40, 40, 0.25);border-radius:16px;box-shadow:0 10px 40px rgba(0,0,0,0.5);z-index:9999;padding:18px;box-sizing:border-box;color:#f1f5f9;`;

        const header = document.createElement('div');
        header.style.cssText = `margin-bottom:15px;border-bottom:1px solid rgba(255,255,255,0.05);padding-bottom:10px;display:flex;justify-content:space-between;align-items:center;`;
        const titleWrapper = document.createElement('div'); titleWrapper.style.cssText = `display:flex;align-items:center;gap:8px;`;
        statusGlow = document.createElement('span'); statusGlow.innerText = '🐙'; statusGlow.style.cssText = `font-size:15px;display:inline-block;animation:seafood-float 1.5s infinite ease-in-out;`;
        const titleSpan = document.createElement('span'); titleSpan.innerHTML = '<b>海鲜号铁血版 v6.5.0</b>';
        titleWrapper.appendChild(statusGlow); titleWrapper.appendChild(titleSpan); header.appendChild(titleWrapper);

        const btnGroup = document.createElement('div'); btnGroup.style.display = 'flex'; btnGroup.style.gap = '8px';
        const toggleBtn = document.createElement('button'); toggleBtn.innerText = '🐚'; toggleBtn.style.cssText = `background:rgba(214,40,40,0.1);color:#ff5c5c;border:none;width:26px;height:26px;border-radius:50%;cursor:pointer;`;
        const stopBtn = document.createElement('button'); stopBtn.innerText = '下 航'; stopBtn.style.cssText = `background:rgba(214,40,40,0.85);color:#fff;border:none;padding:4px 12px;border-radius:20px;cursor:pointer;`;
        stopBtn.onclick = stopAutoReport;
        btnGroup.appendChild(toggleBtn); btnGroup.appendChild(stopBtn); header.appendChild(btnGroup); panel.appendChild(header);

        const bodyContainer = document.createElement('div');
        statusText = document.createElement('div'); statusText.style.cssText = `margin-bottom:10px;font-size:12.5px;color:#94a3b8;`; statusText.innerText = '正在调谐罗盘...'; bodyContainer.appendChild(statusText);

        const progressTrack = document.createElement('div'); progressTrack.style.cssText = `width:100%;height:5px;background:rgba(255,255,255,0.03);border-radius:10px;overflow:hidden;margin-bottom:15px;`;
        progressFill = document.createElement('div'); progressFill.style.cssText = `width:0%;height:100%;background:linear-gradient(90deg, #5c0606 0%, #d90429 100%);transition:width 0.4s;border-radius:10px;`;
        progressTrack.appendChild(progressFill); bodyContainer.appendChild(progressTrack);

        logArea = document.createElement('div'); logArea.id = 'fancy-log-area'; logArea.style.cssText = `width:100%;height:230px;background:rgba(7,9,12,0.7);border:1px solid rgba(214, 40, 40, 0.06);border-radius:8px;padding:12px;box-sizing:border-box;overflow-y:auto;font-family:monospace;font-size:11px;color:#e2e8f0;line-height:1.5;`;
        bodyContainer.appendChild(logArea); panel.appendChild(bodyContainer);
        document.body.appendChild(panel);

        toggleBtn.onclick = () => {
            if (bodyContainer.style.display === 'none') { bodyContainer.style.display = 'block'; toggleBtn.innerText = '🐚'; panel.style.width = '380px'; }
            else { bodyContainer.style.display = 'none'; toggleBtn.innerText = '🐟'; panel.style.width = '200px'; }
        };
    }

    function updateProgress(current, total, statusMsg, isSleepMode = false) {
        const percent = Math.round((current / total) * 100);
        if (progressFill) progressFill.style.width = `${percent}%`;
        if (statusText) {
            const urlParams = new URLSearchParams(window.location.search);
            const statusMap = { 'P': '看过 🎬', 'N': '想看 💭' };
            statusText.innerHTML = `<div style="font-size:11px;color:rgba(148,163,184,0.5);margin-bottom:3px;">海区: [${statusMap[urlParams.get('status')]||'想看'} ➔ ${urlParams.get('sort')==='time'?'最新':'热门'}]</div><span style="color:#00e575;font-weight:600">已清理: ${current} / ${total}</span> (${percent}%)`;
        }
        if (statusGlow) statusGlow.innerText = isSleepMode ? '🐳' : '🐙';
        if (statusMsg) addLog(statusMsg);
    }

    function addLog(msg) {
        if (!logArea) return;
        const time = new Date().toLocaleTimeString();
        const logItem = document.createElement('div'); logItem.style.marginBottom = '4px';
        logItem.innerHTML = `<span style="color:rgba(0, 229, 255, 0.25)">[${time}]</span> ${msg}`;
        logArea.appendChild(logItem); logArea.scrollTop = logArea.scrollHeight;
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

    // 🔒 铁血断电
    function stopAutoReport() {
        setAutoStatus('false');
        localStorage.setItem('db_auto_report_running', 'false');
        localStorage.removeItem('db_auto_report_refreshed');
        isSubmitting = false;
        if (lastHighlightedNameEl) lastHighlightedNameEl.style.cssText = '';
        const startBtn = document.getElementById('start-report-btn');
        if (startBtn) { startBtn.innerText = '🐟 开启海鲜雷达'; startBtn.style.backgroundColor = 'rgba(214, 40, 40, 0.85)'; }
        if (statusText) statusText.innerHTML = `<span style="color:#ff4d4d; font-weight:bold;">⏹ 已强行拉下电闸，扫描彻底停止</span>`;
        if (statusGlow) statusGlow.innerText = '🐳';
        addLog(`<span style="color:#ff4d4d"><b>🚨 海鲜号已强制归航！硬性阻断所有异步链条。</b></span>`);
    }

    async function startAutoReport() {
        setAutoStatus('true');
        const startBtn = document.getElementById('start-report-btn');
        if (startBtn) { startBtn.innerText = '🐳 拟真扫描中...'; startBtn.style.backgroundColor = 'rgba(28, 20, 20, 0.95)'; }

        showProgressPanel(1);

        // ⏱【翻页缓冲核心手术】：首次启动或翻页跃迁后，强制进入 4 到 6 秒的完全静默等待
        const pageTransitionDelay = Math.round(4000 + Math.random() * 2000);
        updateProgress(0, 1, `<span style="color:#00e575;">🌊 刚抵达新海域，进行 ${Math.round(pageTransitionDelay/1000)} 秒深潜观察（防漏抓）...</span>`, true);
        await sleep(pageTransitionDelay);
        if (!getAutoStatus()) { stopAutoReport(); return; }

        const commentItems = document.querySelectorAll('.comment-item');
        const targetComments = Array.from(commentItems).filter(item => {
            return item.querySelector('.rating.allstar10') || item.querySelector('.rating.allstar20') || item.querySelector('[class*="allstar10"]') || item.querySelector('[class*="allstar20"]');
        });

        if (targetComments.length === 0) {
            addLog(`🔍 当前水域全满分。5秒后航道跃迁...`);
            await sleep(5000);
            if (getAutoStatus()) navigateToNextPage();
            return;
        }

        showProgressPanel(targetComments.length);
        let successCount = 0;

        for (let i = 0; i < targetComments.length; i++) {
            if (!getAutoStatus()) { stopAutoReport(); return; }

            const comment = targetComments[i];
            const userName = comment.querySelector('.comment-info a')?.innerText || `未知用户`;
            updateProgress(i + 1, targetComments.length, `🦞 锁定非法暗流：<strong>${userName}</strong>`, false);
            highlightUserName(comment);

            if (forceCloseModal()) await sleep(500);
            comment.scrollIntoView({ behavior: 'smooth', block: 'center' });
            await sleep(1500 + Math.random() * 1000);

            if (!getAutoStatus()) { stopAutoReport(); return; }

            // 1. 点开“投诉”
            const reportSpan = comment.querySelector('.comment-report .report') || comment.querySelector('.report') || Array.from(comment.querySelectorAll('span')).find(el => el.innerText.trim() === '投诉');
            if (!reportSpan) continue;

            await simulateMouseMove(reportSpan);
            await sleep(300);
            if (!getAutoStatus()) { stopAutoReport(); return; }
            reportSpan.dispatchEvent(new MouseEvent('click', { bubbles: true, view: window }));

            // 📡 智能探测弹窗状态（已扩容至15秒）
            addLog(`📡 正在探测弹窗加载状态...`);
            const ready = await waitForSkeletonToFade(15000);
            if (!ready) {
                addLog(`<span style="color:orange">⚠ 弹窗加载超时，骨架屏未消退，强制跳过当前用户。</span>`);
                forceCloseModal();
                continue;
            }
            addLog(`✨ 弹窗文字加载成功！开始匹配坐标...`);
            await sleep(500);

            // 2. 从加权弹药库中随机抽取一路
            const randomRoute = SEAFOOD_TARGETS[Math.floor(Math.random() * SEAFOOD_TARGETS.length)];
            const [parentText, childText] = randomRoute;

            addLog(`⏱ 正在搜寻一级大类：[${parentText}]...`);
            if (!getAutoStatus()) { stopAutoReport(); return; }

            // 定位一级分类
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

                // 执行物理点击，强行点开一级菜单
                dispatchRealClick(parentOption);
                addLog(`📂 大分类 [${parentText}] 已点击，等待子选项动画和二次加载渲染...`);

                // 深度缓冲等待动画完成
                await sleep(1500 + Math.random() * 500);
                if (!getAutoStatus()) { stopAutoReport(); return; }

                // ⚡【双轨避障搜寻二级子卡片】
                let childOption = null;

                // 轨道A：精确类名匹配
                childOption = Array.from(document.querySelectorAll('.report-reason-item-subs-item')).find(el => {
                    const cleanText = el.innerText.replace(/\s+/g, '');
                    return cleanText.includes(childText);
                });

                // 轨道B：兜底模糊算法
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
                    addLog(`✅ 子选项 [${childText}] 注入成功！数据链路同步就绪。`);

                    const waitBeforeSubmit = 2500 + Math.random() * 1500;
                    addLog(`⏱ 安全停滞 ${Math.round(waitBeforeSubmit/1000)} 秒，对抗后台时间审计...`);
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
                            addLog(`<span style="color:#00e575">✔ 拦截弹成功发往后台！路线：[${parentText} ➔ ${childText}]</span>`);
                            successCount++;
                            await sleep(1500);
                            isSubmitting = false;
                        }
                    }
                } else {
                    addLog(`<span style="color:orange">⚠ 子选项 [${childText}] 避障寻轨失败，跳过。</span>`);
                }
            } else {
                addLog(`<span style="color:red">✘ 一级大类 [${parentText}] 在弹窗中未加载响应</span>`);
            }

            await sleep(1000);
            forceCloseModal();
            if (!getAutoStatus()) { stopAutoReport(); return; }

            // 智能反锁冷却
            if (successCount > 0 && successCount % 2 === 0 && i < targetComments.length - 1) {
                const deepWaitTime = Math.round(20000 + Math.random() * 10000);
                updateProgress(i + 1, targetComments.length, `<span style="color:#ffb300;">💤 避险休眠：海鲜号静默深潜 ${Math.round(deepWaitTime/1000)} 秒...</span>`, true);
                await sleep(deepWaitTime);
            } else if (i < targetComments.length - 1) {
                const waitTime = Math.round(6000 + Math.random() * 3000);
                addLog(`⏱ 规避行为规律分析，散热 ${Math.round(waitTime/1000)} 秒...`);
                await sleep(waitTime);
            }
        }
        if (getAutoStatus()) navigateToNextPage();
    }

    // 🛠️【优化翻页阻断】
    async function navigateToNextPage() {
        if (!getAutoStatus()) return;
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

    // 🛠️【大循环重构】：彻底纠正幻觉参数，建立由真实“想看(N)”与“看过(P)”组成的齿轮闭环
    async function handlePaginatorEnd() {
        if (!getAutoStatus()) return;
        const urlParams = new URLSearchParams(window.location.search);

        // 缺省参数合并捕获（默认起点设为：想看最新）
        const curStatus = urlParams.get('status') || 'N';
        const curSort = urlParams.get('sort') || 'time';

        let nextStatus = curStatus;
        let nextSort = curSort;

        // 🗺️ 🐉 【大循环双海区罗盘】：想看最新 -> 想看热门 -> 看过最新 -> 看过热门 -> 想看最新
        if (curStatus === 'N' && curSort === 'time') {
            nextStatus = 'N'; nextSort = 'new_score'; // 1. 想看最新 ➔ 想看热门
        } else if (curStatus === 'N' && curSort === 'new_score') {
            nextStatus = 'P'; nextSort = 'time';      // 2. 想看热门 ➔ 看过最新
        } else if (curStatus === 'P' && curSort === 'time') {
            nextStatus = 'P'; nextSort = 'new_score'; // 3. 看过最新 ➔ 看过热门
        } else if (curStatus === 'P' && curSort === 'new_score') {
            nextStatus = 'N'; nextSort = 'time';      // 4. 看过热门 ➔ 🔄 严密咬合回起点：想看最新
        } else {
            nextStatus = 'N'; nextSort = 'time';      // 异常数据兜底
        }

        const newUrl = `${window.location.origin}${window.location.pathname}?sort=${nextSort}&status=${nextStatus}`;
        addLog(`🚀 跨海区跳转流转：[从 ${curStatus==='N'?'想看':'看过'}-${curSort==='time'?'最新':'热门'} ➔ 前往 ${nextStatus==='N'?'想看':'看过'}-${nextSort==='time'?'最新':'热门'}]`);
        await sleep(2000);
        window.location.href = newUrl;
    }

    function startUrlListener() {
        setInterval(() => {
            if (window.location.href !== currentUrl) {
                currentUrl = window.location.href;
                if (getAutoStatus()) { createFloatButton(); startAutoReport(); }
            }
        }, 500);
    }

    window.addEventListener('load', () => { createFloatButton(); startUrlListener(); if (getAutoStatus()) startAutoReport(); });
    setTimeout(() => { createFloatButton(); if (getAutoStatus() && !panel) startAutoReport(); }, 1500);
})();