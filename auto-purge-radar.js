// ==UserScript==
// @name         Octopus 海鲜黄金雷达（乐子组受死吧 杀杀杀）
// @namespace    http://tampermonkey.net/
// @version      1.7.50
// @description  核心投诉与点击 100% 原版未动。重写翻页机制为【官方分页超链接锚定算法】，彻底根治因异步双击导致累加过载、从而精准多跳一页的 Bug。
// @author       海鲜
// @match        *://www.douban.com/group/751504/discussion*
// @match        *://www.douban.com/group/topic/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function() {
    'use strict';

    // 🔬 【核心黑称词库】—— 包含即锁死，一个不放过
    const BLACK_WORDS = ["🐟", "鱼", "小踩鱼", "踩鱼", "ooo全球普通人", "🐊", "鳄鱼", "鳄"];

    // 🛡️ 【白名单豁免词库】—— 遇到这些词直接放行，绝不误伤
    const WHITE_WORDS = ["鲈鱼", "🐟正", "煮鱼", "鱼少", "鱼烧", "注水鱼", "注水🐟", "🐟烧", "内鱼", "内🐟", "鲨鱼哥哥"];

    // 🎯 【小组讨论区专属黄金弹药库】—— 100%原封不动复刻原版黄金压制分类
    const SEAFOOD_TARGETS = [
        ["饭圈乱象", "引战"], ["饭圈乱象", "造谣"],
        ["网络暴力", "谩骂"], ["网络暴力", "煽动"],
        ["辱骂攻击", "人身攻击"], ["辱骂攻击", "侮辱谩骂"], ["色情低俗", "低俗内容"], ["色情低俗", "色情导流"]
    ];

    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    let panel, statusText, logArea;
    let isSubmitting = false;
    let mouseX = 0, mouseY = 0;
    let globalDispatcherLock = false;
    let pageNavigationLock = false;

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
        header.innerHTML = `<span style="font-weight:bold;color:#ff4d4d;font-size:11.5px;">🐙 海鲜黄金雷达 v1.7.50</span>`;

        const actionBtn = document.createElement('button');
        actionBtn.innerText = getAutoStatus() ? '⏹ 停止雷达' : '🐟 开启雷达';
        actionBtn.style.cssText = `padding:4px 10px;border:none;border-radius:20px;color:#fff;cursor:pointer;font-weight:600;font-size:11px;flex-shrink:0;`;
        actionBtn.style.backgroundColor = getAutoStatus() ? '#d90429' : '#00b4d8';
        actionBtn.onclick = () => {
            if (getAutoStatus()) {
                setAutoStatus('false');
                actionBtn.innerText = '🐟 开启雷达';
                actionBtn.style.backgroundColor = '#00b4d8';
                addLog('🚨 雷达已强行关闭');
                localStorage.removeItem('db_seafood_harvest_queue');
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

        logArea = document.createElement('div');
        logArea.style.cssText = `height:180px;background:rgba(0,0,0,0.4);border-radius:6px;padding:8px;overflow-y:auto;font-size:11px;line-height:1.4;color:#cbd5e1;`;
        panel.appendChild(logArea);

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
            await handleListPage();
        } else if (isTopic) {
            await handleTopicPage();
        }

        globalDispatcherLock = false;
    }

    async function forceNavigateToTarget(targetId, urlText) {
        localStorage.setItem('db_seafood_last_mother_port', window.location.href);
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
        const rowsCheck = document.querySelectorAll('table.olt tr');
        if (rowsCheck.length < 5) {
            statusText.innerText = '海域洋流不稳定，正在等候数据面板渲染定型...';
            await sleep(1000);
            globalDispatcherLock = false;
            runDispatcher();
            return;
        }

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

            // 实机检查是否还有残留红靶子
            let actualRemainingTargets = 0;
            const liveRows = document.querySelectorAll('table.olt tr');
            for (let row of liveRows) {
                const link = row.querySelector('td.title a');
                if (!link) continue;
                const href = link.getAttribute('href') || "";
                const topicId = href.match(/\/topic\/(\d+)/)?.[1] || href;
                if (finishedList.includes(topicId)) continue;
                const titleText = link.getAttribute('title') || link.innerText || "";
                const hitWord = BLACK_WORDS.find(word => titleText.includes(word));
                if (hitWord) {
                    const hitWhite = WHITE_WORDS.find(whiteWord => titleText.includes(whiteWord));
                    if (!hitWhite) actualRemainingTargets++;
                }
            }

            if (actualRemainingTargets > 0) {
                addLog(`⚠ 触发异步截停锁：页面尚存 ${actualRemainingTargets} 个靶点，强行校准，拦截换页...`);
                localStorage.removeItem('db_seafood_page_harvesting');
                await sleep(500);
                globalDispatcherLock = false;
                runDispatcher();
                return;
            }

            localStorage.removeItem('db_seafood_page_harvesting');
            addLog('🏆 本页目标已全数收割！自动开赴下一页...');
            await sleep(500);
            if (getAutoStatus()) navigateToNextPage();
            return;
        }

        statusText.innerText = '抵达新海域，正在检索当前页全部黑称词库...';
        await sleep(1500);

        const rows = document.querySelectorAll('table.olt tr');
        let freshlyBuiltQueue = [];

        for (let row of rows) {
            const linkEl = row.querySelector('td.title a');
            if (!linkEl) continue;

            const href = linkEl.getAttribute('href') || "";
            const topicId = href.match(/\/topic\/(\d+)/)?.[1] || href;

            if (finishedList.includes(topicId)) continue;

            const titleText = linkEl.getAttribute('title') || linkEl.innerText || "";
            const titleHtml = linkEl.innerHTML || "";

            const hitWord = BLACK_WORDS.find(word => titleText.includes(word) || titleHtml.includes(word));

            let isWhitelisted = false;
            if (hitWord) {
                const hitWhite = WHITE_WORDS.find(whiteWord => titleText.includes(whiteWord) || titleHtml.includes(whiteWord));
                if (hitWhite) {
                    isWhitelisted = true;
                }
            }

            if (hitWord && !isWhitelisted) {
                row.style.outline = '3px solid #ff4d4d';
                row.style.background = 'rgba(255,77,77,0.06)';
                linkEl.style.color = '#ff4d4d';
                linkEl.style.fontWeight = 'bold';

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
            await sleep(500);
            if (getAutoStatus()) navigateToNextPage();
        }
    }

    // 🏛️ 2. 详情区
    async function handleTopicPage() {
        const curTopicId = window.location.href.match(/\/topic\/(\d+)/)?.[1];
        statusText.innerHTML = `<span style="color:#ff4d4d">☠️ 锁定目标！黄金三连击流正在无条件释放开火...</span>`;
        addLog(`🔥 铁血降临，不设人工审判，直接唤醒黄金异步连射内核...`);
        await sleep(1000);
        execute178TripleFlow(curTopicId);
    }

    async function execute178TripleFlow(curTopicId) {
        let shuffledRoutes = [...SEAFOOD_TARGETS].sort(() => 0.5 - Math.random());

        for (let i = 1; i <= 3; i++) {
            if (!getAutoStatus()) return;
            statusText.innerHTML = `🚀 <b style="color:#ff4d4d">黄金内核：第 ${i} / 3 发连续开火中...</b>`;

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
        addLog(`🏆 黄金连击流全部倾泻完毕！强砸母港物理重定向离场...`);
        await sleep(400);
        returnToContainer();
    }

    function returnToContainer() {
        const lastMotherPort = localStorage.getItem('db_seafood_last_mother_port');
        const fallbackUrl = "https://www.douban.com/group/751504/discussion";
        const targetDestination = lastMotherPort || fallbackUrl;
        window.location.replace(targetDestination);
    }

    // 🛠️【完全重写：官方分页超链接精确锁】：彻底根除累加步长过载导致的跳页问题
    async function navigateToNextPage() {
        if (pageNavigationLock) return;
        pageNavigationLock = true;

        localStorage.removeItem('db_seafood_harvest_queue');
        localStorage.removeItem('db_seafood_page_harvesting');

        // 🏹 现地捕获小组底部的官方超链接按钮
        const paginator = document.querySelector('.paginator');
        if (paginator) {
            // 精准抓取指向下一大区的官方 "后页 >" 节点链接
            const nextLinkEl = paginator.querySelector('.next a') || Array.from(paginator.querySelectorAll('a')).find(el => el.innerText.includes('后页'));
            const nextHref = nextLinkEl ? nextLinkEl.getAttribute('href') : null;

            if (nextHref) {
                addLog(`🚀 精准对齐官方分页：正在全速开赴下一合规海域...`);
                pageNavigationLock = false; // 解锁
                window.location.replace(nextHref); // 🔒 无论并发触发多少次，强砸的都是官方写死的唯一正确第2页网址！
                return;
            }
        }

        // 🗺️ 兜底算法（仅在完全找不到分页器时进行安全的数学降级计算）
        const url = new URL(window.location.href);
        let start = parseInt(url.searchParams.get('start') || '0', 10);
        start += 50;
        url.searchParams.set('start', start);

        addLog(`🚀 降维步进强跳：正在换赴第 ${Math.floor(start/50) + 1} 页...`);
        pageNavigationLock = false;
        window.location.replace(url.toString());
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