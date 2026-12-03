// ==UserScript==
// @name         百度自动循环 v9.6.1
// @namespace    https://tampermonkey.net/
// @version      9.6.1
// @description  Session Lifecycle Fix + Early Injection + 自动逐朵送花
// @match        https://www.baidu.com/*
// @match        https://m.baidu.com/*
// @grant        none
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

    // NEW: 逐朵送花配置
    const FLOWER_SEND_DELAY = 1500;
    const FLOWER_UPDATE_WAIT = 5000;

    const STATE_KEY = 'baidu_loop_v953_session';

    const HOME = `${location.origin}/`;

    if (window.__baiduLoopV953) return;
    window.__baiduLoopV953 = true;

    let stopped = false;

    // ========================================
    // Session State Management
    // ========================================

    function defaultState() {
        return {
            running: false,
            index: 0,
            flowerChecked: false,
            flowerPending: false
        };
    }

    function getState() {
        try {
            const raw = sessionStorage.getItem(STATE_KEY);

            return raw
                ? {
                    ...defaultState(),
                    ...JSON.parse(raw)
                }
                : defaultState();

        } catch (err) {
            console.error(
                '[Session] Read failed:',
                err
            );

            return defaultState();
        }
    }

    function saveState(updates) {
        sessionStorage.setItem(
            STATE_KEY,
            JSON.stringify({
                ...getState(),
                ...updates
            })
        );
    }

    function clearState() {
        sessionStorage.removeItem(STATE_KEY);
    }

    function isRunning() {
        return !stopped && getState().running;
    }

    function start() {
        stopped = false;

        clearState();

        saveState({
            running: true,
            index: 0,
            flowerChecked: false,
            flowerPending: false
        });

        doSearch(0);
    }

    function stop() {
        stopped = true;

        clearState();

        location.replace(HOME);
    }

    // ========================================
    // Page Context
    // ========================================

    function isBaiduHomePage() {
        return (
            location.pathname === '/' ||
            location.pathname === '/index.html'
        );
    }

    function getCurrentKeyword() {
        const params = new URLSearchParams(
            location.search
        );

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

        panel.id = 'baidu-loop-v953-panel';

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

        const continueButton =
            document.createElement('button');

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

        const button =
            document.createElement('button');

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
            panel,
            label,
            button,
            continueButton
        };
    }

    function showIdlePanel(ui) {
        const {
            label,
            button,
            continueButton
        } = ui;

        label.textContent =
            '百度自动循环 v9.6.1';

        continueButton.style.display = 'none';

        button.textContent = '开始循环';
        button.style.background = '#1976d2';
        button.onclick = start;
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
                if (!isRunning()) {
                    finish(null);
                    return;
                }

                try {
                    const result = check();

                    if (result) {
                        finish(result);
                    }
                } catch (err) {
                    console.warn(
                        '[Baidu Loop]',
                        err
                    );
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
                const text =
                    (el.innerText || '').trim();

                return /^为\s*Ta\s*送花$/i.test(text);
            })
            .filter(el => {
                const rect =
                    el.getBoundingClientRect();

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

            const text =
                (el.innerText || '').trim();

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
    // NEW: Single Flower Button Detection
    // ========================================

    function findSendAgainButton() {
        const elements = [
            ...document.querySelectorAll(
                'button, a, [role="button"], span, div'
            )
        ];

        return elements
            .filter(el => {
                const text = (el.innerText || '')
                    .replace(/\s+/g, '')
                    .trim();

                return /^还可送\d+朵[，,]?点击再送$/
                    .test(text);
            })
            .filter(el => {
                const rect =
                    el.getBoundingClientRect();

                return (
                    isVisible(el) &&
                    rect.width < 400 &&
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

    function getRemainingFlowers(element) {
        if (!element) return null;

        const text = (element.innerText || '')
            .replace(/\s+/g, '');

        const match = text.match(
            /还可送(\d+)朵/
        );

        return match
            ? Number(match[1])
            : null;
    }

    function isFlowerButtonDisabled(element) {
        if (!element) return true;

        let current = element;

        // 同时检查按钮本身及其父元素
        for (
            let i = 0;
            current && i < 4;
            i++, current = current.parentElement
        ) {
            if (
                current.disabled ||
                current.hasAttribute('disabled') ||
                current.getAttribute('aria-disabled') === 'true' ||
                /disabled/i.test(
                    current.getAttribute('class') || ''
                )
            ) {
                return true;
            }

            const style = getComputedStyle(current);

            if (
                style.pointerEvents === 'none' ||
                style.cursor === 'not-allowed'
            ) {
                return true;
            }
        }

        return false;
    }

    function isFlowerSendingFinished() {
        const candidates = [
            ...document.querySelectorAll(
                'button, a, [role="button"], span, div'
            )
        ];

        return candidates.some(el => {
            if (!isVisible(el)) return false;

            const text = (el.innerText || '')
                .replace(/\s+/g, '');

            return /^(已送完|今日已送完|今日送花已完成|今日花朵已送完|还可送0朵[，,]?点击再送)$/
                .test(text);
        });
    }

    function isFlowerVerificationRequired() {
        const text =
            document.body?.innerText || '';

        return (
            /请完成安全验证|请输入验证码|请拖动滑块|请完成验证/
                .test(text) ||
            /captcha|verify/i.test(location.pathname)
        );
    }

    // ========================================
    // NEW: Flower Status Polling
    // ========================================

    async function waitForFlowerCondition(
        check,
        timeout
    ) {
        const deadline =
            Date.now() + timeout;

        while (
            isRunning() &&
            Date.now() < deadline
        ) {
            if (isFlowerVerificationRequired()) {
                stop();
                return null;
            }

            try {
                const result = check();

                if (result) {
                    return result;
                }

            } catch (err) {
                console.warn(
                    '[Flower]',
                    err
                );
            }

            await new Promise(resolve =>
                setTimeout(resolve, 250)
            );
        }

        return null;
    }

    // ========================================
    // Navigation
    // ========================================

    function doSearch(index) {
        if (stopped) return;

        saveState({
            running: true,
            index,
            flowerPending: false
        });

        const keyword =
            KEYWORDS[index % KEYWORDS.length];

        const url = new URL(
            '/s',
            location.origin
        );

        url.searchParams.set('wd', keyword);

        location.replace(url.href);
    }

    // ========================================
    // Countdown
    // ========================================

    function runCountdown(label, keyword) {
        return new Promise(resolve => {
            const endTime =
                Date.now() + WAIT_TIME;

            label.textContent =
                `${keyword}：${WAIT_TIME / 1000}秒`;

            const timer = setInterval(() => {
                if (!isRunning()) {
                    clearInterval(timer);
                    resolve();
                    return;
                }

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
    // NEW: Finish Flower Workflow
    // ========================================

    async function finishFlowerWorkflow(
        ui,
        message
    ) {
        if (!isRunning()) return;

        const {
            label,
            continueButton
        } = ui;

        label.textContent = message;

        continueButton.style.display = 'none';

        saveState({
            flowerChecked: true,
            flowerPending: false
        });

        await new Promise(resolve =>
            setTimeout(resolve, 1000)
        );

        if (!isRunning()) return;

        const state = getState();

        doSearch(state.index + 1);
    }

    // ========================================
    // NEW: Send Flowers One by One
    // ========================================

    async function sendRemainingFlowers(ui) {
        const { label } = ui;

        let previousRemaining = Infinity;

        while (isRunning()) {

            const status =
                await waitForFlowerCondition(() => {

                    if (isFlowerSendingFinished()) {
                        return {
                            finished: true
                        };
                    }

                    const button =
                        findSendAgainButton();

                    if (!button) return null;

                    const remaining =
                        getRemainingFlowers(button);

                    if (remaining === 0) {
                        return {
                            finished: true
                        };
                    }

                    if (
                        remaining === null ||
                        remaining >= previousRemaining ||
                        isFlowerButtonDisabled(button)
                    ) {
                        return null;
                    }

                    return {
                        finished: false,
                        button,
                        remaining
                    };

                }, FLOWER_UPDATE_WAIT);

            if (!isRunning()) return;

            if (!status) {
                await finishFlowerWorkflow(
                    ui,
                    '🌹 无可用送花按钮，继续循环'
                );

                return;
            }

            if (status.finished) {
                await finishFlowerWorkflow(
                    ui,
                    '🌹 送花完成，继续循环'
                );

                return;
            }

            label.textContent =
                `🌹 剩余 ${status.remaining} 朵，正在送花`;

            if (isFlowerVerificationRequired()) {
                stop();
                return;
            }

            // 点击前重新获取按钮
            const latestButton =
                findSendAgainButton();

            if (
                !latestButton ||
                isFlowerButtonDisabled(latestButton)
            ) {
                await finishFlowerWorkflow(
                    ui,
                    '🌹 送花按钮不可用，继续循环'
                );

                return;
            }

            const latestRemaining =
                getRemainingFlowers(latestButton);

            if (
                latestRemaining !== status.remaining ||
                latestRemaining <= 0
            ) {
                await finishFlowerWorkflow(
                    ui,
                    '🌹 送花状态已变化，继续循环'
                );

                return;
            }

            previousRemaining =
                latestRemaining;

            clickFlowerButton(latestButton);

            await new Promise(resolve =>
                setTimeout(
                    resolve,
                    FLOWER_SEND_DELAY
                )
            );

            // 下一轮必须确认剩余数量减少，
            // 否则超时退出，不重复提交。
        }
    }

    // ========================================
    // Flower Workflow (UPDATED)
    // ========================================

    async function handleFlowerCheck(ui) {
        const { label } = ui;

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

        if (!isRunning()) return;

        if (!flowerButton) {
            await finishFlowerWorkflow(
                ui,
                '🌹 未找到送花入口，继续循环'
            );

            return;
        }

        label.textContent =
            '🌹 等待送花按钮就绪...';

        await new Promise(resolve =>
            setTimeout(
                resolve,
                FLOWER_CLICK_DELAY
            )
        );

        if (!isRunning()) return;

        const latestButton = findFlowerButton();

        if (
            !latestButton ||
            isFlowerButtonDisabled(latestButton)
        ) {
            await finishFlowerWorkflow(
                ui,
                '🌹 送花入口不可用，继续循环'
            );

            return;
        }

        if (isFlowerVerificationRequired()) {
            stop();
            return;
        }

        // 保留原来的送花面板打开方式
        clickFlowerButton(latestButton);

        label.textContent =
            '🌹 正在验证送花面板';

        const opened = await waitForCondition(
            isFlowerModalOpen,
            FLOWER_MODAL_WAIT
        );

        if (!isRunning()) return;

        if (isFlowerVerificationRequired()) {
            stop();
            return;
        }

        if (!opened) {
            await finishFlowerWorkflow(
                ui,
                '🌹 未检测到送花面板，继续循环'
            );

            return;
        }

        // NEW: 不再等待人工确认
        label.textContent =
            '🌹 送花面板已打开';

        await sendRemainingFlowers(ui);
    }

    // ========================================
    // Main
    // ========================================

    async function main() {

        // FIX 1:
        // 百度首页始终等待用户主动启动
        if (isBaiduHomePage()) {
            clearState();
        }

        const state = getState();
        const ui = createPanel();

        const {
            label,
            button
        } = ui;

        // 未启动
        if (!state.running) {
            showIdlePanel(ui);
            return;
        }

        // FIX 2:
        // 页面与运行状态不一致时停止，
        // 不再强制恢复搜索导航
        if (!isExpectedSearchPage(state.index)) {
            clearState();
            showIdlePanel(ui);
            return;
        }

        // 运行中
        button.textContent = '停止循环';
        button.onclick = stop;

        const keyword =
            KEYWORDS[state.index % KEYWORDS.length];

        // UPDATED:
        // 如果送花过程中页面刷新，
        // 不重复打开面板，直接结束送花阶段
        if (state.flowerPending) {

            if (isYuShuxinSearchPage()) {
                await finishFlowerWorkflow(
                    ui,
                    '🌹 送花流程已处理，继续循环'
                );

                return;
            }

            saveState({
                flowerChecked: true,
                flowerPending: false
            });
        }

        // 等待搜索结果
        label.textContent =
            `${keyword}：等待搜索结果`;

        const ready = await waitForCondition(
            hasSearchResults,
            MAX_READY_WAIT
        );

        if (!isRunning()) return;

        if (!ready) {
            label.textContent =
                `${keyword}：加载超时，跳过`;

            doSearch(state.index + 1);
            return;
        }

        // 每次启动仅进行一次送花检查
        if (
            state.index === 0 &&
            !state.flowerChecked &&
            isYuShuxinSearchPage()
        ) {
            await handleFlowerCheck(ui);
            return;
        }

        // 正常倒计时
        await runCountdown(label, keyword);

        if (!isRunning()) return;

        doSearch(state.index + 1);
    }

    // ========================================
    // Early Bootstrap
    // ========================================

    onBodyReady(() => {
        main().catch(err => {
            console.error(
                '[Baidu Loop v9.6.1]',
                err
            );
        });
    });

})();