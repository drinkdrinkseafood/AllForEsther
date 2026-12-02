// ==UserScript==
// @name         百度自动循环 v9.3
// @namespace    https://tampermonkey.net/
// @version      9.3
// @description  Early Injection + 搜索结果检测 + 6秒停留 + 15秒超时跳过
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

    // 搜索结果出现后停留6秒
    const WAIT_TIME = 6000;

    // 最多等待搜索结果15秒
    const MAX_READY_WAIT = 15000;

    // 与旧版本兼容的状态键
    const STATE_KEY = 'baidu_loop_v8_state';

    // 防止同一页面重复初始化
    if (window.__baiduLoopInitialized) return;
    window.__baiduLoopInitialized = true;

    // ========================================
    // Early DOM Bootstrap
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

        observer.observe(
            document.documentElement || document,
            {
                childList: true,
                subtree: true
            }
        );
    }

    // ========================================
    // GM Storage
    // ========================================

    if (
        typeof GM_getValue !== 'function' ||
        typeof GM_setValue !== 'function' ||
        typeof GM_deleteValue !== 'function'
    ) {
        console.error('[Baidu Loop] GM API unavailable');
        return;
    }

    function getState() {
        return GM_getValue(STATE_KEY, {
            running: false,
            index: 0
        });
    }

    function saveState(state) {
        GM_setValue(STATE_KEY, state);
    }

    function stop() {
        GM_deleteValue(STATE_KEY);
        location.href = 'https://www.baidu.com/';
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
            fontFamily: 'sans-serif'
        });

        const label = document.createElement('div');
        label.style.marginBottom = '8px';

        const button = document.createElement('button');

        Object.assign(button.style, {
            background: '#d32f2f',
            color: '#fff',
            border: 'none',
            borderRadius: '6px',
            padding: '6px 14px',
            fontSize: '13px',
            cursor: 'pointer'
        });

        panel.appendChild(label);
        panel.appendChild(button);
        document.body.appendChild(panel);

        return { label, button };
    }

    // ========================================
    // Search Readiness Detection
    // ========================================

    function hasSearchResults() {
        const selectors = [
            '#content_left',
            '#results',
            '.result',
            '.c-container',
            '[data-log]'
        ];

        return selectors.some(selector => {
            const elements =
                document.querySelectorAll(selector);

            return Array.from(elements).some(el => {
                const rect = el.getBoundingClientRect();

                return (
                    rect.width > 0 &&
                    rect.height > 0 &&
                    (el.innerText || '').trim().length > 20
                );
            });
        });
    }

    function waitForSearchResults(timeout) {
        return new Promise(resolve => {
            let finished = false;
            let observer = null;
            let timer = null;

            function finish(ready) {
                if (finished) return;
                finished = true;

                observer?.disconnect();
                clearTimeout(timer);

                resolve(ready);
            }

            function check() {
                if (hasSearchResults()) {
                    finish(true);
                }
            }

            observer = new MutationObserver(check);

            observer.observe(
                document.documentElement || document,
                {
                    childList: true,
                    subtree: true
                }
            );

            timer = setTimeout(
                () => finish(false),
                timeout
            );

            check();
        });
    }

    // ========================================
    // Navigation
    // ========================================

    function doSearch(index) {
        const keyword =
            KEYWORDS[index % KEYWORDS.length];

        saveState({
            running: true,
            index
        });

        const url = new URL('https://www.baidu.com/s');
        url.searchParams.set('wd', keyword);

        // 当前标签页跳转
        location.replace(url.href);
    }

    // ========================================
    // Countdown
    // ========================================

    function runCountdown(label, keyword) {
        const endTime = Date.now() + WAIT_TIME;

        return new Promise(resolve => {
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

            label.textContent =
                `${keyword}：${WAIT_TIME / 1000}秒`;
        });
    }

    // ========================================
    // Main
    // ========================================

    async function main() {
        const state = getState();
        const { label, button } = createPanel();

        // 尚未启动
        if (!state.running) {
            label.textContent = '百度自动循环 v9.3';
            button.textContent = '开始循环';
            button.style.background = '#1976d2';

            button.onclick = () => doSearch(0);
            return;
        }

        // 正在运行
        button.textContent = '停止循环';
        button.onclick = stop;

        const keyword =
            KEYWORDS[state.index % KEYWORDS.length];

        label.textContent =
            `${keyword}：等待搜索结果...`;

        // 等待搜索结果，最多15秒
        const ready =
            await waitForSearchResults(MAX_READY_WAIT);

        if (!getState().running) return;

        // 超时后自动跳过
        if (!ready) {
            label.textContent =
                `${keyword}：加载超时，跳过`;

            doSearch(state.index + 1);
            return;
        }

        // 搜索结果出现后开始6秒倒计时
        label.textContent =
            `${keyword}：搜索结果已出现`;

        await runCountdown(label, keyword);

        if (!getState().running) return;

        // 进入下一个关键词
        doSearch(state.index + 1);
    }

    // ========================================
    // Early Bootstrap
    // ========================================

    onBodyReady(() => {
        main().catch(err => {
            console.error(
                '[Baidu Loop v9.3]',
                err
            );
        });
    });

})();