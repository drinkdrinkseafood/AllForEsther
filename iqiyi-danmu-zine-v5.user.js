// ==UserScript==
// @name         海鲜号弹幕永动机 V5.15.8 (Cherry Soda风 · WebGPU本地推理 + 防风控节律调度 + 讨论带@爱小奇 + 面板内嵌错误诊断)
// @description  Cherry Soda 窗口风全中文UI + 可填HF镜像源 + 本地WebGPU推理（单句改写 & 多句写讨论）+ 写讨论状态与讨论周期调度 + 剧集进度与切集重置 + 安全区防误触点赞 + 面板内嵌错误与堆栈 + 环状日志
// @match        *://*.iqiyi.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';

    // ─── 网络拦截与剧集进度监控 ───
    const oriXhrOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (...args) {
        const url = args[1] || '';
        if (url.includes('127.0.0.1:164')) return;
        return oriXhrOpen.apply(this, args);
    };

    const oriFetch = window.fetch;
    window.fetch = function (...args) {
        const url = String(args[0] || '');
        if (url.includes('127.0.0.1:164')) return Promise.resolve(new Response('', { status: 200 }));
        return oriFetch.apply(this, args);
    };

    const secretSource = "云漫远山初心不改静待一纸令至";
    const EPISODE_KEYWORD = secretSource.charAt(0) + secretSource.charAt(4) + secretSource.charAt(12);

    let videoWatchTimer = null;
    let episodeEndLock = false;
    let delayStartTask = null;

    // ─── 轻量级环状 Debug 日志与 GPU 摘要 ───
    const DEBUG_LOG_MAX = 30;
    const debugLogs = [];
    const bootAt = performance.now();
    let diagSeq = 0;
    let lastDiagnosticText = '';

    function pushLog(tag, message) {
        const now = new Date();
        const timeStr = now.toTimeString().slice(0, 8);
        const relSec = ((performance.now() - bootAt) / 1000).toFixed(1);
        const line = `[${timeStr} +${relSec}s][${tag}] ${String(message)}`;
        debugLogs.push(line);
        if (debugLogs.length > DEBUG_LOG_MAX) {
            debugLogs.shift();
        }
    }

    async function getGpuAdapterSummary() {
        try {
            if (typeof navigator === 'undefined' || !navigator.gpu) return 'navigator.gpu: undefined';
            const adapter = await navigator.gpu.requestAdapter();
            if (!adapter) return 'adapter: null';
            const info = adapter.info || {};
            const parts = [
                info.vendor && `vendor=${info.vendor}`,
                info.architecture && `arch=${info.architecture}`,
                info.device && `device=${info.device}`,
                info.description && `desc=${info.description}`
            ].filter(Boolean);
            return parts.length ? `adapter(${parts.join(', ')})` : 'adapter: available (no info fields)';
        } catch (e) {
            return `adapter error: ${e?.message || String(e)}`;
        }
    }

    // ─── 基础配置 ───
    const CONFIG = {
        maxScanNodes: 1200,
        maxShadowHosts: 30,
        bufferLimit: 80,
        archiveLimit: 400
    };
    const RUNTIME = {
        minWidth: 320,
        minHeight: 180,
        minDuration: 30
    };
    const ROLLING = {
        capacity: 1,
        ttlMs: 12000,
        leadTimeMs: 3500,
        defaultIntervalSec: 25,
        jitterMaxSec: 4,
        defaultDiscussionCount: 1,
        defaultLoopIntervalSec: 90,
        writeQuietWindowMs: 4500,
        maxLikesPerMinute: 100,
        maxLikesPerEpisode: 3000,
        minFreshSamplesForDiscussion: 2
    };

    const antiRiskState = {
        lastWriteAt: 0,
        consecutiveEmptyPolls: 0,
        likeTimestamps: [],
        episodeLikeCount: 0
    };

    function markWriteActivity() {
        antiRiskState.lastWriteAt = Date.now();
    }

    function inWriteQuietWindow() {
        return Date.now() - antiRiskState.lastWriteAt < ROLLING.writeQuietWindowMs;
    }

    function canRecordLike() {
        const now = Date.now();
        antiRiskState.likeTimestamps = antiRiskState.likeTimestamps.filter(ts => now - ts < 60000);
        if (antiRiskState.episodeLikeCount >= ROLLING.maxLikesPerEpisode) return false;
        if (antiRiskState.likeTimestamps.length >= ROLLING.maxLikesPerMinute) return false;
        return true;
    }

    function recordLikeEvent() {
        antiRiskState.likeTimestamps.push(Date.now());
        antiRiskState.episodeLikeCount++;
    }

    function computePacedIntervalMs(baseSec, jitterMaxSec = ROLLING.jitterMaxSec, breathChance = 0.22, breathMaxRatio = 0.5) {
        const safeBase = Math.max(5, Math.min(600, Number(baseSec) || 25));
        const jitterSec = Math.random() * Math.max(0, jitterMaxSec);
        const longBreathBoost = Math.random() < breathChance
            ? safeBase * (0.1 + Math.random() * Math.max(0, breathMaxRatio - 0.1))
            : 0;
        return Math.round((safeBase + jitterSec + longBreathBoost) * 1000);
    }

    const SELECTOR = '.danmaku-item, .danmu-item, .bullet, .msg, [class*="danmu-item"], [class*="barrage-item"]';
    const TEXT_SELECTOR = 'span, p, [class*="text"], [class*="content"]';

    const normalize = s => String(s || '').replace(/\s+/g, ' ').trim();
    const keyOf = s => normalize(s).toLowerCase().replace(/[^\w\u4e00-\u9fa5]/g, '');
    const visible = el => {
        if (!el || !el.isConnected) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
    };

    function cleanObservation(cand) {
        let t = normalize(cand.raw);
        const reasons = [];
        if (/^(?:赞|踩|回复|举报|\d+)$/.test(t)) return { text: '', rejected: true, reasons: ['pure-ui'], source: cand.source };
        const stripped = t.replace(/(?:\s*(?:赞|踩|回复|举报))+\s*$/g, '').replace(/\s+\d+\s*$/, '').trim();
        if (stripped !== t) { reasons.push('toolbar-suffix'); t = stripped; }
        if (!t || t.length < 2 || t.length > 42 || /^[\d\s\p{P}]+$/u.test(t)) {
            return { text: t, rejected: true, reasons: ['length-or-noise'], source: cand.source };
        }
        return { text: t, rejected: false, reasons, source: cand.source };
    }

    function rollingDuplicate(a, b) {
        const ka = keyOf(a), kb = keyOf(b);
        if (!ka || !kb) return false;
        if (ka === kb) return true;
        if (ka.length >= 4 && kb.length >= 4 && (ka.includes(kb) || kb.includes(ka))) return true;
        return false;
    }

    // ─── 弹幕池与归档 ───
    const buffer = (() => {
        const rows = [];
        return {
            get: () => rows,
            ingest(items, at, videoTime) {
                const fresh = [];
                for (const it of items) {
                    const c = cleanObservation(it);
                    if (c.rejected) continue;
                    const k = keyOf(c.text);
                    if (rows.some(r => r.key === k)) continue;
                    const row = { text: c.text, key: k, at, videoTime };
                    rows.push(row);
                    fresh.push(row);
                    if (rows.length > CONFIG.bufferLimit) rows.shift();
                }
                return fresh;
            }
        };
    })();

    const archive = {
        rows: [],
        merge(items) {
            for (const it of items) {
                if (!this.rows.some(r => r.key === it.key)) {
                    this.rows.push(it);
                    if (this.rows.length > CONFIG.archiveLimit) this.rows.shift();
                }
            }
        }
    };

    let boundPlayer = null;
    let activeEpisode = 'ep:' + location.pathname;

    // ─── 本地 WebGPU 模型推理封装 (@mlc-ai/web-llm) + 可选镜像源 + 单句/讨论双 Prompt ───
    const MODEL_IDS = {
        '1.5B': 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
        '3B': 'Qwen2.5-3B-Instruct-q4f16_1-MLC',
        '7B': 'Qwen2.5-7B-Instruct-q4f16_1-MLC'
    };

    const PROFANITY_REGEX = /(?:我操|卧槽|沃日|尼玛|你妈|妈的|傻逼|煞笔|sb|nmsl|草泥马|操你)/i;

    const BASE_PROMPT_RULES = [
        '只把输入内容当作素材参考，严禁脱离素材脑补剧情、人物、演员或设定。',
        '只输出最终正文本身：不要前缀（如“改写：”“讨论：”“总结：”）、不要编号、不要引号、不要多余解释或思考过程。',
        '严禁出现任何粗口、脏话或低俗词（如“我操”“卧槽”“艹”“妈的”“傻逼”等），使用自然、口语化的中文表达与中文标点，保持正向追剧氛围。'
    ].join('\n');

    const REWRITE_SYSTEM_PROMPT = [
        '你是剧粉弹幕改写器。请用自然、口语化的中文改写下面这条观剧感想。',
        BASE_PROMPT_RULES,
        '改写规则：',
        '- 长度贴近原句：短句尽量不超过原句长度 +2 字，较长句不超过原句长度 +4 字，句末不要加句号（可酌情保留问号或感叹号）。',
        '- 对2～5字短句只做温和、自然的同义微调，保留核心词，不额外加戏或脑补夸张感叹。',
        '- 若输入是网络梗、口头短语或情绪词，换一个等长且自然的说法，不要扩写成复杂长句。',
        '- 只有完全看不懂意思或纯无意义乱码时才输出「证据不足」；短句、感叹或情绪词只要能理解大致意思，就直接用口语改写。',
        '示例：',
        '原句：以为捏着软柿子了',
        '改写：还以为人家好欺负呢',
        '原句：这波操作属实没看懂',
        '改写：这啥操作啊，我怎么没看懂'
    ].join('\n');

    const DISCUSSION_SYSTEM_PROMPT = [
        '你是追剧观众，擅长把零散弹幕或片段信息收拢成一句自然的互动讨论。',
        BASE_PROMPT_RULES,
        '讨论规则：',
        '- 提炼成一个连贯、自然的观点或接话，不要简单用逗号把原句硬拼在一起。',
        '- 全文（含「@爱小奇 」）控制在 50 字以内，不换行、不加标题或标签。',
        '- 语气像正常看剧时顺口聊一句，不空喊口号。'
    ].join('\n');

    function buildRewriteUserPrompt(rawText) {
        return `原句：${rawText}`;
    }

    function buildDiscussionUserPrompt(samples) {
        const list = Array.isArray(samples) ? samples.filter(Boolean) : [String(samples || '')];
        return `参考弹幕：${list.join('；')}\n请输出一句带「@爱小奇 」且总长 50 字以内的连贯讨论：`;
    }

    function normalizeMirrorBase(raw) {
        const s = String(raw || '').trim().replace(/\/+$/, '');
        if (!s) return '';
        if (/^https?:\/\//i.test(s)) return s;
        return 'https://' + s;
    }

    function applyMirrorToUrl(url, mirrorBase) {
        if (!mirrorBase || !url) return url;
        return String(url).replace(/^https?:\/\/huggingface\.co(?=\/|$)/i, mirrorBase);
    }

    function buildAppConfig(webllm, modelId, mirrorBase) {
        const baseList = webllm?.prebuiltAppConfig?.model_list || [];
        const modelList = baseList.map(rec => {
            if (!rec || rec.model_id !== modelId) return rec;
            return {
                ...rec,
                model: applyMirrorToUrl(rec.model, mirrorBase)
            };
        });
        pushLog('cfg', `buildAppConfig model=${modelId} mirror=${mirrorBase || '(官方默认)'}`);
        return {
            ...(webllm?.prebuiltAppConfig || {}),
            model_list: modelList
        };
    }

    function generationConfig(size = '1.5B', mirrorUrl = '') {
        const resolvedSize = MODEL_IDS[size] ? size : '1.5B';
        return {
            size: resolvedSize,
            modelId: MODEL_IDS[resolvedSize],
            mirrorBase: normalizeMirrorBase(mirrorUrl)
        };
    }

    function createGenerationWorker(cfg) {
        return { cfg };
    }

    function buildDiagnosticSnapshot(err, extra = {}, gpuSummary = '探测中...') {
        const timeStr = new Date().toLocaleTimeString('zh-CN', { hour12: false });
        const name = err?.name || 'Error';
        const message = err?.message || String(err || '未知错误');
        const cause = err?.cause ? `\nCause: ${typeof err.cause === 'object' ? JSON.stringify(err.cause) : String(err.cause)}` : '';
        const stack = err?.stack
            ? String(err.stack).split('\n').slice(0, 8).join('\n')
            : '(无堆栈信息)';
        const online = typeof navigator !== 'undefined' ? navigator.onLine : 'unknown';
        const vis = typeof document !== 'undefined' ? document.visibilityState : 'unknown';
        const origin = typeof location !== 'undefined' ? location.origin : 'unknown';
        const recentLogs = debugLogs.length ? debugLogs.join('\n') : '(暂无运行日志)';

        const meta = [
            `时间: ${timeStr}`,
            `WebGPU: ${Boolean(navigator.gpu)}`,
            extra.stage ? `阶段: ${extra.stage}` : '',
            extra.modelId ? `模型: ${extra.modelId}` : '',
            extra.mirrorBase !== undefined ? `镜像: ${extra.mirrorBase || '(官方默认)'}` : ''
        ].filter(Boolean).join(' | ');

        return [
            meta,
            `环境: online=${online} | visibility=${vis} | origin=${origin} | GPU: ${gpuSummary}`,
            `${name}: ${message}${cause}`,
            `堆栈:\n${stack}`,
            `最近日志 (${debugLogs.length}/${DEBUG_LOG_MAX}):\n${recentLogs}`
        ].join('\n');
    }

    class GenerationProvider {
        constructor(factory, onProgress) {
            this.cfg = factory().cfg;
            this.onProgress = onProgress;
            this.engine = null;
            this.closed = false;
        }
        async init() {
            const t0 = performance.now();
            pushLog('llm', `init start model=${this.cfg.modelId} mirror=${this.cfg.mirrorBase || '(官方默认)'}`);
            if (!navigator.gpu) throw new Error('当前浏览器不支持 WebGPU，请使用新版 Chrome/Edge');
            const webllm = await import('https://esm.run/@mlc-ai/web-llm');
            pushLog('llm', 'imported @mlc-ai/web-llm');
            if (this.closed) return {};
            let lastBucket = -1;
            const engineOptions = {
                initProgressCallback: p => {
                    if (!this.closed && this.onProgress) {
                        this.onProgress({ stage: 'loading', progress: p.progress, text: p.text });
                    }
                    const pct = Number.isFinite(p?.progress) ? Math.floor(p.progress * 100) : -1;
                    const bucket = pct >= 0 ? Math.floor(pct / 20) : -1;
                    if (bucket !== lastBucket && bucket >= 0) {
                        lastBucket = bucket;
                        pushLog('llm', `progress ${pct}% ${String(p.text || '').slice(0, 40)}`);
                    }
                }
            };
            if (this.cfg.mirrorBase) {
                engineOptions.appConfig = buildAppConfig(webllm, this.cfg.modelId, this.cfg.mirrorBase);
            }
            this.engine = await webllm.CreateMLCEngine(this.cfg.modelId, engineOptions);
            const loadMs = performance.now() - t0;
            pushLog('llm', `init ready in ${Math.round(loadMs)}ms`);
            return { loadMs };
        }
        async generate(ctx) {
            if (!this.engine || this.closed) {
                llmSession.state = 'error';
                throw new Error('模型引擎未就绪或已关闭');
            }
            const t0 = performance.now();
            const mode = ctx?.mode === 'discussion' ? 'discussion' : 'rewrite';
            const systemPrompt = mode === 'discussion' ? DISCUSSION_SYSTEM_PROMPT : REWRITE_SYSTEM_PROMPT;
            const userPrompt = mode === 'discussion'
                ? buildDiscussionUserPrompt(ctx?.sourceTexts || [])
                : buildRewriteUserPrompt(String(ctx?.sourceTexts?.[0] || '').replace(/\s+/g, ' ').trim());

            const reply = await this.engine.chat.completions.create({
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userPrompt }
                ],
                temperature: mode === 'discussion' ? 0.85 : 0.7,
                max_tokens: mode === 'discussion' ? 120 : 48
            });
            const choice = reply?.choices?.[0];
            return {
                raw: choice?.message?.content || '',
                finishReason: choice?.finish_reason || 'stop',
                metrics: { totalMs: performance.now() - t0 }
            };
        }
        close() {
            this.closed = true;
            pushLog('llm', 'provider closed');
            if (this.engine?.unload) { try { this.engine.unload(); } catch { } }
            this.engine = null;
        }
    }

    const llmSession = { token: 0, state: 'disabled', provider: null };

    function isLlmEngineReady() {
        return Boolean(
            llmSession.state === 'ready' &&
            llmSession.provider &&
            !llmSession.provider.closed &&
            llmSession.provider.engine
        );
    }

    const DISCUSS_MENTION = '@爱小奇';

    function formatDiscussionWithMention(text, maxLen = 50) {
        let body = String(text || '').replace(/\s+/g, ' ').trim();
        body = body.replace(/@爱小奇\s*/g, '').trim();
        if (!body) return '';

        const prefix = DISCUSS_MENTION + ' ';
        const allowedBodyLen = Math.max(4, maxLen - prefix.length);
        let compactBody = body.replace(/\s+/g, '');
        if (compactBody.length > allowedBodyLen) {
            const cut = compactBody.slice(0, allowedBodyLen);
            const puncIdx = Math.max(
                cut.lastIndexOf('，'),
                cut.lastIndexOf('。'),
                cut.lastIndexOf('！'),
                cut.lastIndexOf('？'),
                cut.lastIndexOf('、')
            );
            compactBody = puncIdx >= Math.floor(allowedBodyLen * 0.6)
                ? cut.slice(0, puncIdx + 1)
                : cut;
        }
        return (prefix + compactBody).trim().slice(0, maxLen);
    }

    function validateRewriteText(raw, ctx = {}) {
        const mode = ctx.mode === 'discussion' ? 'discussion' : 'rewrite';
        let t = String(raw || '')
            .replace(/<think>[\s\S]*?<\/think>/gi, '')
            .trim()
            .split(/\r?\n/)
            .map(line => line.trim())
            .filter(Boolean)[0] || '';

        t = t
            .replace(/^(?:改写|讨论|输出|结果|弹幕|总结)[:：]\s*/i, '')
            .replace(/^["'“”「」『』]+|["'“”「」『』]+$/g, '')
            .trim();

        if (!t || t === '证据不足' || t.includes('证据不足') || /作为AI|无法回答|不能提供/i.test(t)) {
            return { ok: false, drafts: [] };
        }
        if (PROFANITY_REGEX.test(t)) {
            return { ok: false, drafts: [] };
        }

        if (mode === 'discussion') {
            t = formatDiscussionWithMention(t, 50);
            if (!t.startsWith(DISCUSS_MENTION) || t.length < DISCUSS_MENTION.length + 3 || t.length > 50) {
                return { ok: false, drafts: [] };
            }
            return { ok: true, drafts: [{ text: t, source: ctx.sourceRow }] };
        }

        t = t.replace(/[。．.]+$/g, '').trim();
        if (t.length < 2 || t.length > 40) return { ok: false, drafts: [] };
        if (ctx.sourceTexts?.[0] && rollingDuplicate(t, ctx.sourceTexts[0])) return { ok: false, drafts: [] };
        return { ok: true, drafts: [{ text: t, source: ctx.sourceRow }] };
    }

    // ─── 冰川玫瑰 + 奶白 + #EF4067 绿 Y2K 窗口风 Shadow DOM 悬浮面板 ───
    const host = document.createElement('div');
    host.id = 'ai-danmu-zine-host';
    host.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483647;';
    document.body.appendChild(host);
    const ui = host.attachShadow({ mode: 'open' });
    const segHtml = Array.from({ length: 14 }, () => `<span class="seg"></span>`).join('');
    ui.innerHTML = `
    <style>
        *{box-sizing:border-box;font-family:"PingFang SC","Hiragino Sans GB","Microsoft YaHei",monospace,sans-serif;}
        .panel{
            position:fixed;right:20px;bottom:20px;width:382px;
            background-color:#84BECA;
            background-image:
                linear-gradient(to right, rgba(255, 246, 223, 0.36) 1px, transparent 1px),
                linear-gradient(to bottom, rgba(255, 246, 223, 0.36) 1px, transparent 1px);
            background-size:14px 14px;
            color:#78232C;
            border:2.5px solid #78232C;
            border-radius:6px;
            padding:10px;
            box-shadow:5px 5px 0px #78232C;
            font-size:12px;
        }
        .win{
            background:#FFF5E9;
            border:2.5px solid #78232C;
            box-shadow:4px 4px 0px #78232C;
            overflow:hidden;
        }
        header{
            display:flex;align-items:center;justify-content:space-between;gap:8px;
            padding:6px 9px;
            background-color:#F3A4AC;
            background-image:radial-gradient(rgba(0, 36, 80, 0.18) 1px, transparent 0);
            background-size:4px 4px;
            color:#78232C;
            border-bottom:2.5px solid #78232C;
            cursor:move;user-select:none;
        }
        .heading{display:flex;align-items:center;gap:6px;min-width:0;}
        .title{font-weight:900;font-size:13px;letter-spacing:0.03em;white-space:nowrap;}
        .badge-ver{
            background:#78232C;color:#FFF5E9;
            border:1.5px solid #78232C;
            box-shadow:1.5px 1.5px 0 #FEDAB8;
            font-family:monospace;font-size:10px;font-weight:900;padding:1px 5px;
        }
        .win-controls{display:flex;align-items:center;gap:4px;flex:none;}
        .win-btn{
            width:18px;height:18px;padding:0;
            display:inline-flex;align-items:center;justify-content:center;
            background:#FFF5E9;border:2px solid #78232C;border-radius:0;
            font-size:11px;font-weight:900;line-height:1;color:#78232C;cursor:pointer;
            box-shadow:1.5px 1.5px 0 #78232C;
        }
        .win-btn:hover{background:#EF4067;color:#FFFAF1;}
        .win-btn:active{transform:translate(1px,1px);box-shadow:0.5px 0.5px 0 #78232C;}
        .body{padding:9px;}
        .top-grid{
            display:grid;grid-template-columns:1.35fr 1fr;gap:8px;
            margin-bottom:8px;
        }
        .status-box{
            background:#D9EEED;border:2px solid #78232C;padding:6px 8px;
            box-shadow:2.5px 2.5px 0 #78232C;
            display:flex;flex-direction:column;justify-content:space-between;min-width:0;
        }
        .sys-head{
            display:flex;align-items:center;gap:5px;
            font-size:10px;font-weight:900;letter-spacing:0.05em;color:#78232C;
            margin-bottom:3px;
        }
        .dot{
            display:inline-block;width:8px;height:8px;
            background:#84BECA;border:1.5px solid #78232C;flex:none;
        }
        .dot.active{background:#EF4067;}
        .status-main{
            font-weight:900;font-size:12.5px;color:#78232C;
            white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
        }
        .prog-box{
            background:#FEDAB8;border:2px solid #78232C;padding:5px 8px;
            box-shadow:2.5px 2.5px 0 #78232C;
            display:flex;flex-direction:column;justify-content:space-between;
        }
        .prog-label{
            font-size:9.5px;font-weight:900;letter-spacing:0.05em;color:#78232C;
        }
        .counter{
            font-family:monospace;font-weight:900;font-size:13.5px;color:#78232C;
            line-height:1.15;margin-top:2px;
        }
        .seg-bar{
            display:grid;grid-template-columns:repeat(14,1fr);gap:3px;
            margin-bottom:8px;
        }
        .seg{
            height:8px;background:#FFFAF1;border:1.5px solid #78232C;
        }
        .seg.on{background:#EF4067;box-shadow:0 1px 0 #78232C;}
        .tabs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin-bottom:8px;}
        .tabs button{
            padding:5px;text-align:center;font-weight:900;font-size:11.5px;
            border:2px solid #78232C;border-radius:0;background:#FFFAF1;color:#78232C;cursor:pointer;
        }
        .tabs button[aria-selected="true"]{
            background:#84BECA;color:#78232C;box-shadow:2.5px 2.5px 0 #78232C;
        }
        button,select,input[type="number"],input[type="text"]{
            border:2px solid #78232C;border-radius:0;padding:4px 7px;
            font-size:11.5px;font-weight:800;background:#FFFAF1;color:#78232C;cursor:pointer;
        }
        input[type="number"]{
            cursor:text;padding:2px 3px;width:42px;text-align:center;font-family:monospace;font-size:11px;
        }
        input[type="text"]{
            cursor:text;padding:4px 7px;width:100%;font-family:monospace;font-size:10.5px;font-weight:700;
        }
        button:hover:not(:disabled),select:hover:not(:disabled){filter:brightness(0.97);}
        button:active:not(:disabled){transform:translate(1.5px,1.5px);}
        button:disabled,select:disabled,input:disabled{opacity:0.48;cursor:not-allowed;}
        button.act-btn{
            box-shadow:3px 3px 0px #78232C;
            white-space:nowrap;
        }
        button.act-btn:active:not(:disabled){box-shadow:1.5px 1.5px 0px #78232C;}
        button.start-btn{background:#EF4067;color:#FFFAF1;}
        button.stop-btn{background:#FEDAB8;color:#78232C;}
        .coupon{
            display:flex;justify-content:space-between;align-items:center;gap:6px;
            border:2px dashed #78232C;background:#FFFAF1;padding:5px 7px;
            margin-bottom:7px;font-size:11px;font-weight:800;
        }
        .countdown-pill{
            background:#BE0001;border:1.5px solid #78232C;padding:1px 6px;
            box-shadow:1.5px 1.5px 0 #78232C;
            font-family:monospace;font-weight:900;color:#FFFAF1;white-space:nowrap;
        }
        .discuss-bar{
            display:flex;align-items:center;justify-content:space-between;gap:6px;
            border:2px solid #78232C;background:#D9EEED;padding:4px 7px;
            margin-bottom:7px;font-size:11px;font-weight:800;color:#78232C;
        }
        .discuss-status{
            color:#EF4067;font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
        }
        .notice{
            background:#FFFAF1;border:2px solid #78232C;color:#78232C;
            padding:5px 8px;font-size:11px;font-weight:700;margin-bottom:8px;line-height:1.38;
            box-shadow:2px 2px 0 #78232C;
        }
        .diag-wrap{
            border:2px solid #991b1b;background:#fef2f2;color:#7f1d1d;
            padding:6px 8px;margin-bottom:8px;
        }
        .diag-head{
            display:flex;align-items:center;justify-content:space-between;gap:6px;
            font-size:11px;font-weight:900;margin-bottom:4px;
        }
        .diag-pre{
            margin:0;white-space:pre-wrap;word-break:break-all;
            font-family:monospace;font-size:10px;line-height:1.35;
            max-height:130px;overflow-y:auto;background:#FFFAF1;
            border:1.5px solid #fecaca;padding:5px 6px;color:#1f2937;
        }
        .log-frame{
            border:2px solid #78232C;background:#D9EEED;overflow:hidden;
            box-shadow:2.5px 2.5px 0 #78232C;
        }
        .log-bar{
            display:flex;align-items:center;justify-content:space-between;
            background:#BE0001;border-bottom:2px solid #78232C;
            padding:3px 7px;font-size:10px;font-weight:900;color:#FFFAF1;
        }
        .log-wrap{
            background:#FFF5E9;padding:6px 7px;max-height:185px;overflow-y:auto;
            display:flex;flex-direction:column;gap:6px;
        }
        .raw-item{
            background:#FFFAF1;border:2px solid #78232C;padding:6px 8px;
            box-shadow:2.5px 2.5px 0 #F3A4AC;
        }
        .history-item{
            background:#FFFAF1;border:2px solid #78232C;padding:6px 8px;
            box-shadow:2.5px 2.5px 0 #78232C;
        }
        .orig{
            margin-top:4px;padding-top:4px;border-top:1.5px dashed #8B829E;
            font-size:10.5px;color:#4C455C;line-height:1.35;
        }
        .muted{color:#4C455C;font-size:11px;font-weight:700;}
        .footer-bar{
            display:flex;align-items:center;justify-content:space-between;
            margin-top:8px;padding:4px 6px;
            background:#D9EEED;border:1.5px solid #78232C;
            font-size:10px;font-weight:900;color:#78232C;
        }

        /* Cherry Soda */
        .panel{width:min(382px,94vw);max-height:94vh;overflow:auto;border-color:#BE0001;border-radius:9px;padding:11px;
          background:conic-gradient(#fff8e66e 25%,transparent 0 50%,#fff8e66e 0 75%,transparent 0) 0 0/24px 24px var(--base,#84BECA);
          box-shadow:5px 5px #BE0001,inset 2px 2px #fff8e8}
        .win{border-radius:4px;box-shadow:3px 3px #78232C}
        header{padding:9px 8px;background:radial-gradient(#be000126 1px,transparent 1px) 0 0/5px 5px var(--head,#F3A4AC)}
        .title{background:#BE0001;color:#FFF5E9;font-size:15px;font-weight:1000;letter-spacing:1px;
          padding:4px 8px;border:2px solid #78232C;border-radius:4px;text-shadow:1.5px 1.5px #78232C;box-shadow:2px 2px #78232C}
        .badge-ver{background:#FEDAB8;color:#BE0001;border:1.5px solid #78232C;border-radius:3px;white-space:nowrap}
        .win-btn{width:22px;height:22px;border-radius:3px;font-size:14px}
        .status-box,.prog-box{border-radius:3px;padding:8px}
        .status-main{color:#BE0001;font-size:16px}
        .counter{font:bold 20px Georgia,serif;color:#BE0001}
        .dot{border-radius:50%}
        .seg{height:10px}
        button.start-btn{background:#EF4067;text-shadow:1px 1px #A51632}
        .panel button,.panel input,.panel select{border-radius:3px}
        .panel:after{content:"★ CHERRY SODA CLUB";display:block;margin:9px 3px 0;font:bold 11px Georgia,serif;letter-spacing:1.4px;
          background:linear-gradient(90deg,#F3A4AC 20%,#84BECA 20% 40%,#EF4067 40% 60%,#FEDAB8 60% 80%,#BE0001 80%) right center/70px 10px no-repeat}
        @media(max-width:380px){.badge-ver{display:none}.title{font-size:12px;padding:4px}.win-btn{width:18px}}
        </style>
    <div class="panel">
        <div class="win"><div class="shell"></div></div>
    </div>`;

    const panel = ui.querySelector('.panel');
    const q = sel => ui.querySelector(sel);
    const area = name => ui.querySelector(`[data-area="${name}"]`);
    const make = (tag, text, cls) => {
        const el = document.createElement(tag);
        if (text !== undefined) el.textContent = text;
        if (cls) el.className = cls;
        return el;
    };
    const line = (parent, text, cls) => parent.appendChild(make('div', text, cls));

    // ─── 弹幕采集器 ───
    function collect() {
        const texts = new Map(), roots = [document];
        const cleaning = { candidates: 0, leaf: 0, fallback: 0, toolbarSuffix: 0, legacyCountSuffix: 0, rejected: 0, duplicates: 0, accepted: 0 };
        let nodes = 0, hosts = 0, limited = false;
        for (let i = 0; i < roots.length; i++) {
            const root = roots[i];
            for (const el of root.querySelectorAll(SELECTOR)) {
                if (++nodes > CONFIG.maxScanNodes) { limited = true; break; }
                if (panel.contains(el) || !visible(el)) continue;
                const leaf = el.matches(TEXT_SELECTOR) ? el : el.querySelector(TEXT_SELECTOR);
                if (el.querySelector(SELECTOR) && !leaf) continue;
                if (leaf && !visible(leaf)) continue;
                const candidate = { raw: normalize((leaf || el).textContent), source: leaf ? 'leaf' : 'fallback' };
                const c = cleanObservation(candidate), key = keyOf(c.text);
                cleaning.candidates++; cleaning[c.source]++;
                if (c.reasons.includes('toolbar-suffix')) cleaning.toolbarSuffix++;
                if (c.rejected) { cleaning.rejected++; continue; }
                if (texts.has(key)) { cleaning.duplicates++; if (texts.get(key).source === 'leaf' || candidate.source !== 'leaf') continue; }
                texts.set(key, candidate);
            }
            if (nodes > CONFIG.maxScanNodes) break;
            for (const el of root.querySelectorAll('*')) {
                if (el.shadowRoot && ++hosts <= CONFIG.maxShadowHosts) roots.push(el.shadowRoot);
            }
        }
        cleaning.accepted = texts.size;
        return { items: [...texts.values()], limited, cleaning };
    }

    function fmtTime(sec) { if (!Number.isFinite(sec) || sec < 0) return '—'; const m = Math.floor(sec / 60), s = Math.floor(sec % 60); return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`; }
    function findPlayer() {
        const videos = [...document.querySelectorAll('video')].filter(v => {
            const r = v.getBoundingClientRect();
            return r.width >= RUNTIME.minWidth && r.height >= RUNTIME.minHeight && Number.isFinite(v.duration) && v.duration >= RUNTIME.minDuration;
        });
        return videos.sort((a, b) => {
            const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
            return (rb.width * rb.height) - (ra.width * ra.height);
        })[0] || null;
    }
    function currentVideoTime() {
        const v = boundPlayer || findPlayer();
        if (!v || !Number.isFinite(v.currentTime) || v.currentTime < 0) return null;
        return v.currentTime;
    }

    // ─── 1. 精确选择器与原型链赋值发送弹幕 / 讨论 ───
    const IQIYI_SELECTORS = {
        barrageStage: '.iqp-barrage-stage, .barrage-stage, .danmu-stage',
        barrageItem: '.danmaku-item, .danmu-item, .bullet, .msg',
        barrageInput: '#inputBox input, .barrage-input, textarea[name="barrage"]',
        barrageSendBtn: '.barrage-send-btn, .danmu-send-btn, [data-role="danmu-send"], .iqp-barrage-send',
        discussionInput: 'textarea.comments_inputEditor__UPaSu, textarea[placeholder*="讨论"], textarea[placeholder*="评论"]',
        discussionTrigger: 'div.comments_inputBtn__QC5Uu, [class*="comments_inputBtn"]',
        discussionSendBtn: 'div.comments_sendBtn__Hc6KX.comments_enable__DKnhh, [class*="comments_sendBtn"][class*="enable"]'
    };

    const wait = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));

    function setNativeValue(element, value) {
        if (!element) return;
        try {
            const desc = Object.getOwnPropertyDescriptor(element, 'value');
            const proto = Object.getPrototypeOf(element);
            const protoDesc = Object.getOwnPropertyDescriptor(proto, 'value');
            if (desc?.set && protoDesc?.set && desc.set !== protoDesc.set) {
                protoDesc.set.call(element, value);
            } else if (protoDesc?.set) {
                protoDesc.set.call(element, value);
            } else if (desc?.set) {
                desc.set.call(element, value);
            } else {
                element.value = value;
            }
        } catch (e) {
            element.value = value;
        }
    }

    function sendDanmuToPage(text) {
        const inputEl = document.querySelector(IQIYI_SELECTORS.barrageInput);
        if (!inputEl) return { ok: false, reason: '未找到弹幕输入框（请先开启弹幕输入栏）' };
        const sendBtn = document.querySelector(IQIYI_SELECTORS.barrageSendBtn);
        try {
            inputEl.focus();
            setNativeValue(inputEl, text);
            inputEl.dispatchEvent(new Event('input', { bubbles: true }));

            setTimeout(() => {
                if (sendBtn) {
                    sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
                } else {
                    inputEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
                }
                setTimeout(() => {
                    setNativeValue(inputEl, '');
                    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
                }, 150);
                markWriteActivity();
                pushLog('danmu', `sent: ${text}`);
            }, 500);
            return { ok: true };
        } catch (e) {
            return { ok: false, reason: String(e?.message || e) };
        }
    }

    async function sendDiscussionToPage(text) {
        const allTabs = Array.from(document.querySelectorAll("div"))
            .filter(d => /(tabMenu|tab)/i.test(d.className) && d.textContent);
        let tabDiscuss = Array.from(document.querySelectorAll("div[role='tab']"))
            .find(el => el.textContent.trim() === "讨论");
        if (!tabDiscuss) {
            tabDiscuss = allTabs.find(el => el.textContent.trim() === "讨论");
        }
        if (tabDiscuss) {
            tabDiscuss.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
            await wait(1600);
        }

        let targetInput = document.querySelector(IQIYI_SELECTORS.discussionInput);
        const triggerBtn = document.querySelector(IQIYI_SELECTORS.discussionTrigger);
        if (!targetInput && triggerBtn) {
            triggerBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
            await wait(1800);
            targetInput = document.querySelector(IQIYI_SELECTORS.discussionInput);
        }
        if (!targetInput) {
            return { ok: false, reason: '未找到讨论输入框' };
        }

        try {
            const finalText = formatDiscussionWithMention(text, 50) || text;
            targetInput.focus();
            setNativeValue(targetInput, '');
            targetInput.dispatchEvent(new Event('input', { bubbles: true }));
            setNativeValue(targetInput, finalText);
            targetInput.dispatchEvent(new InputEvent('input', {
                bubbles: true,
                inputType: 'insertText',
                data: finalText
            }));
            targetInput.dispatchEvent(new Event('change', { bubbles: true }));
            await wait(900);

            let sendBtn = null;
            const deadline = Date.now() + 2200;
            while (Date.now() < deadline) {
                const candidate = document.querySelector(IQIYI_SELECTORS.discussionSendBtn);
                if (candidate && (candidate.classList.contains("comments_enable__DKnhh") || !candidate.disabled)) {
                    sendBtn = candidate;
                    break;
                }
                await wait(200);
            }
            if (!sendBtn) {
                return { ok: false, reason: '讨论发送按钮不可用' };
            }
            sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
            markWriteActivity();
            pushLog('discuss', `sent: ${finalText}`);
            await wait(200);
            setNativeValue(targetInput, '');
            return { ok: true };
        } catch (e) {
            return { ok: false, reason: String(e?.message || e) };
        }
    }

    // ─── 2. 安全边界加固版：动态冷却弹幕点赞引擎（绝不越界点到右侧选集） ───
    const clickConfig = {
        INTERVAL: 120,
        SAFE_TOP_RATIO: 0.55,
        PRELOAD_RATIO: 0.7,
        SAFE_RIGHT_MARGIN: 60,
        COOLDOWN_MIN: 90,
        COOLDOWN_MAX: 260,
        AGE_READY_MS: 160,
        MIN_MOVE_PX: 4,
        CLICK_LOCK_MS: 5000
    };
    let likeClicks = 0;
    let lastLikeTime = 0;
    let instanceMap = new WeakMap();
    if (!window.__iqiyi_danmu_clicked__) window.__iqiyi_danmu_clicked__ = new WeakSet();
    let globalClickSet = window.__iqiyi_danmu_clicked__;
    let clickerTimer = null;

    function markDanmuBox(el, life = 300) {
        const r = el.getBoundingClientRect();
        const m = document.createElement('div');
        m.style.cssText = `position:fixed;pointer-events:none;z-index:2147483645;border:2px solid #EF4067;background:rgba(126,159,26,0.18);box-sizing:border-box;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;border-radius:0px;`;
        document.body.appendChild(m);
        setTimeout(() => m.remove(), life);
    }

    function safePointClick(x, y, stage) {
        const el = document.elementFromPoint(x, y);
        if (!el || el.tagName === 'VIDEO' || panel.contains(el)) return false;
        if (stage && !stage.contains(el)) return false;
        ['mousedown', 'mouseup', 'click'].forEach(t => {
            el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y }));
        });
        return true;
    }

    function runClickerScan() {
        if (!pipelineRunning || episodeEndLock || !area('auto-like-toggle')?.checked) return;
        if (inWriteQuietWindow() || !canRecordLike()) return;
        const video = document.querySelector('video');
        const stage = document.querySelector(IQIYI_SELECTORS.barrageStage);
        if (!video || !stage) return;

        const items = stage.querySelectorAll(IQIYI_SELECTORS.barrageItem);
        const vr = video.getBoundingClientRect();
        const clickY = vr.top + vr.height * clickConfig.SAFE_TOP_RATIO;
        const preloadY = vr.top + vr.height * clickConfig.PRELOAD_RATIO;
        const minSafeX = vr.left + 20;
        const maxSafeX = vr.right - clickConfig.SAFE_RIGHT_MARGIN;

        for (let i = 0; i < items.length; i++) {
            const el = items[i];
            if (globalClickSet.has(el)) continue;

            const r = el.getBoundingClientRect();
            const cy = r.top + r.height / 2;
            const targetX = r.left + 20;
            const now = Date.now();

            if (r.right < vr.left || r.left > maxSafeX) continue;
            if (targetX < minSafeX || targetX > maxSafeX) continue;
            if (cy < vr.top || cy > preloadY) continue;

            let inst = instanceMap.get(el);
            if (!inst) {
                inst = { born: now, lastX: r.left, lastT: now, speed: 0, moved: false, lastClickTime: 0 };
                instanceMap.set(el, inst);
                continue;
            }

            const dx = inst.lastX - r.left;
            const dt = now - inst.lastT || 1;
            if (Math.abs(dx) > clickConfig.MIN_MOVE_PX) inst.moved = true;
            inst.speed = dx / dt;
            inst.lastX = r.left;
            inst.lastT = now;

            if (now - inst.born < clickConfig.AGE_READY_MS && !inst.moved && r.right < vr.right - 30) continue;
            if (inst.speed <= 0) continue;
            if (cy > clickY) continue;
            if (now - inst.lastClickTime < clickConfig.CLICK_LOCK_MS) continue;

            const dynamicCooldown = Math.max(
                clickConfig.COOLDOWN_MIN,
                Math.min(clickConfig.COOLDOWN_MAX, clickConfig.COOLDOWN_MAX - inst.speed * 220)
            );
            if (now - lastLikeTime < dynamicCooldown) continue;

            if (safePointClick(targetX, cy, stage)) {
                globalClickSet.add(el);
                inst.lastClickTime = now;
                lastLikeTime = now;
                markDanmuBox(el);
                recordLikeEvent();
                likeClicks++;
                if (likeClicks % 10 === 1) pushLog('like', `clicked total=${likeClicks} ep=${antiRiskState.episodeLikeCount}`);
                updateCounters();
                break;
            }
        }
    }

    // ─── 3. 冰川玫瑰混搭奶白 Y2K 双标签页 UI ───
    const savedInterval = Math.max(5, Math.min(300, Number(localStorage.getItem('iqiyi_danmu_interval_sec')) || ROLLING.defaultIntervalSec));
    const savedLoopInterval = Math.max(15, Math.min(600, Number(localStorage.getItem('iqiyi_loop_interval_sec')) || ROLLING.defaultLoopIntervalSec));
    const savedMirror = localStorage.getItem('iqiyi_danmu_hf_mirror') || '';
    const savedDiscussOn = localStorage.getItem('iqiyi_discuss_enabled') !== '0';

    const shell = q('.shell');
    shell.innerHTML = `
    <header>
        <div class="heading">
            <span class="title">★ 海鲜号弹幕永动机</span>
            <span class="badge-ver">V5.15.8</span>
        </div>
        <div class="win-controls">
            <button class="win-btn" data-a="min" aria-label="最小化" aria-expanded="true">−</button>
            <button class="win-btn" data-a="box" aria-label="展开列表">□</button>
            <button class="win-btn" data-a="close-min" aria-label="折叠">×</button>
        </div>
    </header>
    <div class="body" data-area="body">
        <div class="top-grid">
            <div class="status-box">
                <div class="sys-head">
                    <span class="dot"></span>
                    <span data-area="sys-label">SYSTEM STANDBY</span>
                </div>
                <div class="status-main" data-area="status">待机中</div>
            </div>
            <div class="prog-box">
                <div class="prog-label">EPISODE LIKES</div>
                <div class="counter" data-area="ep-like-counter">0 / ${ROLLING.maxLikesPerEpisode}</div>
            </div>
        </div>

        <div class="seg-bar" data-area="seg-bar">${segHtml}</div>

        <div class="tabs" role="tablist">
            <button data-tab="live" role="tab" aria-selected="true">实时创作台</button>
            <button data-tab="history" role="tab" aria-selected="false">已发送档案</button>
        </div>

        <div data-view="live" role="tabpanel">
            <div style="display:flex;gap:5px;align-items:center;margin-bottom:6px;">
                <select data-area="llm-model" style="flex:1;min-width:0;">
                    <option value="1.5B" selected>Qwen2.5-1.5B (1.6G)</option>
                    <option value="3B">Qwen2.5-3B (2.4G)</option>
                    <option value="7B">Qwen2.5-7B (5.0G)</option>
                </select>
                <button class="act-btn start-btn" data-a="start-all">▶ START</button>
                <button class="act-btn stop-btn" data-a="stop-all" disabled>II 暂停</button>
            </div>

            <div style="margin-bottom:7px;">
                <input type="text" data-area="hf-mirror-input" value="${savedMirror.replace(/"/g, '&quot;')}" placeholder="HF 镜像地址（留空走官方，如 https://hf-mirror.com）">
            </div>

            <div class="coupon">
                <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                    <label style="display:flex;align-items:center;gap:2px;cursor:pointer;">
                        <input type="checkbox" data-area="auto-send-toggle" checked style="accent-color:#EF4067;">
                        每
                    </label>
                    <input type="number" data-area="send-interval-input" min="5" max="300" step="1" value="${savedInterval}" title="基础发送间隔(秒)，每次额外加0~4秒随机抖动">
                    <span>s发弹幕</span>
                    <label style="display:flex;align-items:center;gap:2px;cursor:pointer;margin-left:2px;">
                        <input type="checkbox" data-area="auto-discuss-toggle" ${savedDiscussOn ? 'checked' : ''} style="accent-color:#EF4067;">
                        写讨论
                    </label>
                    <label style="display:flex;align-items:center;gap:2px;cursor:pointer;margin-left:2px;">
                        <input type="checkbox" data-area="auto-like-toggle" checked style="accent-color:#EF4067;">
                        点赞
                    </label>
                </div>
                <span class="countdown-pill" data-area="countdown">--s</span>
            </div>

            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px;font-size:11px;font-weight:800;color:#78232C;">
                <span>讨论周期：<input type="number" data-area="loop-interval-input" min="15" max="600" step="5" value="${savedLoopInterval}" style="width:48px;"> s</span>
                <button data-a="run-discuss-now" style="padding:2px 8px;font-size:10.5px;background:#FEDAB8;box-shadow:1.5px 1.5px 0 #78232C;">立即写1条讨论</button>
            </div>

            <div class="discuss-bar">
                <span class="discuss-status" data-area="discuss-status">讨论状态：已写 0 条 · 待机中</span>
                <span>◇ ◇</span>
            </div>

            <div class="notice" data-area="pipeline-status">✎ 点击「▶ START」：勾选“写讨论”或发弹幕时加载本地 WebGPU 模型，不勾则仅跑点赞。</div>

            <div class="diag-wrap" data-area="diag-box" hidden>
                <div class="diag-head">
                    <span>详情与堆栈诊断</span>
                    <div style="display:flex;gap:4px;">
                        <button data-a="copy-diag" style="padding:1px 6px;font-size:10px;">复制</button>
                        <button data-a="clear-diag" style="padding:1px 6px;font-size:10px;">隐藏</button>
                    </div>
                </div>
                <pre class="diag-pre" data-area="diag-pre"></pre>
            </div>

            <div class="log-frame">
                <div class="log-bar">
                    <span>▣ 当前热备弹幕 <small data-area="queue-label">(0/1)</small></span>
                    <button data-a="clear-queue" style="padding:0px 6px;font-size:10px;background:#FFFAF1;border:1.5px solid #78232C;">清空</button>
                </div>
                <div class="log-wrap" data-area="draft-list"></div>
            </div>
        </div>

        <div data-view="history" role="tabpanel" hidden>
            <div class="log-frame">
                <div class="log-bar">
                    <span>▣ 已发送弹幕档案 <small data-area="sent-label">(0 条)</small></span>
                    <button data-a="clear-sent" style="padding:0px 6px;font-size:10px;background:#FFFAF1;border:1.5px solid #78232C;">清空记录</button>
                </div>
                <div class="log-wrap" data-area="sent-list" style="max-height:280px;"></div>
            </div>
        </div>

        <div class="footer-bar">
            <span>♥ 池<span data-m="context">0</span> · 热备<span data-m="queue">0</span> · 讨<span data-m="discuss">0</span> · 已发<span data-m="sent">0</span> · 总赞<span data-m="likes">0</span></span>
            <span>100% POWER ■</span>
        </div>
    </div>`;

    const dot = q('.dot'), sysLabelEl = area('sys-label'), statusEl = area('status'), pipeStatus = area('pipeline-status'), countdownEl = area('countdown');
    const epLikeCounterEl = area('ep-like-counter'), segBarEl = area('seg-bar');
    const discussStatusEl = area('discuss-status');
    const diagBox = area('diag-box'), diagPre = area('diag-pre');
    const intervalInput = area('send-interval-input');
    const loopIntervalInput = area('loop-interval-input');
    const mirrorInput = area('hf-mirror-input');
    const discussToggle = area('auto-discuss-toggle');

    function renderDiagnosticBox(text) {
        if (!diagBox || !diagPre) return;
        diagPre.textContent = text;
        diagBox.hidden = false;
    }

    async function showDiagnostic(err, extra = {}) {
        if (!diagBox || !diagPre) return;
        const msg = err?.message || String(err || '未知错误');
        pushLog('diag', `[${extra.stage || 'unknown'}] ${msg}`);

        lastDiagnosticText = buildDiagnosticSnapshot(err, extra, '探测中...');
        renderDiagnosticBox(lastDiagnosticText);

        const seq = ++diagSeq;
        const gpuSummary = await getGpuAdapterSummary();
        if (seq !== diagSeq) return;

        lastDiagnosticText = buildDiagnosticSnapshot(err, extra, gpuSummary);
        renderDiagnosticBox(lastDiagnosticText);
    }

    function clearDiagnostic() {
        diagSeq++;
        lastDiagnosticText = '';
        if (!diagBox || !diagPre) return;
        diagPre.textContent = '';
        diagBox.hidden = true;
    }

    let pipelineRunning = false, rewriteTimer = null, sendTimer = null, timer = null, nextSendAt = 0;
    let draftQueue = [], sentHistory = [], attemptedKeys = new Set(), runSeq = 0, bigLoopBusy = false;
    let discussSentCount = 0;
    let totalSentCount = 0;

    function getNextIntervalMs() {
        const baseSec = Math.max(5, Math.min(300, Number(intervalInput?.value) || ROLLING.defaultIntervalSec));
        return computePacedIntervalMs(baseSec, ROLLING.jitterMaxSec);
    }

    function getBigLoopIntervalMs() {
        const baseSec = Math.max(15, Math.min(600, Number(loopIntervalInput?.value) || ROLLING.defaultLoopIntervalSec));
        return computePacedIntervalMs(baseSec, 3, 0.10, 0.10);
    }

    intervalInput.addEventListener('change', () => {
        const val = Math.max(5, Math.min(300, Math.round(Number(intervalInput.value) || ROLLING.defaultIntervalSec)));
        intervalInput.value = String(val);
        try { localStorage.setItem('iqiyi_danmu_interval_sec', String(val)); } catch { }
        if (pipelineRunning) {
            nextSendAt = Date.now() + getNextIntervalMs();
            pipeStatus.textContent = `✎ 弹幕间隔已更新为 ${val}s (+0~${ROLLING.jitterMaxSec}s 随机抖动)`;
        }
    });

    loopIntervalInput.addEventListener('change', () => {
        const val = Math.max(15, Math.min(600, Math.round(Number(loopIntervalInput.value) || ROLLING.defaultLoopIntervalSec)));
        loopIntervalInput.value = String(val);
        try { localStorage.setItem('iqiyi_loop_interval_sec', String(val)); } catch { }
    });

    discussToggle.addEventListener('change', () => {
        try { localStorage.setItem('iqiyi_discuss_enabled', discussToggle.checked ? '1' : '0'); } catch { }
        if (typeof discussionLoop !== 'undefined') discussionLoop.refreshStatus();
    });

    mirrorInput.addEventListener('change', () => {
        const normalized = normalizeMirrorBase(mirrorInput.value);
        mirrorInput.value = normalized;
        try { localStorage.setItem('iqiyi_danmu_hf_mirror', normalized); } catch { }
    });

    function updateCounters() {
        q('[data-m="context"]').textContent = buffer.get().length;
        q('[data-m="queue"]').textContent = draftQueue.length;
        q('[data-m="discuss"]').textContent = discussSentCount;
        q('[data-m="sent"]').textContent = totalSentCount;
        q('[data-m="likes"]').textContent = likeClicks;
        area('queue-label').textContent = `(${draftQueue.length}/${ROLLING.capacity})`;
        area('sent-label').textContent = `(${sentHistory.length} 条)`;

        const epLikes = antiRiskState.episodeLikeCount;
        const maxEpLikes = ROLLING.maxLikesPerEpisode;
        if (epLikeCounterEl) {
            epLikeCounterEl.textContent = `${epLikes} / ${maxEpLikes}`;
        }
        if (segBarEl) {
            const segments = segBarEl.querySelectorAll('.seg');
            const ratio = maxEpLikes > 0 ? Math.min(1, Math.max(0, epLikes / maxEpLikes)) : 0;
            const activeCount = Math.round(ratio * segments.length);
            segments.forEach((seg, idx) => seg.classList.toggle('on', idx < activeCount));
        }
    }

    function resetEpisodeAntiRiskState(reason = '') {
        antiRiskState.episodeLikeCount = 0;
        antiRiskState.likeTimestamps = [];
        attemptedKeys.clear();
        episodeEndLock = false;
        activeEpisode = 'ep:' + location.pathname;
        updateCounters();
        if (reason) pushLog('ep', `reset anti-risk state (${reason})`);
    }

    function renderDraftQueue() {
        const box = area('draft-list'); box.replaceChildren();
        updateCounters();
        if (!draftQueue.length) {
            line(box, '暂无热备弹幕，临发前 3.5 秒将自动抓取当前画面最新弹幕…', 'muted');
            return;
        }
        draftQueue.forEach((item, idx) => {
            const card = make('div', undefined, 'raw-item');
            const top = make('div');
            top.style.cssText = 'display:flex;justify-content:space-between;align-items:flex-start;gap:6px;';
            const txt = make('b', `「${item.text}」`);
            txt.style.cssText = 'font-size:12px;line-height:1.4;flex:1;color:#78232C;';
            const btns = make('div');
            btns.style.cssText = 'display:flex;gap:4px;flex:none;';
            const sendBtn = make('button', '立即发');
            sendBtn.style.cssText = 'padding:2px 6px;font-size:10px;background:#84BECA;color:#78232C;box-shadow:1.5px 1.5px 0 #78232C;';
            sendBtn.onclick = () => dispatchDraft(idx, true);
            const delBtn = make('button', '×');
            delBtn.style.cssText = 'padding:2px 6px;font-size:10px;background:#FFFAF1;';
            delBtn.onclick = () => { draftQueue.splice(idx, 1); renderDraftQueue(); };
            btns.append(sendBtn, delBtn);
            top.append(txt, btns);
            card.appendChild(top);
            if (item.source?.text) {
                card.appendChild(make('div', `原句参考：${item.source.text}`, 'orig'));
            }
            box.appendChild(card);
        });
    }

    function renderSentHistory() {
        const box = area('sent-list'); box.replaceChildren();
        updateCounters();
        if (!sentHistory.length) {
            line(box, '暂无已发送档案记录', 'muted');
            return;
        }
        for (const item of sentHistory) {
            const card = make('div', undefined, 'history-item');
            const head = make('div');
            head.style.cssText = 'display:flex;justify-content:space-between;font-size:10px;color:#EF4067;font-weight:900;margin-bottom:3px;';
            const tag = item.kind === 'discussion' ? '讨论' : (item.mode === 'auto' ? '自动弹幕' : '手动弹幕');
            head.append(make('span', `${tag} · 视频 ${fmtTime(item.videoTime)}`), make('span', item.sentAt));
            const txt = make('b', `「${item.text}」`);
            txt.style.cssText = 'display:block;font-size:12px;color:#78232C;';
            card.append(head, txt);
            if (item.sourceText) {
                card.appendChild(make('div', `素材参考：${item.sourceText}`, 'orig'));
            }
            box.appendChild(card);
        }
    }

    function recordSentItem({ text, sourceText = '', kind = 'danmu', mode = 'auto' }) {
        totalSentCount++;
        if (kind === 'discussion') {
            discussSentCount++;
        }
        sentHistory.unshift({
            text,
            sourceText,
            kind,
            mode,
            videoTime: currentVideoTime(),
            sentAt: new Date().toLocaleTimeString('zh-CN', { hour12: false })
        });
        if (sentHistory.length > 100) sentHistory.length = 100;
        renderSentHistory();
    }

    function dispatchDraft(idx = 0, manual = false) {
        if (!draftQueue.length) return false;
        const item = draftQueue[idx];
        if (!item) return false;
        const res = sendDanmuToPage(item.text);
        if (!res.ok) {
            pipeStatus.textContent = '⚠ 发送受阻：' + res.reason;
            return false;
        }
        draftQueue.splice(idx, 1);
        recordSentItem({
            text: item.text,
            sourceText: item.source?.text || '',
            kind: 'danmu',
            mode: manual ? 'manual' : 'auto'
        });
        pipeStatus.textContent = `✓ 已${manual ? '手动' : '自动'}发送弹幕：「${item.text}」`;
        renderDraftQueue();
        return true;
    }

    // ─── 写讨论与讨论周期抽离模块 ───
    function createDiscussionAndLoopModule(deps) {
        const {
            generateText,
            validateText,
            getSamples,
            sendDiscussion,
            canRun,
            onStatus
        } = deps;

        let loopTimer = null;
        let running = false;
        let nextLoopAt = 0;
        let phaseText = '待机中';
        let lastOutcome = '';

        function setDiscussLabel(text) {
            if (discussStatusEl) {
                discussStatusEl.textContent = `讨论状态：已写 ${discussSentCount} 条 · ${text}`;
            }
        }

        function refreshStatus() {
            if (!running) {
                setDiscussLabel(phaseText || '待机中');
                return;
            }
            if (episodeEndLock) {
                setDiscussLabel('片尾暂停');
                return;
            }
            if (!discussToggle?.checked) {
                setDiscussLabel('自动写讨论已关');
                return;
            }
            if (bigLoopBusy) {
                setDiscussLabel(phaseText || '进行中…');
                return;
            }
            if (!isLlmEngineReady()) {
                setDiscussLabel('等模型就绪');
                return;
            }
            if (inWriteQuietWindow()) {
                const quietLeft = Math.max(1, Math.ceil((ROLLING.writeQuietWindowMs - (Date.now() - antiRiskState.lastWriteAt)) / 1000));
                setDiscussLabel(`防风控静默 (${quietLeft}s)`);
                return;
            }
            const poolLen = (getSamples() || []).length;
            if (poolLen < ROLLING.minFreshSamplesForDiscussion) {
                setDiscussLabel(`素材不足 (${poolLen}/${ROLLING.minFreshSamplesForDiscussion})`);
                return;
            }
            const secLeft = Math.max(0, Math.ceil((nextLoopAt - Date.now()) / 1000));
            const suffix = lastOutcome ? ` · ${lastOutcome}` : '';
            setDiscussLabel(`${secLeft}s 后准备写${suffix}`);
        }

        function pickSamples(count = 3) {
            const pool = getSamples() || [];
            if (!pool.length) return ['好看', '继续追', '氛围不错'];
            const picked = [];
            const copy = [...pool];
            while (picked.length < count && copy.length) {
                const idx = Math.floor(Math.random() * copy.length);
                picked.push(copy.splice(idx, 1)[0]);
            }
            return picked;
        }

        async function runOnce(manual = false) {
            if (!manual && (!running || !canRun())) return false;
            if (bigLoopBusy) {
                if (manual) onStatus?.('⚠ 写讨论正在执行中，请稍候');
                return false;
            }
            if (!manual && inWriteQuietWindow()) {
                refreshStatus();
                return false;
            }

            const recentPool = getSamples() || [];
            if (!manual && recentPool.length < ROLLING.minFreshSamplesForDiscussion) {
                refreshStatus();
                return false;
            }

            bigLoopBusy = true;
            phaseText = '正在生成草稿…';
            refreshStatus();
            try {
                const samples = pickSamples(3);
                const sampleTexts = samples.map(s => s.text || s).filter(Boolean);
                if (!sampleTexts.length) {
                    lastOutcome = '无可用素材';
                    return false;
                }

                onStatus?.(`✎ 正在生成剧情讨论（参考 ${sampleTexts.length} 条弹幕）…`);
                const res = await generateText({
                    mode: 'discussion',
                    sourceTexts: sampleTexts
                });
                const checked = validateText(res.raw, {
                    mode: 'discussion',
                    sourceTexts: sampleTexts,
                    sourceRow: samples[0]
                });
                if (!checked.ok || !checked.drafts.length) {
                    lastOutcome = '校验未过';
                    onStatus?.('⚠ 讨论草稿未通过校验，本轮跳过');
                    return false;
                }
                const draftText = checked.drafts[0].text;
                phaseText = '正在发送讨论…';
                refreshStatus();

                const sent = await sendDiscussion(draftText);
                if (sent?.ok) {
                    recordSentItem({
                        text: draftText,
                        sourceText: sampleTexts.join('；'),
                        kind: 'discussion',
                        mode: manual ? 'manual' : 'auto'
                    });
                    lastOutcome = '刚发1条';
                    onStatus?.(`✓ 已发布讨论：「${draftText}」`);
                    return true;
                }
                lastOutcome = '发送跳过';
                onStatus?.('⚠ 讨论发送跳过：' + (sent?.reason || '未找到可用输入框/按钮'));
                return false;
            } catch (err) {
                lastOutcome = '异常跳过';
                onStatus?.('⚠ 写讨论异常跳过：' + String(err?.message || err));
                showDiagnostic(err, {
                    stage: 'discussion.runOnce',
                    modelId: llmSession.provider?.cfg?.modelId,
                    mirrorBase: llmSession.provider?.cfg?.mirrorBase
                });
                return false;
            } finally {
                bigLoopBusy = false;
                phaseText = '待机中';
                refreshStatus();
            }
        }

        function scheduleNext() {
            if (loopTimer) clearTimeout(loopTimer);
            if (!running) return;
            const waitMs = getBigLoopIntervalMs();
            nextLoopAt = Date.now() + waitMs;
            refreshStatus();
            loopTimer = setTimeout(async () => {
                if (!running) return;
                if (canRun() && discussToggle?.checked && isLlmEngineReady()) {
                    await runOnce(false);
                }
                scheduleNext();
            }, waitMs);
        }

        function start() {
            running = true;
            phaseText = '已启动';
            scheduleNext();
        }

        function stop() {
            running = false;
            if (loopTimer) {
                clearTimeout(loopTimer);
                loopTimer = null;
            }
            nextLoopAt = 0;
            bigLoopBusy = false;
            phaseText = '已停止';
            refreshStatus();
        }

        return { start, stop, runOnce, refreshStatus };
    }

    const discussionLoop = createDiscussionAndLoopModule({
        generateText: ctx => llmSession.provider.generate(ctx),
        validateText: validateRewriteText,
        getSamples: () => buffer.get().slice(-15),
        sendDiscussion: sendDiscussionToPage,
        canRun: () => pipelineRunning && !episodeEndLock,
        onStatus: msg => {
            if (pipeStatus) pipeStatus.textContent = msg;
        }
    });

    function stepScan() {
        const found = collect();
        const vt = currentVideoTime();
        const fresh = buffer.ingest(found.items, Date.now(), vt);
        if (fresh.length) {
            archive.merge(fresh.map(r => ({ ...r, videoTime: Number.isFinite(r.videoTime) ? r.videoTime : 0 })));
        }
        updateCounters();
    }

    // ─── 按需即时改写：只维护 1 条 12 秒内最新画面的热备弹幕 ───
    function pruneExpiredDrafts() {
        const now = Date.now();
        const before = draftQueue.length;
        draftQueue = draftQueue.filter(d => now - d.createdAt <= ROLLING.ttlMs);
        if (draftQueue.length !== before) renderDraftQueue();
    }

    async function rewriteLoop() {
        if (!pipelineRunning) return;
        pruneExpiredDrafts();

        if (episodeEndLock || bigLoopBusy || inWriteQuietWindow() || !isLlmEngineReady()) {
            rewriteTimer = setTimeout(rewriteLoop, 1000);
            return;
        }

        const timeToSend = nextSendAt - Date.now();
        if (draftQueue.length >= ROLLING.capacity || timeToSend > ROLLING.leadTimeMs) {
            rewriteTimer = setTimeout(rewriteLoop, 400);
            return;
        }

        const now = Date.now();
        const freshLiveRows = buffer.get()
            .filter(r => now - r.at <= 6000 && !attemptedKeys.has(r.key) && r.text.length >= 2 && r.text.length <= 35)
            .sort((a, b) => b.at - a.at);

        const picked = freshLiveRows[0];
        if (!picked) {
            antiRiskState.consecutiveEmptyPolls = Math.min(8, antiRiskState.consecutiveEmptyPolls + 1);
            const backoffMs = Math.min(2500, 500 + antiRiskState.consecutiveEmptyPolls * 250);
            pipeStatus.textContent = '✎ 等待当前画面飘过新弹幕…';
            rewriteTimer = setTimeout(rewriteLoop, backoffMs);
            return;
        }
        antiRiskState.consecutiveEmptyPolls = 0;

        const ep = activeEpisode || 'ep:live';
        const ref = currentVideoTime() ?? 0;
        const ctx = { mode: 'rewrite', key: picked.key, episode: ep, refTime: ref, sourceTexts: [picked.text], sourceRow: picked };
        attemptedKeys.add(ctx.key);

        const mySeq = ++runSeq;
        pipeStatus.textContent = `✎ 正在即时改写：「${picked.text.slice(0, 18)}」`;
        try {
            const res = await llmSession.provider.generate(ctx);
            if (!pipelineRunning || mySeq !== runSeq) return;
            const checked = validateRewriteText(res.raw, ctx);
            if (checked.ok && checked.drafts.length) {
                const d = checked.drafts[0];
                if (!sentHistory.some(x => rollingDuplicate(x.text, d.text))) {
                    draftQueue = [{ ...d, createdAt: Date.now() }];
                    renderDraftQueue();
                    pipeStatus.textContent = `✎ 热备已就绪 (${Math.round(res.metrics?.totalMs || 0)}ms)，倒计时结束自动发送`;
                }
            }
        } catch (err) {
            if (pipelineRunning) {
                pipeStatus.textContent = '⚠ 即时改写跳过：' + String(err?.message || err);
                showDiagnostic(err, {
                    stage: 'rewriteLoop',
                    modelId: llmSession.provider?.cfg?.modelId,
                    mirrorBase: llmSession.provider?.cfg?.mirrorBase
                });
            }
        }
        if (pipelineRunning) rewriteTimer = setTimeout(rewriteLoop, 500);
    }

    function startTimers() {
        pushLog('loop', 'startTimers');
        if (timer) clearInterval(timer);
        stepScan();
        timer = setInterval(stepScan, 1000);

        if (clickerTimer) clearInterval(clickerTimer);
        clickerTimer = setInterval(runClickerScan, clickConfig.INTERVAL);

        nextSendAt = Date.now() + 5000;
        if (sendTimer) clearInterval(sendTimer);
        sendTimer = setInterval(() => {
            if (!pipelineRunning) return;
            discussionLoop.refreshStatus();
            if (episodeEndLock) {
                countdownEl.textContent = '片尾';
                return;
            }
            pruneExpiredDrafts();
            const autoOn = area('auto-send-toggle').checked;
            if (!autoOn) {
                countdownEl.textContent = '已关';
                return;
            }
            const left = Math.max(0, Math.ceil((nextSendAt - Date.now()) / 1000));
            countdownEl.textContent = `${left}s`;
            if (Date.now() >= nextSendAt) {
                if (draftQueue.length) {
                    dispatchDraft(0, false);
                    nextSendAt = Date.now() + getNextIntervalMs();
                } else {
                    nextSendAt = Date.now() + 1000;
                }
            }
        }, 400);

        if (rewriteTimer) clearTimeout(rewriteTimer);
        rewriteTimer = setTimeout(rewriteLoop, 300);

        discussionLoop.start();
    }

    function stopAll({ keepModel = false } = {}) {
        pushLog('loop', `stopAll keepModel=${keepModel}`);
        pipelineRunning = false;
        discussionLoop.stop();
        if (timer) { clearInterval(timer); timer = null; }
        if (clickerTimer) { clearInterval(clickerTimer); clickerTimer = null; }
        if (sendTimer) { clearInterval(sendTimer); sendTimer = null; }
        if (rewriteTimer) { clearTimeout(rewriteTimer); rewriteTimer = null; }

        if (!keepModel) {
            llmSession.token++;
            if (llmSession.provider) { try { llmSession.provider.close(); } catch { } llmSession.provider = null; }
            llmSession.state = 'disabled';
            area('llm-model').disabled = false;
            mirrorInput.disabled = false;
            pipeStatus.textContent = '✎ 流水线、写讨论、点赞器与本地模型已全部停止。';
        } else {
            pipeStatus.textContent = '⏱ 剧集接近尾声或切集中，已暂停发送与点赞，保留本地模型。';
        }

        dot.classList.remove('active');
        if (sysLabelEl) sysLabelEl.textContent = keepModel ? 'EPISODE PAUSE' : 'SYSTEM STANDBY';
        statusEl.textContent = keepModel ? '切集暂停' : '已停止';
        countdownEl.textContent = '--s';
        q('[data-a="start-all"]').disabled = false;
        q('[data-a="stop-all"]').disabled = true;
    }

    async function startAll() {
        if (pipelineRunning) return;
        clearDiagnostic();
        episodeEndLock = false;
        pipelineRunning = true;
        const size = area('llm-model').value;
        const mirrorVal = normalizeMirrorBase(mirrorInput.value);
        mirrorInput.value = mirrorVal;
        try { localStorage.setItem('iqiyi_danmu_hf_mirror', mirrorVal); } catch { }

        const cfg = generationConfig(size, mirrorVal);
        const needsLlm = Boolean(
            discussToggle?.checked || area('auto-send-toggle')?.checked
        );
        pushLog('startAll', `size=${size} needsLlm=${needsLlm} mirror=${cfg.mirrorBase || '(官方默认)'}`);

        const token = ++llmSession.token;
        dot.classList.add('active');
        if (sysLabelEl) sysLabelEl.textContent = 'SYSTEM ONLINE';
        q('[data-a="start-all"]').disabled = true;
        q('[data-a="stop-all"]').disabled = false;
        area('llm-model').disabled = true;
        mirrorInput.disabled = true;
        startTimers();

        if (!needsLlm) {
            llmSession.state = 'disabled';
            statusEl.textContent = '运行中 · 仅弹幕/点赞';
            pipeStatus.textContent = '✎ 未启用模型依赖任务，已跳过本地模型加载（仅执行点赞）';
            discussionLoop.refreshStatus();
            return;
        }

        if (isLlmEngineReady() && llmSession.provider.cfg?.modelId === cfg.modelId && llmSession.provider.cfg?.mirrorBase === cfg.mirrorBase) {
            statusEl.textContent = `运行中 · ${size}`;
            pipeStatus.textContent = `✎ 本地模型已就绪，继续执行改写 + 写讨论 + 讨论周期`;
            discussionLoop.refreshStatus();
            return;
        }

        statusEl.textContent = '加载模型中…';
        discussionLoop.refreshStatus();
        try {
            const provider = new GenerationProvider(() => createGenerationWorker(cfg), p => {
                if (token !== llmSession.token) return;
                if (p.stage === 'loading') {
                    const pct = Number.isFinite(p.progress) ? Math.round(p.progress * 100) + '%' : '';
                    pipeStatus.textContent = `✎ 正在加载本地 ${size} 模型 ${pct} ${p.text || ''}`.trim();
                }
            });
            llmSession.provider = provider;
            llmSession.state = 'loading';
            const info = await provider.init();
            if (token !== llmSession.token) { provider.close(); return; }
            llmSession.state = 'ready';
            statusEl.textContent = `运行中 · ${size}`;
            pipeStatus.textContent = `✎ 本地 WebGPU 模型就绪 (${Math.round(info.loadMs)}ms)，临发即时热备已激活`;
            discussionLoop.refreshStatus();
        } catch (err) {
            if (token !== llmSession.token) return;
            llmSession.state = 'error';
            statusEl.textContent = '模型加载失败';
            pipeStatus.textContent = '⚠ 本地模型加载失败：' + String(err?.message || err);
            showDiagnostic(err, {
                stage: 'startAll.init',
                modelId: cfg.modelId,
                mirrorBase: cfg.mirrorBase
            });
            q('[data-a="start-all"]').disabled = false;
            area('llm-model').disabled = false;
            mirrorInput.disabled = false;
            discussionLoop.refreshStatus();
        }
    }

    window.addEventListener('unhandledrejection', event => {
        const reason = event?.reason;
        if (!reason) return;
        const msg = reason?.message || String(reason);
        const stack = reason?.stack ? String(reason.stack) : '';

        if (/127\.0\.0\.1:164\d*/.test(msg) || /127\.0\.0\.1:164\d*/.test(stack) || /qysdk/i.test(stack)) {
            return;
        }

        if (pipeStatus && (pipelineRunning || llmSession.state === 'loading' || llmSession.state === 'error')) {
            pipeStatus.textContent = '⚠ 未捕获异步错误：' + msg;
        }
        showDiagnostic(reason instanceof Error ? reason : new Error(msg), {
            stage: 'unhandledrejection',
            modelId: llmSession.provider?.cfg?.modelId,
            mirrorBase: llmSession.provider?.cfg?.mirrorBase
        });
    });

    // ─── 剧集进度与切集自动恢复监听 ───
    let lastEpisodeKey = `${location.pathname}|${document.title}`;

    function bindVideoProgressWatch() {
        if (videoWatchTimer) clearInterval(videoWatchTimer);
        videoWatchTimer = setInterval(() => {
            const currentEpisodeKey = `${location.pathname}|${document.title}`;
            if (currentEpisodeKey !== lastEpisodeKey) {
                lastEpisodeKey = currentEpisodeKey;
                resetEpisodeAntiRiskState('episode-changed');
            }

            const v = boundPlayer || findPlayer();
            if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
            const remainSec = v.duration - v.currentTime;

            if (remainSec <= 20 && pipelineRunning && !episodeEndLock) {
                episodeEndLock = true;
                stopAll({ keepModel: true });
            }

            if (episodeEndLock && v.currentTime < 4 && v.duration > 30) {
                if (delayStartTask) return;
                delayStartTask = setTimeout(() => {
                    delayStartTask = null;
                    const cleanTitle = document.title.replace(/\s+/g, '');
                    resetEpisodeAntiRiskState('episode-auto-next');
                    if (!EPISODE_KEYWORD || cleanTitle.includes(EPISODE_KEYWORD)) {
                        startAll();
                    }
                }, 6000);
            }
        }, 1000);
    }

    // ─── 标签页切换、最小化与面板拖拽 ───
    for (const tabBtn of ui.querySelectorAll('[data-tab]')) {
        tabBtn.onclick = () => {
            const target = tabBtn.dataset.tab;
            for (const b of ui.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b === tabBtn));
            for (const v of ui.querySelectorAll('[data-view]')) v.hidden = v.dataset.view !== target;
        };
    }
    const minBtn = q('[data-a="min"]'), boxBtn = q('[data-a="box"]'), closeMinBtn = q('[data-a="close-min"]'), bodyEl = area('body');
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
        const draftList = area('draft-list');
        const sentList = area('sent-list');
        if (draftList) draftList.style.maxHeight = draftList.style.maxHeight === '280px' ? '185px' : '280px';
        if (sentList) sentList.style.maxHeight = sentList.style.maxHeight === '380px' ? '280px' : '380px';
    };

    const headerEl = q('header');
    let drag = null;
    headerEl.addEventListener('pointerdown', e => {
        if (e.target.closest('button')) return;
        const r = panel.getBoundingClientRect();
        drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
        headerEl.setPointerCapture(e.pointerId);
    });
    headerEl.addEventListener('pointermove', e => {
        if (!drag) return;
        const x = Math.max(6, Math.min(innerWidth - panel.offsetWidth - 6, e.clientX - drag.dx));
        const y = Math.max(6, Math.min(innerHeight - panel.offsetHeight - 6, e.clientY - drag.dy));
        panel.style.left = x + 'px'; panel.style.top = y + 'px'; panel.style.right = 'auto'; panel.style.bottom = 'auto';
    });
    headerEl.addEventListener('pointerup', () => { drag = null; });

    q('[data-a="start-all"]').onclick = () => startAll();
    q('[data-a="stop-all"]').onclick = () => stopAll({ keepModel: false });
    q('[data-a="clear-queue"]').onclick = () => { draftQueue = []; renderDraftQueue(); };
    q('[data-a="clear-sent"]').onclick = () => {
        sentHistory = [];
        discussSentCount = 0;
        totalSentCount = 0;
        renderSentHistory();
        discussionLoop.refreshStatus();
    };
    q('[data-a="run-discuss-now"]').onclick = async () => {
        if (!isLlmEngineReady()) {
            pipeStatus.textContent = '⚠ 本地 WebGPU 模型尚未就绪，请先启动流水线并等待加载完成';
            return;
        }
        await discussionLoop.runOnce(true);
    };
    q('[data-a="copy-diag"]').onclick = async () => {
        const text = lastDiagnosticText || diagPre?.textContent || '';
        if (!text) return;
        try {
            await navigator.clipboard.writeText(text);
            pipeStatus.textContent = '✓ 已复制诊断详情、GPU 摘要与最近日志';
        } catch {
            pipeStatus.textContent = 'ℹ 请长按诊断框文本手动复制';
        }
    };
    q('[data-a="clear-diag"]').onclick = () => clearDiagnostic();

    bindVideoProgressWatch();
    renderDraftQueue();
    renderSentHistory();
    discussionLoop.refreshStatus();
})();