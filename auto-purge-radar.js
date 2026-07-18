// ==UserScript==
// @name         豆瓣小组黑帖雷达（石榴红海鲜号 - 讨论区版 v1.7.33 黄金内核版）
// @namespace    http://tampermonkey.net/
// @version      1.7.33
// @description  100%复刻黄金点击内核。引入全生命周期航道硬阻断，彻底斩断异步流在高频换页时导致的“瞬间漂移、连跃十几页”的严重 Bug。
// @author       海鲜
// @match        *://www.douban.com/group/751504/discussion*
// @match        *://www.douban.com/group/topic/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function() {
    'use strict';

    // 🔬 【核心黑称词库】
    const BLACK_WORDS = ["🐟", "鱼", "小踩鱼", "踩鱼", "ooo全球普通人", "🐊", "鳄鱼", "鳄"];

    // 🎯 【小组讨论区专属黄金弹药库】—— 100%原封不动复刻原版黄金压制分类
    const SEAFOOD_TARGETS = [
        ["饭圈乱象", "水军"], ["饭圈乱象", "引战"], ["饭圈乱象", "造谣"], ["饭圈乱象", "爆料"],
        ["网络暴力", "谩骂"], ["网络暴力", "其他"], ["网络暴力", "煽动"],
        ["辱骂攻击", "人身攻击"], ["辱骂攻击", "侮辱谩骂"], ["色情低俗", "其他色情低俗信息"]
    ];

    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    let panel, statusText, logArea, judgeArea;
    let isSubmitting = false;
    let mouseX = 0, mouseY = 0;
    let globalDispatcherLock = false;
    let pageNavigationLock = false; // 🔒 翻页专享全生命周期独占锁

    document.addEventListener('mousemove', (e) => {
        mouseX = e.clientX;
        mouseY = e.clientY;
    });

    const getAutoStatus = () => localStorage.getItem('db_group_report_running') === 'true';
    const setAutoStatus = (val) => localStorage.setItem('db_group_report_running', val);

    // 🧠【强韧持久化队列总控】
    const getTaskQueue = () => {
        try { return JSON.parse(localStorage.getItem('db_seafood_harvest_queue') || '[]'); } catch(e) { return []; }
    };
    const setTaskQueue = (queue) => localStorage.setItem('db_seafood_harvest_queue', JSON.stringify(queue));

    const getFinishedTopics = () => {
        try { return JSON.parse(localStorage.getItem('db_seafood_finished_topics') || '[]'); } catch(e) { return []; }
    };
    const addFinishedTopic = (id) => {
        if (!id) return;
        let list = getFinishedTopics();
        if (!list.includes(id)) {
            list.push(id);
            if (list.length > 500) list.shift();
            localStorage.setItem('db_seafood_finished_topics', JSON.stringify(list));
        }
    };

    // 🔒【唯一ID黑名单库】
    const getBlackUserIDs = () => JSON.parse(localStorage.getItem('db_group_black_user_ids') || '[]');
    const addBlackUserID = (userId, nickname) => {
        if (!userId) return;
        let list = getBlackUserIDs();
        if (!list.includes(userId)) {
            list.push(userId);
            localStorage.setItem('db_group_black_user_ids', JSON.stringify(list));
            addLog(`👤 铁血入册：已将唯一 ID [${userId}] (${nickname || 'momo'}) 锁进黑名单库！`);
        }
    };

    function extractUserId(href) {
        if (!href) return null;
        const match = href.match(/\/people\/([^/]+)/);
        return match ? match[1].trim() : null;
    }

    // 🎯 100% 还原短评经典原版模拟鼠标轨迹宏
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
            const dialogText = document.querySelector('.report-layout-body, .drc-modal-body, .report-dialog, .report_dialog')?.innerText || "";
            const isTextLoaded = dialogText.includes("不实信息") || dialogText.includes("辱骂攻击") || dialogText.includes("网络暴力") || dialogText.includes("饭圈乱象");
            if (!hasSkeleton && isTextLoaded) return true;
            await sleep(250);
        }
        return false;
    }

    function forceCloseModal() {
        const closeBtn = document.querySelector('.drc-modal-close') || document.querySelector('.close') || document.querySelector('[class*="modal-close"]');
        if (closeBtn) { closeBtn.click(); return true; }
        return false;
    }

    function createControlPanel() {
        if (panel) return;
        panel = document.createElement('div');
        panel.style.cssText = `position:fixed;top:100px;right:20px;width:360px;background:rgba(18,22,28,0.94);backdrop-filter:blur(12px);border:1px solid rgba(214, 40, 40, 0.3);border-radius:12px;box-shadow:0 8px 32px rgba(0,0,0,0.6);z-index:99999;padding:16px;color:#f1f5f9;font-family:monospace;`;

        const header = document.createElement('div');
        header.style.cssText = `display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;border-bottom:1px solid rgba(255,255,255,0.08);padding-bottom:8px;`;
        header.innerHTML = `<span style="font-weight:bold;color:#ff4d4d">🐙 海鲜黄金雷达 v1.7.33</span>`;

        const actionBtn = document.createElement('button');
        actionBtn.innerText = getAutoStatus() ? '⏹ 停止雷达' : '🐟 开启雷达';
        actionBtn.style.cssText = `padding:4px 14px;border:none;border-radius:20px;color:#fff;cursor:pointer;font-weight:600;`;
        actionBtn.style.backgroundColor = getAutoStatus() ? '#d90429' : '#00b4d8';
        actionBtn.onclick = () => {
            if (getAutoStatus()) {
                setAutoStatus('false');
                actionBtn.innerText = '🐟 开启雷达';
                actionBtn.style.backgroundColor = '#00b4d8';
                addLog('🚨 雷达已强行关闭');
                localStorage.removeItem('db_seafood_harvest_queue');
                if (judgeArea) judgeArea.style.display = 'none';
            } else {
                setAutoStatus('true');
                actionBtn.innerText = '⏹ 停止雷达';
                actionBtn.style.backgroundColor = '#d90429';
                localStorage.removeItem('db_seafood_harvest_queue');
                runDispatcher();
            }
        };
        header.appendChild(actionBtn);
        panel.appendChild(header);

        statusText = document.createElement('div');
        statusText.style.cssText = `font-size:12px;color:#94a3b8;margin-bottom:8px;`;
        statusText.innerText = '等待指令...';
        panel.appendChild(statusText);

        judgeArea = document.createElement('div');
        judgeArea.style.cssText = `display:none;margin-bottom:12px;padding:10px;background:rgba(255,255,255,0.05);border-radius:8px;border:1px dashed #475569;`;
        panel.appendChild(judgeArea);

        logArea = document.createElement('div');
        logArea.style.cssText = `height:140px;background:rgba(0,0,0,0.4);border-radius:6px;padding:8px;overflow-y:auto;font-size:11px;line-height:1.4;color:#cbd5e1;`;
        document.body.appendChild(panel);
    }

    function addLog(msg) {
        if (!logArea) return;
        const time = new Date().toLocaleTimeString();
        const item = document.createElement('div');
        item.style.marginBottom = '2px';
        item.innerHTML = `<span style="color:rgba(0,229,255,0.3)">[${time}]</span> ${msg}`;
        logArea.appendChild(item);
        logArea.scrollTop = logArea.scrollHeight;
    }

    async function runDispatcher() {
        if (globalDispatcherLock) return;
        globalDispatcherLock = true;

        createControlPanel();
        if (!getAutoStatus()) { globalDispatcherLock = false; return; }

        const isList = window.location.href.includes('/discussion');
        const isTopic = window.location.href.includes('/group/topic/');

        if (isList) {
            if (judgeArea) judgeArea.style.display = 'none';
            await handleListPage();
        } else if (isTopic) {
            await handleTopicPage();
        }

        globalDispatcherLock = false;
    }

    // 助手函数：离场强跳
    async function forceNavigateToTarget(targetId, urlText) {
        addFinishedTopic(targetId);
        addLog(`正在跃迁离场...`);
        window.location.href = urlText;

        await sleep(1500);
        if (getAutoStatus() && window.location.href !== urlText) {
            window.location.replace(urlText);
        }
    }

    // 🗺️ 1. 列表区
    async function handleListPage() {
        let queue = getTaskQueue();
        const finishedList = getFinishedTopics();

        queue = queue.filter(item => !finishedList.includes(item.id));
        setTaskQueue(queue);

        if (queue.length > 0) {
            statusText.innerText = `当前页残余待轰炸目标：${queue.length} 个`;
            const nextTarget = queue.shift();
            setTaskQueue(queue);

            const activeRow = Array.from(document.querySelectorAll('table.olt tr')).find(row => row.innerHTML.includes(`/topic/${nextTarget.id}`));
            if (activeRow) activeRow.style.outline = '3px solid #38bdf8';

            addLog(`🚀 顺畅割麦！自动切入目标：<span style="color:#ffb300">${nextTarget.title}...</span>`);
            await sleep(1000);
            await forceNavigateToTarget(nextTarget.id, nextTarget.url);
            return;
        }

        if (localStorage.getItem('db_seafood_page_harvesting') === 'true' && queue.length === 0) {
            // 🛠️【全生命周期拦截点A】：清空收割标记，切断重入土壤
            localStorage.removeItem('db_seafood_page_harvesting');
            addLog('🏆 本页目标已全数收割！自动开赴下一页...');
            statusText.innerText = '🎉 本页锁定目标已全数轰炸完一遍！3秒后自动跃迁下一页...';
            await sleep(2500);
            if (getAutoStatus()) navigateToNextPage();
            return;
        }

        statusText.innerText = '抵达新海域，正在检索当前页全部黑称词库...';
        await sleep(1500);

        const rows = document.querySelectorAll('table.olt tr');
        const blackUserIDs = getBlackUserIDs();
        let freshlyBuiltQueue = [];

        for (let row of rows) {
            const linkEl = row.querySelector('td.title a');
            const authorEl = row.querySelector('td[nowrap="nowrap"] a, td:nth-child(2) a');
            if (!linkEl) continue;

            const href = linkEl.getAttribute('href') || "";
            const topicId = href.match(/\/topic\/(\d+)/)?.[1] || href;

            if (finishedList.includes(topicId)) continue;

            const titleText = linkEl.getAttribute('title') || linkEl.innerText || "";
            const titleHtml = linkEl.innerHTML || "";

            const authorHref = authorEl ? authorEl.getAttribute('href') : "";
            const authorId = extractUserId(authorHref);

            const hitWord = BLACK_WORDS.find(word => titleText.includes(word) || titleHtml.includes(word));
            const isBlackUser = authorId && blackUserIDs.includes(authorId);

            if (hitWord || isBlackUser) {
                row.style.outline = '3px solid #ff4d4d';
                row.style.background = 'rgba(255,77,77,0.06)';
                linkEl.style.color = '#ff4d4d';
                linkEl.style.fontWeight = 'bold';
                if (isBlackUser && !row.innerHTML.includes('[☠️名单黑子]')) {
                    row.innerHTML += `<span style="color:#ff4d4d;font-size:11px;margin-left:10px;font-weight:bold;">[☠️名单黑子]</span>`;
                }

                freshlyBuiltQueue.push({ url: href, id: topicId, title: titleText.substring(0, 15) });
            }
        }

        if(freshlyBuiltQueue.length > 0) {
            addLog(`🎯 雷达大点兵：本页拦截到 <b style="color:#ff4d4d">${freshlyBuiltQueue.length}</b> 个目标！`);
            const first = freshlyBuiltQueue.shift();

            setTaskQueue(freshlyBuiltQueue);
            localStorage.setItem('db_seafood_page_harvesting', 'true');

            statusText.innerHTML = `🔥 自动锁定首发，切入中：<span style="color:#ffb300">${first.title}...</span>`;
            await sleep(1000);
            await forceNavigateToTarget(first.id, first.url);
        } else {
            statusText.innerText = '🚢 本页安全。自动巡航换页中...';
            await sleep(2500);
            if (getAutoStatus()) navigateToNextPage();
        }
    }

    // 🏛️ 2. 详情区
    async function handleTopicPage() {
        const curTopicId = window.location.href.match(/\/topic\/(\d+)/)?.[1];
        const authorNode = document.querySelector('.topic-doc .from a, .sns-bar-author a') || Array.from(document.querySelectorAll('a')).find(el => el.href.includes('/people/'));
        const authorHref = authorNode ? authorNode.getAttribute('href') : "";
        const authorId = extractUserId(authorHref);
        const authorName = authorNode ? authorNode.innerText.trim() : "momo";

        const blackUserIDs = getBlackUserIDs();
        const isPreBlacklisted = authorId && blackUserIDs.includes(authorId);

        if (isPreBlacklisted) {
            statusText.innerHTML = `<span style="color:#ff4d4d">☠️ 命中名单黑子：[${authorName}]！正在释放黄金三连击流...</span>`;
            addLog(`🎯 唯一 ID [${authorId}] 是老熟人，直接全自动连击开火！`);
            await sleep(800);
            execute178TripleFlow(curTopicId);
        } else {
            statusText.innerHTML = `<span style="color:#00e575">⚖️ 请海鲜老板审判！发帖人: [${authorName}]</span>`;
            showJudgementInterface(authorId, authorName, curTopicId);
        }
    }

    function showJudgementInterface(authorId, authorName, curTopicId) {
        if (!judgeArea) return;
        judgeArea.innerHTML = `
            <div style="font-size:12px;margin-bottom:8px;text-align:center;color:#e2e8f0;">该帖子是黑是红？</div>
            <div style="display:flex;gap:10px;justify-content:center;">
                <button id="btn-is-black" style="background:#d90429;color:white;border:none;padding:6px 12px;border-radius:6px;cursor:pointer;font-weight:bold;font-size:12px;">🔴 是黑帖！清脆三连击</button>
                <button id="btn-is-red" style="background:#38bdf8;color:black;border:none;padding:6px 12px;border-radius:6px;cursor:pointer;font-weight:bold;font-size:12px;">🟢 误伤了！撤退放行</button>
            </div>
        `;
        judgeArea.style.display = 'block';

        document.getElementById('btn-is-black').onclick = () => {
            judgeArea.style.display = 'none';
            if (authorId) addBlackUserID(authorId, authorName);
            addLog(`🔥 确认为黑帖！唤醒黄金异步连射内核...`);
            execute178TripleFlow(curTopicId);
        };

        document.getElementById('btn-is-red').onclick = () => {
            judgeArea.style.display = 'none';
            if (curTopicId) addFinishedTopic(curTopicId);
            addLog(`🕊️ 放行，原路物理后退...`);
            setTimeout(() => { returnToContainer(); }, 400);
        };
    }

    async function execute178TripleFlow(curTopicId) {
        let shuffledRoutes = [...SEAFOOD_TARGETS].sort(() => 0.5 - Math.random());

        for (let i = 1; i <= 3; i++) {
            if (!getAutoStatus()) return;
            statusText.innerHTML = `🚀 <b style="color:#ff4d4d">黄金内核：第 ${i} / 3 发连续发射中...</b>`;

            const mainContentArea = document.querySelector('.topic-doc, #link-report, .article, .sns-bar');
            let reportBtn = mainContentArea ? mainContentArea.querySelector('a.report, .report') : null;
            if (!reportBtn) {
                reportBtn = Array.from(document.querySelectorAll('a, span')).find(el => el.innerText.trim() === '投诉' && !el.closest('.main-side, .aside'));
            }

            if (!reportBtn) {
                addLog(`⚠ 第 ${i} 发寻找入口遭遇阻断，强行接力...`);
                await sleep(500);
                continue;
            }

            await simulateMouseMove(reportBtn);
            await sleep(300);
            if (!getAutoStatus()) return;
            dispatchRealClick(reportBtn);
            addLog(`📡 已拉响投诉弹窗，等待 15s 耐力扩容探针响应...`);

            const ready = await waitForSkeletonToFade(15000);
            if (!ready) {
                addLog(`<span style="color:orange">⚠ 第 ${i} 发弹窗加载超时，跳过。</span>`);
                forceCloseModal();
                await sleep(500);
                continue;
            }

            const [parentText, childText] = shuffledRoutes[i - 1] || SEAFOOD_TARGETS[0];
            addLog(`💣 第 ${i} 发装填分类：[${parentText} - ${childText}]`);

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
                if (!getAutoStatus()) return;
                dispatchRealClick(parentOption);
                addLog(`📂 大分类已点击，深度等待子选项 1500ms 动画缓冲...`);

                await sleep(1500 + Math.random() * 500);
                if (!getAutoStatus()) return;

                let childOption = null;
                childOption = Array.from(document.querySelectorAll('.report-reason-item-subs-item')).find(el => {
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
                    if (!getAutoStatus()) return;

                    dispatchRealClick(childOption);
                    const innerRadio = childOption.querySelector('input[type="radio"]') || childOption.parentNode.querySelector('input[type="radio"]');
                    if (innerRadio) { innerRadio.checked = true; innerRadio.dispatchEvent(new Event('change', { bubbles: true })); }

                    await sleep(300);
                    const descInput = document.querySelector('.report-layout-body textarea, .report-dialog textarea, textarea');
                    if (descInput) {
                        descInput.value = `该帖含有严重的[${parentText}-${childText}]相关非理性言论，故意捏造抹黑、恶意引战对立，破坏讨论秩序，请予以核实处理。`;
                        descInput.dispatchEvent(new Event('input', { bubbles: true }));
                    }

                    const cooling = 2500 + Math.random() * 1500;
                    addLog(`⏱ 安全散热停滞 ${Math.round(cooling/1000)} 秒，对抗后台时间审计...`);
                    await sleep(cooling);
                    if (!getAutoStatus()) return;

                    const submitBtn = document.querySelector('.report-layout-footer button') ||
                                      Array.from(document.querySelectorAll('.drc-button, button, .submit')).find(el => el.innerText.trim() === '提交');
                    if (submitBtn && !isSubmitting) {
                        await simulateMouseMove(submitBtn);
                        await sleep(300);
                        if (!getAutoStatus()) return;

                        isSubmitting = true;
                        submitBtn.click();
                        addLog(`<span style="color:#00e575">✔ 第 ${i} 发弹药成功爆炸送出！</span>`);
                        await sleep(1500);
                        isSubmitting = false;
                    }
                } else {
                    addLog(`<span style="color:orange">⚠ 第 ${i} 发子选项 [${childText}] 避障寻轨失败，跳过。</span>`);
                }
            } else {
                addLog(`<span style="color:red">✘ 第 ${i} 发一级大类 [${parentText}] 未加载响应</span>`);
            }

            await sleep(1000);
            forceCloseModal();
            await sleep(800);
        }

        if (curTopicId) addFinishedTopic(curTopicId);
        addLog(`🏆 黄金连击流全部倾泻完毕！原路离场撤退...`);
        await sleep(500);
        returnToContainer();
    }

    function returnToContainer() {
        if (window.history.length > 1) {
            window.history.back();
        } else {
            window.location.href = `https://www.douban.com/group/751504/discussion`;
        }
    }

    // 🛠️【全生命周期闭环翻页器】：上锁的同时彻底掏空残留异步参数
    async function navigateToNextPage() {
        if (pageNavigationLock) return;
        pageNavigationLock = true;

        // 🛠️【全生命周期拦截点B】：翻页离场一瞬间，清除所有本地列表判断标记，使并行的异步链条无法借尸还魂
        localStorage.removeItem('db_seafood_harvest_queue');
        localStorage.removeItem('db_seafood_page_harvesting');

        const oldUrl = window.location.href;
        const paginator = document.querySelector('.paginator');

        if (paginator) {
            const nextBtn = paginator.querySelector('.next a') || Array.from(paginator.querySelectorAll('a')).find(el => el.innerText.includes('后页'));
            if (nextBtn) {
                nextBtn.click();

                // 给页面离场 2.5 秒的漫长等待。在此期间，锁一直挂着，拒绝处理任何误触
                await sleep(2500);
                if (getAutoStatus() && window.location.href === oldUrl) {
                    executeHardPageJump();
                } else {
                    pageNavigationLock = false;
                }
                return;
            }
        }
        executeHardPageJump();
    }

    function executeHardPageJump() {
        const url = new URL(window.location.href);
        let start = parseInt(url.searchParams.get('start') || '0', 10);
        start += 50;
        url.searchParams.set('start', start);
        addLog(`🛠️ 激活单路硬跳转：开赴第 ${Math.floor(start/50) + 1} 页...`);

        window.location.href = url.toString();
    }

    const initRadar = () => {
        if (document.readyState === 'complete' || document.readyState === 'interactive') {
            runDispatcher();
        } else {
            window.addEventListener('DOMContentLoaded', runDispatcher);
        }
    };

    initRadar();
})();