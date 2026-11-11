(function () {
    'use strict';

    const KEYWORDS = [
        '虞书欣',
        '云初令',
        '云初'
    ];

    const WAIT_TIME = 5000;
    const STATE_KEY = 'baidu_loop_v8_state';

    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

    if (
        typeof GM_getValue !== 'function' ||
        typeof GM_setValue !== 'function' ||
        typeof GM_deleteValue !== 'function'
    ) {
        alert('环境不支持所需的 GM 存储 API');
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

    function doSearch(index) {
        const keyword = KEYWORDS[index % KEYWORDS.length];
        saveState({
            running: true,
            index: index
        });
        const url = new URL('https://www.baidu.com/s');
        url.searchParams.set('wd', keyword);
        location.replace(url.href);
    }

    async function main() {
        const state = getState();
        const { label, button } = createPanel();

        // 未启动状态（在百度主页或搜索页）
        if (!state.running) {
            label.textContent = '百度自动循环 v8 (自闭环版)';
            button.textContent = '开始循环';
            button.style.background = '#1976d2';
            button.onclick = () => doSearch(0);
            return;
        }

        // 运行中状态
        button.textContent = '停止循环';
        button.onclick = stop;

        const currentKeyword = KEYWORDS[state.index % KEYWORDS.length];
        let remaining = WAIT_TIME / 1000;
        label.textContent = `${currentKeyword}：${remaining}秒`;

        const countdown = setInterval(() => {
            remaining--;
            label.textContent = `${currentKeyword}：${Math.max(0, remaining)}秒`;
            if (remaining <= 0) clearInterval(countdown);
        }, 1000);

        await sleep(WAIT_TIME);

        if (!getState().running) return;

        // 直接进入下一个词，原地在百度跳转
        doSearch(state.index + 1);
    }

    main().catch(err => {
        console.error('[Baidu Loop]', err);
    });
})();
