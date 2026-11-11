// ==UserScript==
// @name         云初令百度自动循环 v8
// @namespace    https://tampermonkey.net/
// @version      8.0
// @description  跨网站保存状态，单标签页自动搜索
// @match        https://4mf8ajcmu9yrz.doubao.link/*
// @match        https://www.baidu.com/*
// @match        https://m.baidu.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    const HOME =
        'https://4mf8ajcmu9yrz.doubao.link/app/app_17hnmgd98hr';

    const KEYWORDS = [
        '虞书欣',
        '云初令',
        '云初'
    ];

    const WAIT_TIME = 5000;
    const STATE_KEY = 'baidu_loop_v8_state';

    const isHome =
        location.hostname === '4mf8ajcmu9yrz.doubao.link';

    const isBaidu =
        location.hostname === 'www.baidu.com' ||
        location.hostname === 'm.baidu.com';

    const sleep = ms =>
        new Promise(resolve => setTimeout(resolve, ms));

    // 检查 Stay 是否支持 GM API
    if (
        typeof GM_getValue !== 'function' ||
        typeof GM_setValue !== 'function' ||
        typeof GM_deleteValue !== 'function'
    ) {
        alert('Stay 不支持所需的 GM 存储 API');
        return;
    }

    function getState() {
        return GM_getValue(STATE_KEY, {
            running: false,
            index: 0,
            phase: 'home'
        });
    }

    function saveState(state) {
        GM_setValue(STATE_KEY, state);
    }

    function stop() {
        GM_deleteValue(STATE_KEY);

        if (!isHome) {
            location.replace(HOME);
        } else {
            location.reload();
        }
    }

    function createPanel() {
        const panel = document.createElement('div');

        Object.assign(panel.style, {
            position: 'fixed',
            top: '100px',
            right: '10px',
            zIndex: '2147483647',
            background: '#111',
            color: '#00ff88',
            padding: '12px',
            borderRadius: '12px',
            fontSize: '14px',
            textAlign: 'center',
            boxShadow: '0 4px 15px #0004'
        });

        const label = document.createElement('div');
        label.style.marginBottom = '8px';

        const button = document.createElement('button');

        Object.assign(button.style, {
            background: '#d32f2f',
            color: '#fff',
            border: 'none',
            borderRadius: '8px',
            padding: '8px 16px',
            fontSize: '14px'
        });

        panel.appendChild(label);
        panel.appendChild(button);
        document.body.appendChild(panel);

        return { label, button };
    }

    function search(index) {
        const keyword = KEYWORDS[index % KEYWORDS.length];

        saveState({
            running: true,
            index,
            phase: 'baidu'
        });

        const url = new URL('https://www.baidu.com/s');
        url.searchParams.set('wd', keyword);

        location.replace(url.href);
    }

    async function main() {
        const state = getState();
        const { label, button } = createPanel();

        button.onclick = stop;

        // 原始豆包页面
        if (isHome) {
            if (!state.running) {
                label.textContent = '百度自动循环 v8';
                button.textContent = '开始循环';

                button.onclick = () => {
                    search(0);
                };

                return;
            }

            label.textContent =
                `准备搜索：${KEYWORDS[state.index % 3]}`;

            button.textContent = '停止循环';

            await sleep(800);

            if (!getState().running) return;

            search(state.index);
            return;
        }

        // 百度页面
        if (isBaidu && state.running) {
            const keyword =
                KEYWORDS[state.index % KEYWORDS.length];

            label.textContent = `正在浏览：${keyword}`;
            button.textContent = '停止循环';

            // 避免重复处理同一次搜索
            if (state.phase !== 'baidu') {
                label.textContent = '状态异常，请停止后重试';
                return;
            }

            let remaining = WAIT_TIME / 1000;

            const countdown = setInterval(() => {
                remaining--;

                label.textContent =
                    `${keyword}：${Math.max(0, remaining)}秒`;

                if (remaining <= 0) {
                    clearInterval(countdown);
                }
            }, 1000);

            await sleep(WAIT_TIME);

            if (!getState().running) return;

            saveState({
                running: true,
                index: state.index + 1,
                phase: 'home'
            });

            location.replace(HOME);
        }
    }

    main().catch(error => {
        console.error('[Baidu Loop v8]', error);
        alert('脚本发生错误：' + error.message);
    });

})();
