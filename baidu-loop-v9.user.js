// ==UserScript==
// @name         百度自动循环 v9.5.2
// @namespace    https://tampermonkey.net/
// @version      9.5.2
// @description  Early Injection + 搜索循环 + 首次送花检查 + 异常状态恢复
// @match        https://www.baidu.com/*
// @match        https://m.baidu.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @run-at       document-start
// ==/UserScript==

(function () {
    'use strict';

    // ========================================
    // Configuration
    // ========================================

    const KEYWORDS = [
        '虞书欣',
        '云初令',
        '云初'
    ];

    const WAIT_TIME = 6000;
    const MAX_READY_WAIT = 15000;

    const FLOWER_WAIT = 12000;
    const FLOWER_CLICK_DELAY = 1500;
    const FLOWER_MODAL_WAIT = 5000;

    // 保持与旧版本兼容
    const STATE_KEY = 'baidu_loop_v8_state';

    const HOME = 'https://www.baidu.com/';

    // 防止同一页面重复初始化
    if (window.__baiduLoopV952) return;
    window.__baiduLoopV952 = true;

    // ========================================
    // GM Storage
    // ========================================

    function getState() {
        return GM_getValue(STATE_KEY, {
            running: false,
            index: 0,
            flowerChecked: false,
            flowerPending: false
        });
    }

    function saveState(updates) {
        GM_setValue(STATE_KEY, {
            ...getState(),
            ...updates
        });
    }

    function start() {
        GM_setValue(STATE_KEY, {
            running: true,
            index: 0,
            flowerChecked: false,
            flowerPending: false
        });

        doSearch(0);
    }

    function stop() {
        GM_deleteValue(STATE_KEY);

        location.replace(HOME);
    }

    // ========================================
    // Page Context
    // ========================================

    function getCurrentKeyword() {
        const params = new URLSearchParams(location.search);

        return (
            params.get('wd') ||
            params.get('word') ||
            ''
        );
    }

    function isSearchPage() {
        return (
            location.pathname === '/s' &&
            getCurrentKeyword() !== ''
        );
    }

    function isYuShuxinSearchPage() {
        return (
            isSearchPage() &&
            getCurrentKeyword() === '虞书欣'
        );
    }

    function isExpectedSearchPage(index) {
        const expected =
            KEYWORDS[index % KEYWORDS.length];

        return (
            isSearchPage() &&
            getCurrentKeyword() === expected
        );
    }

    // ========================================
    // Early DOM Initialization
    // ========================================

    function onBodyReady(callback) {
        if (document.body) {
            callback();
            return;
        }

        const observer = new MutationObserver(() => {
            if (!document.body) return;

            observer.disconnect();
            callback();
        });

        observer.observe(document, {
            childList: true,
            subtree: true
        });
    }

    // ========================================
    // UI
    // ========================================

    function createPanel() {
        const panel = document.createElement('div');

        Object.assign(panel.style, {
            position: 'fixed',
            top: '100px',
            right: '15px',
            zIndex: '2147483647',
            background: '#1a1a1a',
            color: '#00ff88',
            padding: '12px 16px',
            borderRadius: '10px',
            fontSize: '14px',
            textAlign: 'center',
            boxShadow: '0 4px 15px rgba(0,0,0,0.4)',
            fontFamily: 'sans-serif',
            maxWidth: '220px'
        });

        const label = document.createElement('div');
        label.style.marginBottom = '8px';

        const continueButton = document.createElement('button');

        continueButton.textContent =
            '已处理 / 跳过，继续';

        Object.assign(continueButton.style, {
            display: 'none',
            background: '#1976d2',
            color: '#fff',
            border: 'none',
            borderRadius: '6px',
            padding: '8px 12px',
            marginBottom: '8px',
            fontSize: '13px'
        });

        const button = document.createElement('button');

        Object.assign(button.style, {
            background: '#d32f2f',
            color: '#fff',
            border: 'none',
            borderRadius: '6px',
            padding: '8px 14px',
            fontSize: '13px'
        });

        panel.append(
            label,
            continueButton,
            button
        );

        document.body.appendChild(panel);

        return {
            label,
            button,
            continueButton
        };
    }

    // ========================================
    // DOM Utilities
    // ========================================

    function isVisible(el) {
        if (!el) return false;

        const rect = el.getBoundingClientRect();

        return (
            rect.width > 0 &&
            rect.height > 0 &&
            getComputedStyle(el).visibility !== 'hidden'
        );
    }

    function waitForCondition(check, timeout) {
        return new Promise(resolve => {
            let finished = false;
            let observer;
            let timer;

            function finish(result) {
                if (finished) return;

                finished = true;

                observer?.disconnect();
                clearTimeout(timer);

                resolve(result);
            }

            function inspect() {
                try {
                    const result = check();

                    if (result) {
                        finish(result);
                    }
                } catch (err) {
                    console.warn('[Baidu Loop]', err);
                }
            }

            observer = new MutationObserver(inspect);

            observer.observe(
                document.documentElement,
                {
                    childList: true,
                    subtree: true,
                    characterData: true
                }
            );

            timer = setTimeout(
                () => finish(null),
                timeout
            );

            inspect();
        });
    }

    // ========================================
    // Search Result Detection
    // ========================================

    function hasSearchResults() {
        const selectors = [
            '#content_left',
            '#results',
            '.result',
            '.c-container',
            '[data-log]'
        ];

        return selectors.some(selector =>
            [...document.querySelectorAll(selector)]
                .some(el =>
                    isVisible(el) &&
                    (el.innerText || '').trim().length > 20
                )
        );
    }

    // ========================================
    // Flower Button Detection
    // ========================================

    function findFlowerButton() {
        const elements = [
            ...document.querySelectorAll(
                'button, a, [role="button"], span, div'
            )
        ];

        return elements
            .filter(el => {
                const text = (el.innerText || '').trim();

                return /^为\s*Ta\s*送花$/i.test(text);
            })
            .filter(el => {
                const rect = el.getBoundingClientRect();

                return (
                    isVisible(el) &&
                    rect.width < 180 &&
                    rect.height < 120
                );
            })
            .sort((a, b) => {
                const ra = a.getBoundingClientRect();
                const rb = b.getBoundingClientRect();

                return (
                    ra.width * ra.height -
                    rb.width * rb.height
                );
            })[0] || null;
    }

    function clickFlowerButton(element) {
        const rect = element.getBoundingClientRect();

        const options = {
            bubbles: true,
            cancelable: true,
            view: window,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2
        };

        for (const type of [
            'mousedown',
            'mouseup',
            'click'
        ]) {
            element.dispatchEvent(
                new MouseEvent(type, options)
            );
        }
    }

    // ========================================
    // Flower Modal Verification
    // ========================================

    function isFlowerModalOpen() {
        const candidates = [
            ...document.querySelectorAll(
                'div, section, article, [role="dialog"]'
            )
        ];

        return candidates.some(el => {
            if (!isVisible(el)) return false;

            const text = (el.innerText || '').trim();

            return (
                text.includes('累计送花') &&
                (
                    text.includes('批量送花') ||
                    text.includes('领取更多朵')
                )
            );
        });
    }

    // ========================================
    // Navigation
    // ========================================

    function doSearch(index) {
        saveState({
            running: true,
            index,
            flowerPending: false
        });

        const keyword =
            KEYWORDS[index % KEYWORDS.length];

        const url = new URL('https://www.baidu.com/s');

        url.searchParams.set('wd', keyword);

        // 同标签页跳转，避免 Safari 弹窗
        location.replace(url.href);
    }

    // ========================================
    // Countdown
    // ========================================

    function runCountdown(label, keyword) {
        return new Promise(resolve => {
            const endTime = Date.now() + WAIT_TIME;

            label.textContent = `${keyword}：6秒`;

            const timer = setInterval(() => {
                const remaining = Math.max(
                    0,
                    Math.ceil(
                        (endTime - Date.now()) / 1000
                    )
                );

                label.textContent =
                    `${keyword}：${remaining}秒`;

                if (remaining <= 0) {
                    clearInterval(timer);
                    resolve();
                }
            }, 200);
        });
    }

    // ========================================
    // Flower Confirmation
    // ========================================

    function showFlowerConfirmation(ui, message) {
        const {
            label,
            continueButton
        } = ui;

        label.textContent = message;

        continueButton.style.display = 'block';

        continueButton.onclick = () => {
            saveState({
                flowerChecked: true,
                flowerPending: false
            });

            doSearch(1);
        };
    }

    // ========================================
    // Flower Workflow
    // ========================================

    async function handleFlowerCheck(ui) {
        const { label } = ui;

        // 先保存状态，避免页面刷新后重复点击
        saveState({
            flowerChecked: true,
            flowerPending: true
        });

        label.textContent =
            '🌹 正在寻找送花入口';

        const flowerButton = await waitForCondition(
            findFlowerButton,
            FLOWER_WAIT
        );

        if (!getState().running) return;

        if (!flowerButton) {
            showFlowerConfirmation(
                ui,
                '⚠️ 未找到送花入口'
            );
            return;
        }

        // 等待动态组件初始化
        label.textContent =
            '🌹 等待送花按钮就绪...';

        await new Promise(resolve =>
            setTimeout(
                resolve,
                FLOWER_CLICK_DELAY
            )
        );

        if (!getState().running) return;

        // 重新查找 DOM，避免使用旧元素
        const latestButton = findFlowerButton();

        if (!latestButton) {
            showFlowerConfirmation(
                ui,
                '⚠️ 送花按钮已消失，请手动打开'
            );
            return;
        }

        clickFlowerButton(latestButton);

        label.textContent =
            '🌹 正在验证送花面板';

        const opened = await waitForCondition(
            isFlowerModalOpen,
            FLOWER_MODAL_WAIT
        );

        if (!getState().running) return;

        if (opened) {
            showFlowerConfirmation(
                ui,
                '🌹 送花面板已打开，请完成送花'
            );
        } else {
            showFlowerConfirmation(
                ui,
                '⚠️ 未检测到送花面板，可手动打开'
            );
        }
    }

    // ========================================
    // Main
    // ========================================

    async function main() {
        const state = getState();
        const ui = createPanel();

        const {
            label,
            button
        } = ui;

        // 尚未启动
        if (!state.running) {
            label.textContent =
                '百度自动循环 v9.5.2';

            button.textContent = '开始循环';
            button.style.background = '#1976d2';

            button.onclick = start;
            return;
        }

        // 运行中
        button.textContent = '停止循环';
        button.onclick = stop;

        const keyword =
            KEYWORDS[state.index % KEYWORDS.length];

        // ====================================
        // FIX 1: Pending State Recovery
        // ====================================

        if (state.flowerPending) {

            // 只有虞书欣搜索页才能继续等待送花
            if (isYuShuxinSearchPage()) {
                showFlowerConfirmation(
                    ui,
                    '🌹 送花检查未完成，请确认或跳过'
                );
                return;
            }

            // 已经离开正确页面，自动结束送花检查
            saveState({
                flowerChecked: true,
                flowerPending: false
            });

            label.textContent =
                '🌹 已离开送花页面，恢复循环';

            doSearch(state.index + 1);
            return;
        }

        // ====================================
        // FIX 2: Unexpected Page Recovery
        // ====================================

        if (!isExpectedSearchPage(state.index)) {
            label.textContent =
                `页面不匹配，正在恢复：${keyword}`;

            doSearch(state.index);
            return;
        }

        // ====================================
        // Normal Search Flow
        // ====================================

        label.textContent =
            `${keyword}：等待搜索结果`;

        const ready = await waitForCondition(
            hasSearchResults,
            MAX_READY_WAIT
        );

        if (!getState().running) return;

        if (!ready) {
            label.textContent =
                `${keyword}：加载超时，跳过`;

            doSearch(state.index + 1);
            return;
        }

        // 每次启动只检查一次送花
        if (
            state.index === 0 &&
            !state.flowerChecked
        ) {
            await handleFlowerCheck(ui);
            return;
        }

        // 正常循环
        await runCountdown(label, keyword);

        if (!getState().running) return;

        doSearch(state.index + 1);
    }

    // ========================================
    // Early Bootstrap
    // ========================================

    onBodyReady(() => {
        main().catch(err => {
            console.error(
                '[Baidu Loop v9.5.2]',
                err
            );
        });
    });

})();