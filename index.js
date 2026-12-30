/**
 * 鱼的记忆 (Fish Memory) - SillyTavern 剧情便笺扩展 & 酒馆助手双模式脚本
 * 支持：酒馆助手 (JS-Slash-Runner) 直接导入 / 作为标准 SillyTavern 第三方扩展运行
 */
(() => {
    'use strict';

    const mainWin = (window.parent && window.parent !== window) ? window.parent : window;
    const mainDoc = mainWin.document;
    const isIframeMode = mainWin !== window;

    // 热重载保护：若已有旧实例，先完整清理
    if (typeof mainWin.__fishMemoryCleanup === 'function') {
        try {
            mainWin.__fishMemoryCleanup();
        } catch (err) {
            console.warn('[鱼的记忆] 清理旧实例失败:', err);
        }
    }

    const MODULE_NAME = 'fish_memory';
    const DATA_FILE_NAME = 'fish_memory_data.json';
    const LOCAL_CACHE_KEY = 'fish_memory_cache_v1';
    const DRAFT_FOLDER_ID = '__fm_draft_current__';
    const VIEW_STARRED = '__fm_view_starred__';
    const VIEW_RECENT = '__fm_view_recent__';
    const BE_BTN_ID = 'fish-memory-save';
    const ACTION_ID = 'fish-memory:open';

    const THEMES = [
        { id: 'tavern', name: '跟随酒馆', desc: '贴合当前主题', swatches: ['#4a5568', '#2d3748', '#a0aec0'] },
        { id: 'deep-ink', name: '深海墨蓝', desc: '静谧护眼深色', swatches: ['#0d1626', '#16243a', '#5db7ff'] },
        { id: 'warm-cafe', name: '木调咖啡馆', desc: '温润复古暖棕', swatches: ['#221813', '#32241c', '#d89250'] },
        { id: 'cream-paper', name: '奶油手账纸', desc: '温柔暖米浅色', swatches: ['#fbf6ec', '#fffdf8', '#c47b47'] },
        { id: 'sky-mist', name: '晴空云雾', desc: '清透毛玻璃浅色', swatches: ['#eaf4ff', '#ffffff', '#3b8eea'] },
    ];

    const DEFAULT_SETTINGS = {
        showFab: true,
        fabPos: null,       // 电脑端悬浮球位置 { leftPct, topPct }
        fabPosMobile: null, // 手机端悬浮球位置 { leftPct, topPct }
        theme: 'tavern',
        enableSelection: true,
        selectionMode: 'popup', // 'popup' | 'instant'
        windowRect: null, // { left, top, width, height }
    };

    const FISH_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M6.5 12c2.5-4.2 7.2-5.4 12.2-3.2 1.1.5 1.8 1.8 1.8 3.2s-.7 2.7-1.8 3.2c-5 2.2-9.7 1-12.2-3.2Z"/>
        <path d="M6.5 12 3 8.8v6.4L6.5 12Z"/>
        <path d="M12.2 8.2c.6-1.5 1.7-2.2 3-2.2-.3 1.1-.1 2 .5 2.7"/>
        <circle cx="16.4" cy="11.2" r="0.9" fill="currentColor" stroke="none"/>
    </svg>`;

    // =========================================================================
    // 工具函数
    // =========================================================================
    function getST() {
        try {
            return mainWin.SillyTavern?.getContext?.() || null;
        } catch {
            return null;
        }
    }

    function notify(msg, type = 'info') {
        const t = mainWin.toastr;
        if (t && typeof t[type] === 'function') {
            t[type](msg, '鱼的记忆');
        } else {
            console.log(`[鱼的记忆] ${msg}`);
        }
    }

    function genId(prefix) {
        return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    }

    function stripJsonl(name) {
        return String(name || '').replace(/\.jsonl$/i, '').trim();
    }

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatTime(ts) {
        if (!ts) return '';
        const d = new Date(ts);
        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const sameDay = d.getFullYear() === now.getFullYear()
            && d.getMonth() === now.getMonth()
            && d.getDate() === now.getDate();
        if (sameDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
        if (d.getFullYear() === now.getFullYear()) {
            return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
        }
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }

    function makeAutoTitle(text) {
        const clean = String(text || '').replace(/\s+/g, ' ').trim();
        if (!clean) return '未命名便笺';
        return clean.length > 20 ? `${clean.slice(0, 20)}…` : clean;
    }

    function utf8ToBase64(str) {
        const bytes = new TextEncoder().encode(str);
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        return mainWin.btoa(binary);
    }

    function normalizeFileUrl(url) {
        if (!url) return '';
        if (/^https?:\/\//i.test(url) || url.startsWith('/')) return url;
        return `/${url}`;
    }

    async function copyText(text) {
        try {
            if (mainWin.navigator?.clipboard?.writeText && mainWin.isSecureContext) {
                await mainWin.navigator.clipboard.writeText(text);
                return true;
            }
        } catch {
            // fallback below
        }
        try {
            const ta = mainDoc.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
            mainDoc.body.appendChild(ta);
            ta.select();
            ta.setSelectionRange(0, text.length);
            const ok = mainDoc.execCommand('copy');
            ta.remove();
            return ok;
        } catch {
            return false;
        }
    }

    function getSafeBounds() {
        const bodyRect = mainDoc.body ? mainDoc.body.getBoundingClientRect() : null;
        const vv = mainWin.visualViewport;
        const candidatesW = [
            mainWin.innerWidth,
            mainDoc.documentElement?.clientWidth,
            bodyRect && bodyRect.width > 50 ? bodyRect.width : 0,
            vv?.width,
        ].filter(n => typeof n === 'number' && Number.isFinite(n) && n > 50);
        const candidatesH = [
            mainWin.innerHeight,
            mainDoc.documentElement?.clientHeight,
            bodyRect && bodyRect.height > 50 ? bodyRect.height : 0,
            vv?.height,
        ].filter(n => typeof n === 'number' && Number.isFinite(n) && n > 50);
        return {
            vw: candidatesW.length ? Math.floor(Math.min(...candidatesW)) : 360,
            vh: candidatesH.length ? Math.floor(Math.min(...candidatesH)) : 640,
        };
    }

    function isMobileViewport() {
        return getSafeBounds().vw <= 768;
    }

    // =========================================================================
    // 运行状态
    // =========================================================================
    const abortCtrl = new AbortController();
    const { signal } = abortCtrl;

    let store = createEmptyStore();
    let serverFilePath = '';
    let lastSyncStatus = '未同步';
    let saveTimer = null;
    let isPanelOpen = false;
    let isPanelMaximized = false;
    let activeFolderId = VIEW_RECENT;
    let activeNoteId = null;
    let activeView = 'notes'; // 'notes' | 'settings'
    let searchQuery = '';
    let searchScope = 'all'; // 'all' | 'folder'
    let mobileSidebarOpen = false;
    let mobileEditing = false;
    let expandedOwners = new Set();
    let draggedNoteId = null;

    // 聊天输入框光标追踪（保证插入时不覆盖原有输入）
    let savedCursor = { start: null, end: null, valid: false };

    // 划词相关状态
    let selDebounce = null;
    let lastSelectionText = '';
    let lastSelectionRange = null;
    let rangeStartAnchor = null; // { mesEl, mesId, range, snippet }
    let beRemoveBtn = null;
    let actionReg = null;
    let stEventHandlers = [];

    function createEmptyStore() {
        return {
            schemaVersion: 1,
            updatedAt: 0,
            settings: { ...DEFAULT_SETTINGS },
            folders: [],
            notes: [],
        };
    }

    function normalizeStore(raw) {
        const base = createEmptyStore();
        if (!raw || typeof raw !== 'object') return base;
        base.schemaVersion = 1;
        base.updatedAt = Number(raw.updatedAt) || 0;
        base.settings = {
            ...DEFAULT_SETTINGS,
            ...(raw.settings && typeof raw.settings === 'object' ? raw.settings : {}),
        };
        if (!THEMES.some(t => t.id === base.settings.theme)) {
            base.settings.theme = 'tavern';
        }
        base.folders = Array.isArray(raw.folders)
            ? raw.folders.filter(f => f && f.id).map(f => ({
                id: String(f.id),
                kind: f.kind === 'chat' ? 'chat' : 'custom',
                ownerType: ['character', 'group', 'root'].includes(f.ownerType) ? f.ownerType : 'root',
                ownerKey: String(f.ownerKey || ''),
                ownerName: String(f.ownerName || ''),
                name: String(f.name || '未命名文件夹'),
                boundChats: Array.isArray(f.boundChats) ? [...new Set(f.boundChats.filter(Boolean).map(String))] : [],
                boundIntegrityIds: Array.isArray(f.boundIntegrityIds) ? [...new Set(f.boundIntegrityIds.filter(Boolean).map(String))] : [],
                createdAt: Number(f.createdAt) || Date.now(),
                updatedAt: Number(f.updatedAt) || Date.now(),
            }))
            : [];
        const folderIds = new Set(base.folders.map(f => f.id));
        base.notes = Array.isArray(raw.notes)
            ? raw.notes.filter(n => n && n.id && folderIds.has(String(n.folderId))).map(n => ({
                id: String(n.id),
                folderId: String(n.folderId),
                title: String(n.title || ''),
                content: String(n.content || ''),
                remark: String(n.remark || ''),
                pinned: Boolean(n.pinned),
                createdAt: Number(n.createdAt) || Date.now(),
                updatedAt: Number(n.updatedAt) || Date.now(),
            }))
            : [];
        return base;
    }

    // =========================================================================
    // 获取酒馆当前聊天上下文
    // =========================================================================
    function getChatContext() {
        const ctx = getST();
        if (!ctx) return { inChat: false, ownerType: 'root', ownerKey: '', ownerName: '', avatarUrl: '', chatId: '', integrityId: '' };

        const rawChatId = (typeof ctx.getCurrentChatId === 'function' ? ctx.getCurrentChatId() : ctx.chatId) || ctx.chatId || '';
        const chatId = stripJsonl(rawChatId);
        const integrityId = String(ctx.chatMetadata?.integrity || '').trim();

        if (ctx.groupId) {
            const grp = Array.isArray(ctx.groups) ? ctx.groups.find(g => String(g.id) === String(ctx.groupId)) : null;
            return {
                inChat: Boolean(chatId),
                ownerType: 'group',
                ownerKey: String(ctx.groupId),
                ownerName: grp?.name || '群聊',
                avatarUrl: '',
                chatId,
                integrityId,
            };
        }

        if (ctx.characterId !== undefined && ctx.characterId !== null && Array.isArray(ctx.characters)) {
            const ch = ctx.characters[ctx.characterId];
            if (ch) {
                const avatar = ch.avatar || '';
                const avatarUrl = avatar
                    ? (typeof ctx.getThumbnailUrl === 'function'
                        ? ctx.getThumbnailUrl('avatar', avatar)
                        : `/thumbnail?type=avatar&file=${encodeURIComponent(avatar)}`)
                    : '';
                return {
                    inChat: Boolean(chatId),
                    ownerType: 'character',
                    ownerKey: avatar || ch.name || String(ctx.characterId),
                    ownerName: ch.name || '未命名角色',
                    avatarUrl,
                    chatId,
                    integrityId,
                };
            }
        }

        return { inChat: false, ownerType: 'root', ownerKey: '', ownerName: '', avatarUrl: '', chatId: '', integrityId: '' };
    }

    function resolveOwnerInfo(ownerType, ownerKey, fallbackName) {
        const ctx = getST();
        if (ownerType === 'character' && ctx && Array.isArray(ctx.characters)) {
            const ch = ctx.characters.find(c => c && (c.avatar === ownerKey || c.name === ownerKey));
            if (ch) {
                const avatarUrl = ch.avatar
                    ? (typeof ctx.getThumbnailUrl === 'function'
                        ? ctx.getThumbnailUrl('avatar', ch.avatar)
                        : `/thumbnail?type=avatar&file=${encodeURIComponent(ch.avatar)}`)
                    : '';
                return { name: ch.name || fallbackName || ownerKey, avatarUrl };
            }
        }
        if (ownerType === 'group' && ctx && Array.isArray(ctx.groups)) {
            const grp = ctx.groups.find(g => g && String(g.id) === String(ownerKey));
            if (grp) return { name: grp.name || fallbackName || '群聊', avatarUrl: '' };
        }
        return { name: fallbackName || ownerKey || '未命名', avatarUrl: '' };
    }

    function findFolderForChat(chatCtx) {
        if (!chatCtx || !chatCtx.inChat || !chatCtx.chatId) return null;
        const targetId = stripJsonl(chatCtx.chatId);
        const hasChatId = (f) => f.boundChats.some(c => stripJsonl(c) === targetId);

        // 1. 优先按同角色/同群聊 + 聊天文件名匹配
        let found = store.folders.find(f =>
            f.ownerType === chatCtx.ownerType
            && f.ownerKey === chatCtx.ownerKey
            && hasChatId(f));
        if (!found) {
            found = store.folders.find(hasChatId);
        }

        // 2. 若文件名被手动改掉未命中，则按酒馆聊天文件自带的永久 integrity 编号自动认回并同步新文件名
        if (!found && chatCtx.integrityId) {
            const hasIntId = (f) => Array.isArray(f.boundIntegrityIds) && f.boundIntegrityIds.includes(chatCtx.integrityId);
            found = store.folders.find(f =>
                f.ownerType === chatCtx.ownerType
                && f.ownerKey === chatCtx.ownerKey
                && hasIntId(f)) || store.folders.find(hasIntId);
            if (found && !hasChatId(found)) {
                found.boundChats.push(targetId);
                found.updatedAt = Date.now();
                scheduleSave();
            }
        } else if (found && chatCtx.integrityId) {
            // 顺手为旧版创建的文件夹补录永久 integrity 编号，防后续手动改文件名失联
            if (!Array.isArray(found.boundIntegrityIds)) found.boundIntegrityIds = [];
            if (!found.boundIntegrityIds.includes(chatCtx.integrityId)) {
                found.boundIntegrityIds.push(chatCtx.integrityId);
                scheduleSave();
            }
        }

        return found || null;
    }

    function ensureCurrentChatFolder(customName) {
        const chatCtx = getChatContext();
        if (!chatCtx.inChat || !chatCtx.chatId) return null;
        let folder = findFolderForChat(chatCtx);
        if (folder) {
            if (customName && customName.trim()) {
                folder.name = customName.trim();
                folder.updatedAt = Date.now();
                scheduleSave();
            }
            return folder;
        }
        const now = Date.now();
        folder = {
            id: genId('fld'),
            kind: 'chat',
            ownerType: chatCtx.ownerType,
            ownerKey: chatCtx.ownerKey,
            ownerName: chatCtx.ownerName,
            name: (customName && customName.trim()) || chatCtx.chatId,
            boundChats: [chatCtx.chatId],
            boundIntegrityIds: chatCtx.integrityId ? [chatCtx.integrityId] : [],
            createdAt: now,
            updatedAt: now,
        };
        store.folders.push(folder);
        expandedOwners.add(`${folder.ownerType}:${folder.ownerKey}`);
        scheduleSave();
        return folder;
    }

    // =========================================================================
    // 持久化存储（酒馆后台文件同步 + localStorage 极速兜底）
    // =========================================================================
    function getExtSettingsBucket() {
        const ctx = getST();
        if (!ctx?.extensionSettings) return null;
        if (!ctx.extensionSettings[MODULE_NAME] || typeof ctx.extensionSettings[MODULE_NAME] !== 'object') {
            ctx.extensionSettings[MODULE_NAME] = {};
        }
        return ctx.extensionSettings[MODULE_NAME];
    }

    function readLocalCache() {
        try {
            const raw = mainWin.localStorage.getItem(LOCAL_CACHE_KEY);
            if (!raw) return null;
            return normalizeStore(JSON.parse(raw));
        } catch {
            return null;
        }
    }

    function writeLocalCache() {
        try {
            mainWin.localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(store));
        } catch (err) {
            console.warn('[鱼的记忆] 写入本地缓存失败:', err);
        }
    }

    async function fetchServerData() {
        const ctx = getST();
        const bucket = getExtSettingsBucket();
        const candidates = [];
        if (bucket?.filePath) candidates.push(normalizeFileUrl(bucket.filePath));
        candidates.push(`/user/files/${DATA_FILE_NAME}`);

        // 也可尝试通过 /api/files/list 探测是否存在
        if (ctx?.getRequestHeaders) {
            try {
                const listRes = await mainWin.fetch('/api/files/list', {
                    method: 'POST',
                    headers: ctx.getRequestHeaders(),
                    body: JSON.stringify({ prefix: DATA_FILE_NAME }),
                });
                if (listRes.ok) {
                    const files = await listRes.json();
                    if (Array.isArray(files) && files.includes(DATA_FILE_NAME) && !candidates.includes(`/user/files/${DATA_FILE_NAME}`)) {
                        candidates.unshift(`/user/files/${DATA_FILE_NAME}`);
                    }
                }
            } catch {
                // 旧版酒馆无 /api/files/list，直接走候选路径
            }
        }

        const tried = new Set();
        for (const url of candidates) {
            if (!url || tried.has(url)) continue;
            tried.add(url);
            try {
                const res = await mainWin.fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
                if (!res.ok) continue;
                const json = await res.json();
                serverFilePath = url;
                lastSyncStatus = `已从酒馆后台同步 (${formatTime(Date.now())})`;
                return normalizeStore(json);
            } catch {
                // 继续尝试下一个候选路径
            }
        }
        return null;
    }

    async function uploadServerData(silent = true) {
        const ctx = getST();
        if (!ctx?.getRequestHeaders) return false;
        try {
            const payload = JSON.stringify(store);
            const res = await mainWin.fetch('/api/files/upload', {
                method: 'POST',
                headers: ctx.getRequestHeaders(),
                body: JSON.stringify({
                    name: DATA_FILE_NAME,
                    data: utf8ToBase64(payload),
                }),
            });
            if (!res.ok) {
                throw new Error(`HTTP ${res.status}`);
            }
            const body = await res.json();
            if (body?.path) {
                serverFilePath = normalizeFileUrl(body.path);
                const bucket = getExtSettingsBucket();
                if (bucket) {
                    bucket.filePath = serverFilePath;
                    bucket.showFab = store.settings.showFab;
                    bucket.theme = store.settings.theme;
                    ctx.saveSettingsDebounced?.();
                }
            }
            lastSyncStatus = `已同步到酒馆后台 (${formatTime(Date.now())})`;
            updateSyncStatusEl();
            return true;
        } catch (err) {
            console.warn('[鱼的记忆] 同步酒馆后台文件失败:', err);
            lastSyncStatus = '仅保存在当前浏览器（后台同步失败）';
            updateSyncStatusEl();
            if (!silent) notify('同步到酒馆后台失败，数据已安全保存在本地。', 'warning');
            return false;
        }
    }

    function scheduleSave(immediate = false) {
        store.updatedAt = Date.now();
        writeLocalCache();
        const bucket = getExtSettingsBucket();
        if (bucket) {
            bucket.showFab = store.settings.showFab;
            bucket.theme = store.settings.theme;
            getST()?.saveSettingsDebounced?.();
        }
        if (saveTimer) clearTimeout(saveTimer);
        if (immediate) {
            uploadServerData(true);
        } else {
            saveTimer = setTimeout(() => {
                saveTimer = null;
                uploadServerData(true);
            }, 500);
        }
    }

    async function loadInitialData() {
        const localData = readLocalCache();
        const serverData = await fetchServerData();

        if (serverData && localData) {
            if (serverData.updatedAt >= localData.updatedAt) {
                store = serverData;
                writeLocalCache();
            } else {
                store = localData;
                uploadServerData(true);
            }
        } else if (serverData) {
            store = serverData;
            writeLocalCache();
        } else if (localData) {
            store = localData;
            uploadServerData(true);
        } else {
            store = createEmptyStore();
            const bucket = getExtSettingsBucket();
            if (bucket && typeof bucket.showFab === 'boolean') {
                store.settings.showFab = bucket.showFab;
            }
            if (bucket && bucket.theme && THEMES.some(t => t.id === bucket.theme)) {
                store.settings.theme = bucket.theme;
            }
        }
        applyTheme();
        applyFabPosition();
        syncFabVisibility();
        syncExtSettingsUI();
    }

    // =========================================================================
    // 样式注入（5套皮肤 + 电脑浮窗 + 安卓/iOS 移动端自适应）
    // =========================================================================
    const STYLES = `
/* ========== 鱼的记忆 核心主题变量 ========== */
.fm-root, .fm-themed {
    --fm-bg: var(--SmartThemeBlurTintColor, rgba(24, 26, 34, 0.94));
    --fm-bg-solid: var(--SmartThemeBlurTintColor, #1a1d26);
    --fm-surface: rgba(128, 128, 128, 0.12);
    --fm-surface-hover: rgba(128, 128, 128, 0.22);
    --fm-card: rgba(128, 128, 128, 0.10);
    --fm-border: var(--SmartThemeBorderColor, rgba(255, 255, 255, 0.14));
    --fm-text: var(--SmartThemeBodyColor, #e8eaf0);
    --fm-muted: var(--SmartThemeEmColor, rgba(200, 206, 220, 0.72));
    --fm-accent: var(--SmartThemeQuoteColor, #5ea8ff);
    --fm-accent-soft: rgba(94, 168, 255, 0.18);
    --fm-accent-text: #ffffff;
    --fm-danger: #e25b5b;
    --fm-star: #f3b841;
    --fm-shadow: 0 18px 46px rgba(0, 0, 0, 0.42);
    --fm-blur: blur(16px);
    --fm-radius: 14px;
    --fm-input-bg: rgba(0, 0, 0, 0.22);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    color: var(--fm-text);
    box-sizing: border-box;
}
.fm-root *, .fm-themed * {
    box-sizing: border-box;
}

/* 深色1：深海墨蓝 */
.fm-theme-deep-ink {
    --fm-bg: rgba(13, 22, 38, 0.96);
    --fm-bg-solid: #0d1626;
    --fm-surface: rgba(31, 52, 82, 0.45);
    --fm-surface-hover: rgba(48, 79, 124, 0.55);
    --fm-card: rgba(22, 36, 58, 0.86);
    --fm-border: rgba(114, 167, 232, 0.22);
    --fm-text: #e6f0fb;
    --fm-muted: #8ea9c9;
    --fm-accent: #5db7ff;
    --fm-accent-soft: rgba(93, 183, 255, 0.18);
    --fm-accent-text: #071320;
    --fm-danger: #ff7676;
    --fm-star: #ffd166;
    --fm-shadow: 0 20px 52px rgba(3, 9, 20, 0.65);
    --fm-blur: blur(18px);
    --fm-input-bg: rgba(9, 16, 29, 0.72);
}

/* 深色2：木调咖啡馆 */
.fm-theme-warm-cafe {
    --fm-bg: rgba(34, 24, 19, 0.96);
    --fm-bg-solid: #221813;
    --fm-surface: rgba(74, 52, 39, 0.44);
    --fm-surface-hover: rgba(102, 72, 53, 0.56);
    --fm-card: rgba(49, 36, 28, 0.88);
    --fm-border: rgba(216, 165, 118, 0.22);
    --fm-text: #f4e8da;
    --fm-muted: #bda38c;
    --fm-accent: #d89250;
    --fm-accent-soft: rgba(216, 146, 80, 0.20);
    --fm-accent-text: #1f130c;
    --fm-danger: #e56b5f;
    --fm-star: #f2be54;
    --fm-shadow: 0 20px 52px rgba(14, 8, 5, 0.66);
    --fm-blur: blur(14px);
    --fm-input-bg: rgba(22, 15, 11, 0.68);
}

/* 浅色1：奶油手账纸 */
.fm-theme-cream-paper {
    --fm-bg: rgba(251, 246, 236, 0.98);
    --fm-bg-solid: #fbf6ec;
    --fm-surface: rgba(224, 208, 184, 0.34);
    --fm-surface-hover: rgba(214, 192, 160, 0.46);
    --fm-card: #fffdf8;
    --fm-border: rgba(168, 138, 104, 0.26);
    --fm-text: #3d3026;
    --fm-muted: #847261;
    --fm-accent: #c47b47;
    --fm-accent-soft: rgba(196, 123, 71, 0.16);
    --fm-accent-text: #ffffff;
    --fm-danger: #c94a4a;
    --fm-star: #d99526;
    --fm-shadow: 0 18px 46px rgba(82, 58, 32, 0.22);
    --fm-blur: blur(10px);
    --fm-input-bg: #fffcf5;
}

/* 浅色2：晴空云雾（毛玻璃） */
.fm-theme-sky-mist {
    --fm-bg: rgba(238, 246, 255, 0.84);
    --fm-bg-solid: #edf5ff;
    --fm-surface: rgba(255, 255, 255, 0.56);
    --fm-surface-hover: rgba(255, 255, 255, 0.82);
    --fm-card: rgba(255, 255, 255, 0.78);
    --fm-border: rgba(135, 182, 230, 0.38);
    --fm-text: #1c3147;
    --fm-muted: #5b7896;
    --fm-accent: #3b8eea;
    --fm-accent-soft: rgba(59, 142, 234, 0.15);
    --fm-accent-text: #ffffff;
    --fm-danger: #d9534f;
    --fm-star: #e5a123;
    --fm-shadow: 0 18px 48px rgba(34, 78, 128, 0.20);
    --fm-blur: blur(22px) saturate(1.35);
    --fm-input-bg: rgba(255, 255, 255, 0.84);
}

/* ========== 小鱼悬浮球 ========== */
#fm-fab {
    position: fixed;
    left: 12px;
    top: 12px;
    z-index: 10020;
    width: 46px;
    height: 46px;
    border-radius: 50%;
    border: 1px solid var(--fm-border);
    background: var(--fm-bg);
    backdrop-filter: var(--fm-blur);
    -webkit-backdrop-filter: var(--fm-blur);
    color: var(--fm-accent);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: grab;
    user-select: none;
    -webkit-user-select: none;
    touch-action: none;
    transition: transform 0.18s ease, box-shadow 0.18s ease, opacity 0.2s ease;
}
#fm-fab:hover {
    transform: scale(1.07);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.36);
}
#fm-fab.fm-dragging {
    cursor: grabbing;
    transform: scale(1.1);
    transition: none;
}
#fm-fab svg {
    width: 24px;
    height: 24px;
    pointer-events: none;
}
#fm-fab .fm-fab-dot {
    position: absolute;
    top: 6px;
    right: 6px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--fm-accent);
    box-shadow: 0 0 0 2px var(--fm-bg-solid);
    display: none;
}
#fm-fab.fm-has-notes .fm-fab-dot {
    display: block;
}
#fm-fab.fm-hidden {
    display: none !important;
}

/* ========== 背景遮罩（仅移动端或弹窗显示） ========== */
#fm-backdrop {
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100vh;
    height: 100dvh;
    z-index: 10030;
    background: rgba(0, 0, 0, 0.42);
    backdrop-filter: blur(2px);
    -webkit-backdrop-filter: blur(2px);
    display: none;
}
#fm-backdrop.fm-open {
    display: block;
}

/* ========== 主便笺窗口 ========== */
#fm-panel {
    position: fixed;
    z-index: 10040;
    width: 840px;
    height: 580px;
    min-width: 520px;
    min-height: 400px;
    max-width: calc(100vw - 24px);
    max-height: calc(100dvh - 24px);
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    background: var(--fm-bg);
    backdrop-filter: var(--fm-blur);
    -webkit-backdrop-filter: var(--fm-blur);
    border: 1px solid var(--fm-border);
    border-radius: var(--fm-radius);
    box-shadow: var(--fm-shadow);
    display: none;
    flex-direction: column;
    overflow: hidden;
}
#fm-panel.fm-open {
    display: flex;
}
#fm-panel.fm-positioned {
    transform: none;
}
#fm-panel.fm-maximized {
    left: 12px !important;
    top: 12px !important;
    width: calc(100vw - 24px) !important;
    height: calc(100dvh - 24px) !important;
    transform: none !important;
}

/* 顶部标题栏 */
.fm-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--fm-border);
    background: var(--fm-surface);
    user-select: none;
    -webkit-user-select: none;
    cursor: move;
    flex-shrink: 0;
}
.fm-brand {
    display: flex;
    align-items: center;
    gap: 7px;
    font-weight: 700;
    font-size: 15px;
    color: var(--fm-text);
    white-space: nowrap;
}
.fm-brand svg {
    width: 20px;
    height: 20px;
    color: var(--fm-accent);
    flex-shrink: 0;
}
.fm-header-spacer {
    flex: 1;
    min-width: 8px;
}
.fm-pill-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid var(--fm-border);
    background: var(--fm-card);
    color: var(--fm-text);
    font-size: 12px;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s;
    white-space: nowrap;
}
.fm-pill-btn:hover {
    background: var(--fm-surface-hover);
    border-color: var(--fm-accent);
}
.fm-pill-btn.fm-primary {
    background: var(--fm-accent);
    color: var(--fm-accent-text);
    border-color: transparent;
    font-weight: 600;
}
.fm-pill-btn.fm-primary:hover {
    filter: brightness(1.08);
}
.fm-icon-btn {
    width: 30px;
    height: 30px;
    border-radius: 8px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--fm-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    font-size: 13px;
    transition: background 0.15s, color 0.15s;
    flex-shrink: 0;
}
.fm-icon-btn:hover {
    background: var(--fm-surface-hover);
    color: var(--fm-text);
}
.fm-icon-btn.fm-active {
    background: var(--fm-accent-soft);
    color: var(--fm-accent);
}
.fm-icon-btn.fm-danger-btn:hover {
    background: rgba(226, 91, 91, 0.16);
    color: var(--fm-danger);
}
.fm-mobile-only {
    display: none !important;
}

/* 主体布局 */
.fm-body {
    flex: 1;
    display: flex;
    min-height: 0;
    position: relative;
    overflow: hidden;
}

/* 左侧文件夹树 */
.fm-sidebar {
    width: 228px;
    flex-shrink: 0;
    border-right: 1px solid var(--fm-border);
    background: var(--fm-surface);
    display: flex;
    flex-direction: column;
    min-height: 0;
}
.fm-search-wrap {
    padding: 10px 10px 8px;
    border-bottom: 1px solid var(--fm-border);
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.fm-search-box {
    display: flex;
    align-items: center;
    gap: 6px;
    background: var(--fm-input-bg);
    border: 1px solid var(--fm-border);
    border-radius: 9px;
    padding: 0 8px;
    height: 32px;
}
.fm-search-box:focus-within {
    border-color: var(--fm-accent);
}
.fm-search-box i {
    color: var(--fm-muted);
    font-size: 12px;
}
.fm-search-box input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--fm-text);
    font-size: 13px;
}
.fm-search-clear {
    border: none;
    background: transparent;
    color: var(--fm-muted);
    cursor: pointer;
    padding: 2px;
    font-size: 12px;
}
.fm-search-scope {
    display: flex;
    gap: 4px;
}
.fm-scope-chip {
    flex: 1;
    padding: 3px 6px;
    font-size: 11px;
    border-radius: 6px;
    border: 1px solid var(--fm-border);
    background: transparent;
    color: var(--fm-muted);
    cursor: pointer;
    text-align: center;
}
.fm-scope-chip.fm-active {
    background: var(--fm-accent-soft);
    color: var(--fm-accent);
    border-color: var(--fm-accent);
    font-weight: 600;
}

.fm-tree {
    flex: 1;
    overflow-y: auto;
    padding: 8px 8px 16px;
    display: flex;
    flex-direction: column;
    gap: 4px;
}
.fm-tree-section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 6px 4px;
    font-size: 11px;
    font-weight: 700;
    color: var(--fm-muted);
    letter-spacing: 0.4px;
}
.fm-tree-add-btn {
    border: none;
    background: transparent;
    color: var(--fm-muted);
    cursor: pointer;
    padding: 2px 5px;
    border-radius: 5px;
    font-size: 11px;
    display: inline-flex;
    align-items: center;
    gap: 3px;
}
.fm-tree-add-btn:hover {
    background: var(--fm-surface-hover);
    color: var(--fm-accent);
}

.fm-owner-group {
    display: flex;
    flex-direction: column;
    gap: 2px;
}
.fm-owner-row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 7px;
    border-radius: 8px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    color: var(--fm-text);
    transition: background 0.14s;
}
.fm-owner-row:hover {
    background: var(--fm-surface-hover);
}
.fm-owner-caret {
    width: 14px;
    font-size: 10px;
    color: var(--fm-muted);
    text-align: center;
    transition: transform 0.15s;
}
.fm-owner-row.fm-expanded .fm-owner-caret {
    transform: rotate(90deg);
}
.fm-owner-avatar {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    object-fit: cover;
    flex-shrink: 0;
    border: 1px solid var(--fm-border);
    background: var(--fm-card);
}
.fm-owner-avatar-placeholder {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--fm-accent-soft);
    color: var(--fm-accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 10px;
    flex-shrink: 0;
}
.fm-owner-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.fm-owner-children {
    padding-left: 16px;
    display: flex;
    flex-direction: column;
    gap: 2px;
}
.fm-owner-children.fm-collapsed {
    display: none;
}

.fm-folder-row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    border-radius: 8px;
    cursor: pointer;
    font-size: 13px;
    color: var(--fm-text);
    transition: background 0.14s, border-color 0.14s;
    border: 1px solid transparent;
    position: relative;
}
.fm-folder-row:hover {
    background: var(--fm-surface-hover);
}
.fm-folder-row.fm-active {
    background: var(--fm-accent-soft);
    color: var(--fm-accent);
    font-weight: 600;
}
.fm-folder-row.fm-drop-over {
    border-color: var(--fm-accent);
    background: var(--fm-accent-soft);
    box-shadow: inset 0 0 0 1px var(--fm-accent);
}
.fm-folder-row i.fm-fld-ico {
    font-size: 12px;
    color: var(--fm-muted);
    width: 14px;
    text-align: center;
    flex-shrink: 0;
}
.fm-folder-row.fm-active i.fm-fld-ico {
    color: var(--fm-accent);
}
.fm-folder-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.fm-badge-count {
    font-size: 11px;
    color: var(--fm-muted);
    background: var(--fm-card);
    padding: 1px 6px;
    border-radius: 999px;
    flex-shrink: 0;
}
.fm-tag-cur {
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 5px;
    background: var(--fm-accent);
    color: var(--fm-accent-text);
    font-weight: 700;
    flex-shrink: 0;
}
.fm-folder-acts {
    display: none;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
}
.fm-folder-row:hover .fm-folder-acts,
.fm-folder-row.fm-active .fm-folder-acts {
    display: inline-flex;
}
.fm-mini-btn {
    width: 22px;
    height: 22px;
    border-radius: 5px;
    border: none;
    background: transparent;
    color: var(--fm-muted);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 11px;
}
.fm-mini-btn:hover {
    background: var(--fm-card);
    color: var(--fm-text);
}

/* 右侧主区 */
.fm-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
}
.fm-main-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--fm-border);
    flex-shrink: 0;
    flex-wrap: wrap;
}
.fm-main-title-wrap {
    flex: 1;
    min-width: 120px;
    display: flex;
    flex-direction: column;
    gap: 2px;
}
.fm-main-title {
    font-size: 15px;
    font-weight: 700;
    color: var(--fm-text);
    display: flex;
    align-items: center;
    gap: 6px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.fm-main-sub {
    font-size: 11px;
    color: var(--fm-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.fm-workspace {
    flex: 1;
    display: flex;
    min-height: 0;
    overflow: hidden;
}

/* 便笺列表栏 */
.fm-notes-col {
    width: 250px;
    flex-shrink: 0;
    border-right: 1px solid var(--fm-border);
    overflow-y: auto;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
}
.fm-notes-col.fm-full-col {
    width: 100%;
    border-right: none;
}

.fm-note-card {
    background: var(--fm-card);
    border: 1px solid var(--fm-border);
    border-radius: 10px;
    padding: 10px 11px;
    cursor: pointer;
    transition: border-color 0.14s, background 0.14s, transform 0.12s;
    display: flex;
    flex-direction: column;
    gap: 5px;
}
.fm-note-card:hover {
    background: var(--fm-surface-hover);
    border-color: var(--fm-accent);
}
.fm-note-card.fm-active {
    border-color: var(--fm-accent);
    background: var(--fm-accent-soft);
}
.fm-note-card.fm-dragging-card {
    opacity: 0.45;
}
.fm-note-card-top {
    display: flex;
    align-items: center;
    gap: 5px;
}
.fm-note-card-title {
    flex: 1;
    font-size: 13.5px;
    font-weight: 600;
    color: var(--fm-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.fm-star-ico {
    color: var(--fm-star);
    font-size: 12px;
    flex-shrink: 0;
}
.fm-card-del-btn {
    opacity: 0.42;
    flex-shrink: 0;
    transition: opacity 0.14s, color 0.14s, background 0.14s;
}
.fm-note-card:hover .fm-card-del-btn,
.fm-note-card.fm-active .fm-card-del-btn {
    opacity: 0.85;
}
.fm-card-del-btn:hover {
    opacity: 1 !important;
    color: var(--fm-danger) !important;
    background: rgba(226, 91, 91, 0.16) !important;
}
.fm-note-card-snippet {
    font-size: 12px;
    color: var(--fm-muted);
    line-height: 1.45;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
}
.fm-note-card-remark {
    font-size: 11.5px;
    color: var(--fm-accent);
    background: var(--fm-accent-soft);
    border-radius: 6px;
    padding: 3px 7px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.fm-note-card-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 11px;
    color: var(--fm-muted);
    margin-top: 2px;
}
.fm-note-card-folder {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 65%;
    padding: 1px 6px;
    border-radius: 5px;
    background: var(--fm-surface);
}

/* 编辑器栏 */
.fm-editor-col {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 12px 14px;
    gap: 10px;
}
.fm-editor-toolbar {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
}
.fm-editor-title {
    width: 100%;
    border: none;
    border-bottom: 1px solid var(--fm-border);
    background: transparent;
    color: var(--fm-text);
    font-size: 16px;
    font-weight: 700;
    padding: 6px 2px 8px;
    outline: none;
}
.fm-editor-title:focus {
    border-bottom-color: var(--fm-accent);
}
.fm-editor-textarea {
    flex: 1;
    width: 100%;
    min-height: 140px;
    resize: none;
    border: 1px solid var(--fm-border);
    border-radius: 10px;
    background: var(--fm-input-bg);
    color: var(--fm-text);
    font-size: 14px;
    line-height: 1.65;
    padding: 11px 12px;
    outline: none;
    font-family: inherit;
}
.fm-editor-textarea:focus {
    border-color: var(--fm-accent);
}
.fm-remark-box {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--fm-border);
    border-left: 3px solid var(--fm-accent);
    background: var(--fm-surface);
    flex-shrink: 0;
}
.fm-remark-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--fm-muted);
}
.fm-editor-remark {
    width: 100%;
    min-height: 58px;
    max-height: 130px;
    resize: vertical;
    border: 1px solid var(--fm-border);
    border-radius: 8px;
    background: var(--fm-input-bg);
    color: var(--fm-text);
    font-size: 13px;
    line-height: 1.5;
    padding: 7px 9px;
    outline: none;
    font-family: inherit;
}
.fm-editor-remark:focus {
    border-color: var(--fm-accent);
}
.fm-editor-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: var(--fm-muted);
    gap: 8px;
}

/* 空状态 */
.fm-empty {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 28px 20px;
    color: var(--fm-muted);
    gap: 10px;
}
.fm-empty svg {
    width: 44px;
    height: 44px;
    color: var(--fm-accent);
    opacity: 0.72;
}
.fm-empty-title {
    font-size: 15px;
    font-weight: 600;
    color: var(--fm-text);
}
.fm-empty-desc {
    font-size: 12.5px;
    line-height: 1.5;
    max-width: 300px;
}
.fm-empty-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: center;
    margin-top: 4px;
}

/* 设置面板 */
.fm-settings-view {
    flex: 1;
    overflow-y: auto;
    padding: 16px 18px 24px;
    display: flex;
    flex-direction: column;
    gap: 16px;
}
.fm-setting-card {
    background: var(--fm-card);
    border: 1px solid var(--fm-border);
    border-radius: 12px;
    padding: 13px 15px;
    display: flex;
    flex-direction: column;
    gap: 12px;
}
.fm-setting-card-title {
    font-size: 13.5px;
    font-weight: 700;
    color: var(--fm-text);
    display: flex;
    align-items: center;
    gap: 6px;
}
.fm-setting-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 13px;
}
.fm-setting-row-desc {
    font-size: 11.5px;
    color: var(--fm-muted);
    margin-top: 2px;
}
.fm-theme-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(135px, 1fr));
    gap: 8px;
}
.fm-theme-card {
    border: 1.5px solid var(--fm-border);
    border-radius: 10px;
    padding: 9px 10px;
    background: var(--fm-surface);
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 6px;
    transition: border-color 0.15s, transform 0.12s;
    text-align: left;
    color: var(--fm-text);
}
.fm-theme-card:hover {
    border-color: var(--fm-accent);
    transform: translateY(-1px);
}
.fm-theme-card.fm-active {
    border-color: var(--fm-accent);
    background: var(--fm-accent-soft);
}
.fm-theme-swatches {
    display: flex;
    gap: 4px;
}
.fm-swatch {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    border: 1px solid rgba(128, 128, 128, 0.35);
}
.fm-switch {
    position: relative;
    width: 40px;
    height: 22px;
    flex-shrink: 0;
}
.fm-switch input {
    opacity: 0;
    width: 0;
    height: 0;
}
.fm-switch-slider {
    position: absolute;
    inset: 0;
    border-radius: 999px;
    background: rgba(128, 128, 128, 0.35);
    cursor: pointer;
    transition: background 0.18s;
}
.fm-switch-slider::before {
    content: '';
    position: absolute;
    width: 16px;
    height: 16px;
    left: 3px;
    top: 3px;
    border-radius: 50%;
    background: #ffffff;
    transition: transform 0.18s;
}
.fm-switch input:checked + .fm-switch-slider {
    background: var(--fm-accent);
}
.fm-switch input:checked + .fm-switch-slider::before {
    transform: translateX(18px);
}
.fm-seg {
    display: inline-flex;
    border: 1px solid var(--fm-border);
    border-radius: 8px;
    overflow: hidden;
    background: var(--fm-input-bg);
}
.fm-seg button {
    border: none;
    background: transparent;
    color: var(--fm-muted);
    padding: 5px 10px;
    font-size: 12px;
    cursor: pointer;
}
.fm-seg button.fm-active {
    background: var(--fm-accent);
    color: var(--fm-accent-text);
    font-weight: 600;
}

/* 缩放手柄（电脑端） */
.fm-resize-handle {
    position: absolute;
    right: 2px;
    bottom: 2px;
    width: 16px;
    height: 16px;
    cursor: nwse-resize;
    opacity: 0.45;
    background: linear-gradient(135deg, transparent 50%, var(--fm-muted) 50%, var(--fm-muted) 62%, transparent 62%, transparent 76%, var(--fm-muted) 76%);
    border-radius: 0 0 10px 0;
}
.fm-resize-handle:hover {
    opacity: 0.9;
}

/* ========== 独立划词悬浮小条（无书摘时启用） ========== */
#fm-sel-bar {
    position: fixed;
    z-index: 10050;
    display: none;
    align-items: center;
    gap: 2px;
    padding: 4px 6px;
    border-radius: 999px;
    background: var(--fm-bg);
    backdrop-filter: var(--fm-blur);
    -webkit-backdrop-filter: var(--fm-blur);
    border: 1px solid var(--fm-border);
    box-shadow: 0 8px 26px rgba(0, 0, 0, 0.34);
    user-select: none;
    -webkit-user-select: none;
}
#fm-sel-bar.fm-show {
    display: inline-flex;
}
.fm-sel-btn {
    border: none;
    background: transparent;
    color: var(--fm-text);
    padding: 5px 10px;
    border-radius: 999px;
    font-size: 12.5px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
}
.fm-sel-btn:hover {
    background: var(--fm-accent-soft);
    color: var(--fm-accent);
}
.fm-sel-div {
    width: 1px;
    height: 14px;
    background: var(--fm-border);
}

/* 独立起点标记提示条 */
#fm-range-banner {
    position: fixed;
    top: max(12px, env(safe-area-inset-top));
    left: 50%;
    transform: translateX(-50%);
    z-index: 10050;
    display: none;
    align-items: center;
    gap: 10px;
    padding: 8px 14px;
    border-radius: 999px;
    background: var(--fm-bg);
    backdrop-filter: var(--fm-blur);
    -webkit-backdrop-filter: var(--fm-blur);
    border: 1px solid var(--fm-accent);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35);
    font-size: 12.5px;
    max-width: calc(100vw - 24px);
}
#fm-range-banner.fm-show {
    display: inline-flex;
}
#fm-range-banner .fm-range-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

/* ========== 通用二级弹窗（划词确认 / 绑定聊天 / 移动 / 重命名） ========== */
.fm-modal-overlay {
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100vh;
    height: 100dvh;
    z-index: 10060;
    background: rgba(0, 0, 0, 0.52);
    backdrop-filter: blur(3px);
    -webkit-backdrop-filter: blur(3px);
    display: none;
    align-items: center;
    justify-content: center;
    padding: 16px;
}
.fm-modal-overlay.fm-open {
    display: flex;
}
.fm-modal-card {
    width: 440px;
    max-width: 100%;
    max-height: calc(100dvh - 36px);
    background: var(--fm-bg);
    backdrop-filter: var(--fm-blur);
    -webkit-backdrop-filter: var(--fm-blur);
    border: 1px solid var(--fm-border);
    border-radius: 14px;
    box-shadow: var(--fm-shadow);
    display: flex;
    flex-direction: column;
    overflow: hidden;
}
.fm-modal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    border-bottom: 1px solid var(--fm-border);
    font-weight: 700;
    font-size: 14.5px;
}
.fm-modal-body {
    padding: 14px 16px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 11px;
}
.fm-modal-foot {
    padding: 10px 16px;
    border-top: 1px solid var(--fm-border);
    display: flex;
    justify-content: flex-end;
    gap: 8px;
}
.fm-field {
    display: flex;
    flex-direction: column;
    gap: 5px;
}
.fm-field label {
    font-size: 12px;
    font-weight: 600;
    color: var(--fm-muted);
}
.fm-input, .fm-select, .fm-textarea {
    width: 100%;
    border: 1px solid var(--fm-border);
    border-radius: 9px;
    background: var(--fm-input-bg);
    color: var(--fm-text);
    padding: 8px 10px;
    font-size: 13.5px;
    outline: none;
    font-family: inherit;
}
.fm-select option {
    background: var(--fm-bg-solid);
    color: var(--fm-text);
}
.fm-input:focus, .fm-select:focus, .fm-textarea:focus {
    border-color: var(--fm-accent);
}
.fm-textarea {
    min-height: 104px;
    resize: vertical;
    line-height: 1.55;
}
.fm-textarea-sm {
    min-height: 68px;
    resize: vertical;
    line-height: 1.5;
}
.fm-bind-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.fm-bind-chip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 10px;
    border-radius: 8px;
    background: var(--fm-card);
    border: 1px solid var(--fm-border);
    font-size: 12.5px;
}
.fm-bind-chip span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.fm-folder-pick-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 280px;
    overflow-y: auto;
}
.fm-folder-pick-group {
    font-size: 11px;
    font-weight: 700;
    color: var(--fm-muted);
    padding: 6px 4px 2px;
}
.fm-folder-pick-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--fm-border);
    background: var(--fm-card);
    color: var(--fm-text);
    cursor: pointer;
    font-size: 13px;
    text-align: left;
}
.fm-folder-pick-item:hover {
    border-color: var(--fm-accent);
    background: var(--fm-accent-soft);
}

/* ========== 导出图片预览弹窗 ========== */
.fm-img-modal-card {
    width: 520px;
}
.fm-img-style-row {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
}
.fm-img-style-btn {
    border: 1.5px solid var(--fm-border);
    border-radius: 10px;
    padding: 8px 6px;
    background: var(--fm-card);
    color: var(--fm-text);
    cursor: pointer;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    font-size: 12.5px;
    font-weight: 600;
    transition: border-color 0.14s, background 0.14s;
}
.fm-img-style-btn small {
    font-size: 10.5px;
    font-weight: 400;
    color: var(--fm-muted);
}
.fm-img-style-btn.fm-active {
    border-color: var(--fm-accent);
    background: var(--fm-accent-soft);
    color: var(--fm-accent);
}
.fm-img-opts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 14px;
    font-size: 12.5px;
}
.fm-img-opts label {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    cursor: pointer;
    user-select: none;
}
.fm-img-preview-box {
    max-height: 300px;
    overflow-y: auto;
    border-radius: 10px;
    border: 1px solid var(--fm-border);
    background: rgba(0, 0, 0, 0.14);
    padding: 10px;
    display: flex;
    justify-content: center;
    align-items: flex-start;
}
.fm-img-preview-box img {
    max-width: 100%;
    height: auto;
    border-radius: 8px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
    display: block;
}
.fm-img-lightbox {
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100vh;
    height: 100dvh;
    z-index: 10080;
    background: rgba(0, 0, 0, 0.86);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 16px;
    gap: 12px;
}
.fm-img-lightbox-tip {
    color: #fff;
    font-size: 13px;
    background: rgba(255, 255, 255, 0.16);
    padding: 6px 14px;
    border-radius: 999px;
}
.fm-img-lightbox-scroll {
    max-width: 100%;
    max-height: calc(100dvh - 110px);
    overflow: auto;
    border-radius: 10px;
}
.fm-img-lightbox-scroll img {
    max-width: min(92vw, 520px);
    height: auto;
    display: block;
    border-radius: 10px;
}

/* ========== 中等宽度自适应（700px~860px） ========== */
@media (max-width: 860px) and (min-width: 769px) {
    .fm-sidebar { width: 196px; }
    .fm-notes-col { width: 210px; }
}

/* ========== 手机端（安卓 & iOS）全屏抽屉自适应 ========== */
@media (max-width: 768px) {
    .fm-mobile-only {
        display: inline-flex !important;
    }
    .fm-pc-only {
        display: none !important;
    }
    #fm-panel {
        left: 0 !important;
        top: 0 !important;
        width: 100% !important;
        height: 100vh !important;
        height: 100dvh !important;
        max-width: 100% !important;
        max-height: 100dvh !important;
        min-width: 0 !important;
        min-height: 0 !important;
        transform: none !important;
        border-radius: 0 !important;
        border: none !important;
        background: var(--fm-bg-solid);
        padding-top: env(safe-area-inset-top);
        padding-bottom: env(safe-area-inset-bottom);
    }
    #fm-panel.fm-theme-sky-mist {
        background: linear-gradient(160deg, #e7f3ff 0%, #f4f9ff 55%, #eaf4ff 100%);
    }
    .fm-editor-col {
        padding: 10px 12px;
        gap: 8px;
    }
    .fm-editor-toolbar {
        flex-wrap: nowrap;
        gap: 4px;
        overflow-x: auto;
        scrollbar-width: none;
    }
    .fm-editor-toolbar::-webkit-scrollbar {
        display: none;
    }
    .fm-editor-toolbar .fm-pill-btn {
        padding: 5px 8px;
        font-size: 12px;
        gap: 4px;
        flex-shrink: 0;
    }
    .fm-editor-toolbar .fm-icon-btn {
        width: 28px;
        height: 28px;
    }
    .fm-header {
        cursor: default;
        padding: 10px 12px;
    }
    .fm-sidebar {
        position: absolute;
        left: 0;
        top: 0;
        bottom: 0;
        width: min(82vw, 300px);
        z-index: 20;
        background: var(--fm-bg-solid);
        box-shadow: 12px 0 32px rgba(0, 0, 0, 0.45);
        transform: translateX(-105%);
        transition: transform 0.22s ease;
    }
    .fm-sidebar.fm-drawer-open {
        transform: translateX(0);
    }
    .fm-sidebar-scrim {
        position: absolute;
        inset: 0;
        z-index: 15;
        background: rgba(0, 0, 0, 0.42);
        display: none;
    }
    .fm-sidebar-scrim.fm-show {
        display: block;
    }
    .fm-notes-col {
        width: 100%;
        border-right: none;
    }
    .fm-workspace.fm-mobile-editing .fm-notes-col {
        display: none;
    }
    .fm-workspace:not(.fm-mobile-editing) .fm-editor-col {
        display: none;
    }
    .fm-folder-acts {
        display: inline-flex;
    }
    .fm-card-del-btn {
        opacity: 0.78;
    }
    .fm-editor-title,
    .fm-editor-textarea,
    .fm-editor-remark,
    .fm-input,
    .fm-select,
    .fm-textarea,
    .fm-search-box input {
        font-size: 16px;
    }
    .fm-icon-btn {
        width: 34px;
        height: 34px;
    }
    .fm-resize-handle {
        display: none;
    }
}
`;

    // =========================================================================
    // DOM 元素引用
    // =========================================================================
    let styleEl = null;
    let fabEl = null;
    let backdropEl = null;
    let panelEl = null;
    let selBarEl = null;
    let rangeBannerEl = null;
    let quickModalEl = null;
    let dialogModalEl = null;
    let wandFallbackEl = null;
    let extSettingsEl = null;

    function injectStyles() {
        const old = mainDoc.getElementById('fm-styles');
        if (old) old.remove();
        styleEl = mainDoc.createElement('style');
        styleEl.id = 'fm-styles';
        styleEl.textContent = STYLES;
        mainDoc.head.appendChild(styleEl);
    }

    function applyTheme() {
        const themeClass = `fm-theme-${store.settings.theme || 'tavern'}`;
        const targets = [fabEl, panelEl, selBarEl, rangeBannerEl, quickModalEl, dialogModalEl];
        for (const el of targets) {
            if (!el) continue;
            THEMES.forEach(t => el.classList.remove(`fm-theme-${t.id}`));
            el.classList.add('fm-themed', themeClass);
        }
    }

    // =========================================================================
    // 聊天输入框光标追踪与非破坏插入
    // =========================================================================
    function bindSendTextareaTracker() {
        const track = (e) => {
            const ta = e.target;
            if (!ta || ta.id !== 'send_textarea') return;
            savedCursor = {
                start: typeof ta.selectionStart === 'number' ? ta.selectionStart : ta.value.length,
                end: typeof ta.selectionEnd === 'number' ? ta.selectionEnd : ta.value.length,
                valid: true,
            };
        };
        ['keyup', 'mouseup', 'click', 'input', 'select', 'focus', 'blur', 'touchend'].forEach(evt => {
            mainDoc.addEventListener(evt, track, { capture: true, signal });
        });
    }

    function insertTextAtCursor(text) {
        const ta = mainDoc.getElementById('send_textarea');
        if (!ta) {
            notify('当前页面没有聊天输入框。', 'warning');
            return false;
        }
        const val = ta.value || '';
        const content = String(text || '');
        if (!content) {
            notify('便笺内容为空。', 'info');
            return false;
        }

        let start;
        let end;
        if (mainDoc.activeElement === ta && typeof ta.selectionStart === 'number') {
            start = ta.selectionStart;
            end = ta.selectionEnd;
        } else if (savedCursor.valid && savedCursor.start !== null && savedCursor.start <= val.length) {
            start = Math.max(0, Math.min(savedCursor.start, val.length));
            end = Math.max(start, Math.min(savedCursor.end ?? start, val.length));
        } else {
            // 从未点过输入框时，温和追加到末尾
            start = val.length;
            end = val.length;
        }

        let toInsert = content;
        if (start === val.length && val.length > 0 && !/\n$/.test(val) && !savedCursor.valid) {
            toInsert = `\n${content}`;
        }

        const nextVal = val.slice(0, start) + toInsert + val.slice(end);
        ta.value = nextVal;
        const newPos = start + toInsert.length;
        savedCursor = { start: newPos, end: newPos, valid: true };

        try {
            ta.setSelectionRange(newPos, newPos);
        } catch {
            // ignore
        }
        ta.dispatchEvent(new mainWin.Event('input', { bubbles: true }));
        ta.dispatchEvent(new mainWin.Event('change', { bubbles: true }));

        if (!isMobileViewport()) {
            try { ta.focus(); } catch { /* ignore */ }
        }
        notify('已插入到输入框光标位置。', 'success');
        return true;
    }

    // =========================================================================
    // 小鱼悬浮球（可拖动 + 记忆位置 + 贴边防溢出）
    // =========================================================================
    function createFab() {
        const old = mainDoc.getElementById('fm-fab');
        if (old) old.remove();

        fabEl = mainDoc.createElement('button');
        fabEl.id = 'fm-fab';
        fabEl.type = 'button';
        fabEl.title = '打开鱼的记忆';
        fabEl.setAttribute('aria-label', '打开鱼的记忆');
        fabEl.innerHTML = `${FISH_SVG}<span class="fm-fab-dot"></span>`;
        mainDoc.body.appendChild(fabEl);

        applyFabPosition();
        syncFabVisibility();

        let dragging = false;
        let moved = false;
        let startX = 0;
        let startY = 0;
        let origLeft = 0;
        let origTop = 0;

        const onPointerDown = (e) => {
            if (e.button !== undefined && e.button !== 0) return;
            dragging = true;
            moved = false;
            const rect = fabEl.getBoundingClientRect();
            startX = e.clientX;
            startY = e.clientY;
            origLeft = rect.left;
            origTop = rect.top;
            try { fabEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        };

        const onPointerMove = (e) => {
            if (!dragging) return;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            if (!moved && Math.hypot(dx, dy) > 6) {
                moved = true;
                fabEl.classList.add('fm-dragging');
            }
            if (!moved) return;
            const w = fabEl.offsetWidth || 46;
            const h = fabEl.offsetHeight || 46;
            const { vw, vh } = getSafeBounds();
            const margin = 10;
            const nextLeft = Math.max(margin, Math.min(vw - w - margin, origLeft + dx));
            const nextTop = Math.max(margin, Math.min(vh - h - margin, origTop + dy));
            fabEl.style.left = `${nextLeft}px`;
            fabEl.style.top = `${nextTop}px`;
            fabEl.style.right = 'auto';
            fabEl.style.bottom = 'auto';
        };

        const onPointerUp = (e) => {
            if (!dragging) return;
            dragging = false;
            fabEl.classList.remove('fm-dragging');
            try { fabEl.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
            if (moved) {
                const rect = fabEl.getBoundingClientRect();
                const { vw, vh } = getSafeBounds();
                const posKey = isMobileViewport() ? 'fabPosMobile' : 'fabPos';
                store.settings[posKey] = {
                    leftPct: Math.max(0, Math.min(1, rect.left / Math.max(1, vw))),
                    topPct: Math.max(0, Math.min(1, rect.top / Math.max(1, vh))),
                };
                scheduleSave();
            } else {
                togglePanel();
            }
        };

        fabEl.addEventListener('pointerdown', onPointerDown, { signal });
        fabEl.addEventListener('pointermove', onPointerMove, { signal });
        fabEl.addEventListener('pointerup', onPointerUp, { signal });
        fabEl.addEventListener('pointercancel', onPointerUp, { signal });
    }

    function applyFabPosition() {
        if (!fabEl) return;
        const { vw, vh } = getSafeBounds();
        const w = fabEl.offsetWidth || 46;
        const h = fabEl.offsetHeight || 46;
        const mobile = isMobileViewport();
        const margin = mobile ? 12 : 14;
        const pos = mobile ? store.settings.fabPosMobile : store.settings.fabPos;

        let left;
        let top;
        if (pos && typeof pos.leftPct === 'number' && typeof pos.topPct === 'number') {
            left = Math.round(pos.leftPct * vw);
            top = Math.round(pos.topPct * vh);
        } else {
            // 默认停靠在右下角上方，避开酒馆底部输入框与手机底部导航栏
            left = vw - w - (mobile ? 14 : 20);
            top = mobile ? Math.min(vh - h - 96, Math.round(vh * 0.72)) : (vh - h - 104);
        }

        left = Math.max(margin, Math.min(vw - w - margin, left));
        top = Math.max(margin, Math.min(vh - h - margin, top));

        fabEl.style.left = `${left}px`;
        fabEl.style.top = `${top}px`;
        fabEl.style.right = 'auto';
        fabEl.style.bottom = 'auto';
    }

    function syncFabVisibility() {
        if (!fabEl) return;
        fabEl.classList.toggle('fm-hidden', !store.settings.showFab);
        const cur = getChatContext();
        const fld = findFolderForChat(cur);
        const hasNotes = fld ? store.notes.some(n => n.folderId === fld.id) : false;
        fabEl.classList.toggle('fm-has-notes', hasNotes);
    }

    // =========================================================================
    // 魔棒菜单入口 + 扩展设置抽屉入口
    // =========================================================================
    function registerWandEntry() {
        const ctx = getST();
        if (ctx?.actions?.register) {
            try {
                actionReg = ctx.actions.register(ACTION_ID, {
                    place: 'wand',
                    label: '鱼的记忆',
                    icon: 'fa-fish',
                    run: () => togglePanel(),
                });
                return;
            } catch (err) {
                console.warn('[鱼的记忆] actions.register 失败，使用兜底菜单:', err);
            }
        }
        const menu = mainDoc.getElementById('extensionsMenu');
        if (!menu) return;
        const old = mainDoc.getElementById('fm-wand-item');
        if (old) old.remove();
        wandFallbackEl = mainDoc.createElement('div');
        wandFallbackEl.id = 'fm-wand-item';
        wandFallbackEl.className = 'list-group-item flex-container flexGap5 interactable';
        wandFallbackEl.innerHTML = `<div class="fa-solid fa-fish extensionsMenuExtensionButton"></div><span>鱼的记忆</span>`;
        wandFallbackEl.addEventListener('click', () => togglePanel(), { signal });
        menu.appendChild(wandFallbackEl);
    }

    function mountExtSettingsDrawer() {
        const container = mainDoc.getElementById('extensions_settings2') || mainDoc.getElementById('extensions_settings');
        if (!container) return;
        const old = mainDoc.getElementById('fm-settings-drawer');
        if (old) old.remove();

        extSettingsEl = mainDoc.createElement('div');
        extSettingsEl.id = 'fm-settings-drawer';
        extSettingsEl.className = 'extension_container';
        extSettingsEl.innerHTML = `
            <div class="inline-drawer">
                <div class="inline-drawer-toggle inline-drawer-header">
                    <b>🐟 鱼的记忆</b>
                    <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
                </div>
                <div class="inline-drawer-content">
                    <div class="flex-container flexFlowColumn flexGap5" style="padding:6px 0;">
                        <label class="checkbox_label">
                            <input type="checkbox" id="fm-ext-show-fab">
                            <span>显示小鱼悬浮球</span>
                        </label>
                        <label class="checkbox_label">
                            <input type="checkbox" id="fm-ext-enable-sel">
                            <span>开启划词记便笺</span>
                        </label>
                        <div class="flex-container flexGap5" style="margin-top:4px;">
                            <button type="button" class="menu_button" id="fm-ext-open-btn">打开鱼的记忆</button>
                            <button type="button" class="menu_button" id="fm-ext-reset-fab">重置悬浮球位置</button>
                        </div>
                    </div>
                </div>
            </div>
        `;
        container.appendChild(extSettingsEl);

        extSettingsEl.querySelector('#fm-ext-show-fab')?.addEventListener('change', (e) => {
            store.settings.showFab = e.target.checked;
            syncFabVisibility();
            scheduleSave();
            if (isPanelOpen && activeView === 'settings') renderPanel();
        }, { signal });

        extSettingsEl.querySelector('#fm-ext-enable-sel')?.addEventListener('change', (e) => {
            store.settings.enableSelection = e.target.checked;
            syncBookExcerptIntegration();
            scheduleSave();
            if (isPanelOpen && activeView === 'settings') renderPanel();
        }, { signal });

        extSettingsEl.querySelector('#fm-ext-open-btn')?.addEventListener('click', () => openPanel(), { signal });
        extSettingsEl.querySelector('#fm-ext-reset-fab')?.addEventListener('click', () => {
            store.settings.fabPos = null;
            store.settings.fabPosMobile = null;
            applyFabPosition();
            scheduleSave();
            notify('已重置悬浮球位置。', 'info');
        }, { signal });

        syncExtSettingsUI();
    }

    function syncExtSettingsUI() {
        if (!extSettingsEl) return;
        const fabCb = extSettingsEl.querySelector('#fm-ext-show-fab');
        const selCb = extSettingsEl.querySelector('#fm-ext-enable-sel');
        if (fabCb) fabCb.checked = Boolean(store.settings.showFab);
        if (selCb) selCb.checked = Boolean(store.settings.enableSelection);
    }

    // =========================================================================
    // 主便笺面板 DOM 与窗口拖动/缩放
    // =========================================================================
    function createPanel() {
        mainDoc.getElementById('fm-backdrop')?.remove();
        mainDoc.getElementById('fm-panel')?.remove();

        backdropEl = mainDoc.createElement('div');
        backdropEl.id = 'fm-backdrop';
        backdropEl.addEventListener('click', () => closePanel(), { signal });
        mainDoc.body.appendChild(backdropEl);

        panelEl = mainDoc.createElement('div');
        panelEl.id = 'fm-panel';
        panelEl.className = 'fm-root';
        panelEl.setAttribute('role', 'dialog');
        panelEl.setAttribute('aria-label', '鱼的记忆');
        panelEl.innerHTML = `
            <div class="fm-header" id="fm-drag-header">
                <button type="button" class="fm-icon-btn fm-mobile-only" id="fm-btn-drawer" title="文件夹列表"><i class="fa-solid fa-bars"></i></button>
                <div class="fm-brand">${FISH_SVG}<span>鱼的记忆</span></div>
                <div class="fm-header-spacer"></div>
                <button type="button" class="fm-pill-btn" id="fm-btn-cur-chat" title="切换到当前聊天" style="display:none;"><i class="fa-solid fa-location-crosshairs"></i><span>当前聊天</span></button>
                <button type="button" class="fm-icon-btn" id="fm-btn-settings" title="外观与设置"><i class="fa-solid fa-palette"></i></button>
                <button type="button" class="fm-icon-btn fm-pc-only" id="fm-btn-max" title="最大化/还原"><i class="fa-regular fa-square"></i></button>
                <button type="button" class="fm-icon-btn" id="fm-btn-close" title="关闭"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="fm-body" id="fm-body"></div>
            <div class="fm-resize-handle" id="fm-resize-handle" title="拖动调整窗口大小"></div>
        `;
        mainDoc.body.appendChild(panelEl);

        panelEl.querySelector('#fm-btn-close').addEventListener('click', () => closePanel(), { signal });
        panelEl.querySelector('#fm-btn-max').addEventListener('click', () => {
            isPanelMaximized = !isPanelMaximized;
            panelEl.classList.toggle('fm-maximized', isPanelMaximized);
        }, { signal });
        panelEl.querySelector('#fm-btn-settings').addEventListener('click', () => {
            activeView = activeView === 'settings' ? 'notes' : 'settings';
            renderPanel();
        }, { signal });
        panelEl.querySelector('#fm-btn-drawer').addEventListener('click', () => {
            mobileSidebarOpen = !mobileSidebarOpen;
            syncMobileSidebar();
        }, { signal });
        panelEl.querySelector('#fm-btn-cur-chat').addEventListener('click', () => {
            focusCurrentChatFolder();
            activeView = 'notes';
            mobileSidebarOpen = false;
            mobileEditing = false;
            renderPanel();
        }, { signal });

        setupPanelDragAndResize();
    }

    function setupPanelDragAndResize() {
        const header = panelEl.querySelector('#fm-drag-header');
        const resizeHandle = panelEl.querySelector('#fm-resize-handle');

        // 标题栏拖动（仅电脑端）
        let dragState = null;
        header.addEventListener('pointerdown', (e) => {
            if (isMobileViewport() || isPanelMaximized) return;
            if (e.target.closest('button')) return;
            const rect = panelEl.getBoundingClientRect();
            panelEl.classList.add('fm-positioned');
            panelEl.style.left = `${rect.left}px`;
            panelEl.style.top = `${rect.top}px`;
            dragState = { startX: e.clientX, startY: e.clientY, left: rect.left, top: rect.top };
            try { header.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        }, { signal });

        header.addEventListener('pointermove', (e) => {
            if (!dragState) return;
            const w = panelEl.offsetWidth;
            const h = panelEl.offsetHeight;
            const left = Math.max(8, Math.min(mainWin.innerWidth - w - 8, dragState.left + (e.clientX - dragState.startX)));
            const top = Math.max(8, Math.min(mainWin.innerHeight - h - 8, dragState.top + (e.clientY - dragState.startY)));
            panelEl.style.left = `${left}px`;
            panelEl.style.top = `${top}px`;
        }, { signal });

        const endDrag = (e) => {
            if (!dragState) return;
            dragState = null;
            try { header.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
            saveWindowRect();
        };
        header.addEventListener('pointerup', endDrag, { signal });
        header.addEventListener('pointercancel', endDrag, { signal });

        // 右下角缩放（仅电脑端）
        let resizeState = null;
        resizeHandle.addEventListener('pointerdown', (e) => {
            if (isMobileViewport() || isPanelMaximized) return;
            e.preventDefault();
            const rect = panelEl.getBoundingClientRect();
            panelEl.classList.add('fm-positioned');
            panelEl.style.left = `${rect.left}px`;
            panelEl.style.top = `${rect.top}px`;
            resizeState = { startX: e.clientX, startY: e.clientY, w: rect.width, h: rect.height };
            try { resizeHandle.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        }, { signal });

        resizeHandle.addEventListener('pointermove', (e) => {
            if (!resizeState) return;
            const maxW = mainWin.innerWidth - panelEl.offsetLeft - 8;
            const maxH = mainWin.innerHeight - panelEl.offsetTop - 8;
            const w = Math.max(520, Math.min(maxW, resizeState.w + (e.clientX - resizeState.startX)));
            const h = Math.max(400, Math.min(maxH, resizeState.h + (e.clientY - resizeState.startY)));
            panelEl.style.width = `${w}px`;
            panelEl.style.height = `${h}px`;
        }, { signal });

        const endResize = (e) => {
            if (!resizeState) return;
            resizeState = null;
            try { resizeHandle.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
            saveWindowRect();
        };
        resizeHandle.addEventListener('pointerup', endResize, { signal });
        resizeHandle.addEventListener('pointercancel', endResize, { signal });
    }

    function saveWindowRect() {
        if (!panelEl || isMobileViewport() || isPanelMaximized) return;
        const rect = panelEl.getBoundingClientRect();
        store.settings.windowRect = {
            left: Math.round(rect.left),
            top: Math.round(rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
        };
        scheduleSave();
    }

    function restoreWindowRect() {
        if (!panelEl || isMobileViewport()) return;
        const r = store.settings.windowRect;
        if (!r || !r.width || !r.height) return;
        const vw = mainWin.innerWidth;
        const vh = mainWin.innerHeight;
        const width = Math.max(520, Math.min(vw - 24, r.width));
        const height = Math.max(400, Math.min(vh - 24, r.height));
        const left = Math.max(8, Math.min(vw - width - 8, r.left));
        const top = Math.max(8, Math.min(vh - height - 8, r.top));
        panelEl.classList.add('fm-positioned');
        panelEl.style.width = `${width}px`;
        panelEl.style.height = `${height}px`;
        panelEl.style.left = `${left}px`;
        panelEl.style.top = `${top}px`;
    }

    function focusCurrentChatFolder() {
        const cur = getChatContext();
        if (cur.inChat) {
            expandedOwners.add(`${cur.ownerType}:${cur.ownerKey}`);
            const fld = findFolderForChat(cur);
            activeFolderId = fld ? fld.id : DRAFT_FOLDER_ID;
            const list = getNotesForActiveView();
            activeNoteId = list.length ? list[0].id : null;
        } else {
            if (![VIEW_RECENT, VIEW_STARRED].includes(activeFolderId) && !store.folders.some(f => f.id === activeFolderId)) {
                activeFolderId = VIEW_RECENT;
            }
            const list = getNotesForActiveView();
            if (!list.some(n => n.id === activeNoteId)) {
                activeNoteId = list.length ? list[0].id : null;
            }
        }
    }

    function openPanel() {
        isPanelOpen = true;
        activeView = 'notes';
        mobileSidebarOpen = false;
        mobileEditing = false;
        focusCurrentChatFolder();
        restoreWindowRect();
        panelEl.classList.add('fm-open');
        backdropEl.classList.toggle('fm-open', isMobileViewport());
        renderPanel();
    }

    function closePanel() {
        isPanelOpen = false;
        panelEl.classList.remove('fm-open');
        backdropEl.classList.remove('fm-open');
    }

    function togglePanel() {
        if (isPanelOpen) closePanel();
        else openPanel();
    }

    function syncMobileSidebar() {
        const sb = panelEl?.querySelector('.fm-sidebar');
        const scrim = panelEl?.querySelector('.fm-sidebar-scrim');
        if (sb) sb.classList.toggle('fm-drawer-open', mobileSidebarOpen);
        if (scrim) scrim.classList.toggle('fm-show', mobileSidebarOpen);
    }

    // =========================================================================
    // 查询当前视图的便笺
    // =========================================================================
    function getSortedNotes(notes) {
        return [...notes].sort((a, b) => {
            if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
            return (b.updatedAt || 0) - (a.updatedAt || 0);
        });
    }

    function getNotesForActiveView() {
        const q = searchQuery.trim().toLowerCase();
        let pool;
        if (q && searchScope === 'all') {
            pool = store.notes;
        } else if (activeFolderId === VIEW_STARRED) {
            pool = store.notes.filter(n => n.pinned);
        } else if (activeFolderId === VIEW_RECENT) {
            pool = store.notes;
        } else if (activeFolderId === DRAFT_FOLDER_ID) {
            pool = [];
        } else {
            pool = store.notes.filter(n => n.folderId === activeFolderId);
        }

        if (q) {
            pool = pool.filter(n =>
                (n.title || '').toLowerCase().includes(q)
                || (n.content || '').toLowerCase().includes(q)
                || (n.remark || '').toLowerCase().includes(q));
        }
        return getSortedNotes(pool);
    }

    function getFolderDisplayPath(folderId) {
        const fld = store.folders.find(f => f.id === folderId);
        if (!fld) return '';
        if (fld.ownerType === 'root') return fld.name;
        const owner = resolveOwnerInfo(fld.ownerType, fld.ownerKey, fld.ownerName);
        return `${owner.name} / ${fld.name}`;
    }

    // =========================================================================
    // 渲染主面板
    // =========================================================================
    function renderPanel() {
        if (!panelEl || !isPanelOpen) return;
        const cur = getChatContext();
        const curBtn = panelEl.querySelector('#fm-btn-cur-chat');
        const settingsBtn = panelEl.querySelector('#fm-btn-settings');

        const curFolder = findFolderForChat(cur);
        const curTargetId = curFolder ? curFolder.id : DRAFT_FOLDER_ID;
        curBtn.style.display = (cur.inChat && (activeFolderId !== curTargetId || activeView !== 'notes')) ? 'inline-flex' : 'none';
        settingsBtn.classList.toggle('fm-active', activeView === 'settings');

        const body = panelEl.querySelector('#fm-body');
        if (activeView === 'settings') {
            body.innerHTML = renderSettingsHTML();
            bindSettingsEvents(body);
            return;
        }

        body.innerHTML = `
            <div class="fm-sidebar-scrim ${mobileSidebarOpen ? 'fm-show' : ''}" id="fm-sidebar-scrim"></div>
            <aside class="fm-sidebar ${mobileSidebarOpen ? 'fm-drawer-open' : ''}" id="fm-sidebar">
                <div class="fm-search-wrap">
                    <div class="fm-search-box">
                        <i class="fa-solid fa-magnifying-glass"></i>
                        <input type="text" id="fm-search-input" placeholder="搜索标题、正文或备注…" value="${escapeHtml(searchQuery)}">
                        ${searchQuery ? '<button type="button" class="fm-search-clear" id="fm-search-clear" title="清空搜索"><i class="fa-solid fa-xmark"></i></button>' : ''}
                    </div>
                    ${searchQuery ? `
                    <div class="fm-search-scope">
                        <button type="button" class="fm-scope-chip ${searchScope === 'all' ? 'fm-active' : ''}" data-scope="all">搜全部</button>
                        <button type="button" class="fm-scope-chip ${searchScope === 'folder' ? 'fm-active' : ''}" data-scope="folder">仅当前</button>
                    </div>` : ''}
                </div>
                <div class="fm-tree" id="fm-tree">${renderTreeHTML(cur)}</div>
            </aside>
            <section class="fm-main">
                ${renderMainHeaderHTML(cur)}
                <div class="fm-workspace ${mobileEditing ? 'fm-mobile-editing' : ''}" id="fm-workspace">
                    ${renderNotesColHTML(cur)}
                    ${renderEditorColHTML(cur)}
                </div>
            </section>
        `;

        bindBodyEvents(body, cur);
    }

    function renderTreeHTML(cur) {
        const noteCountByFolder = new Map();
        for (const n of store.notes) {
            noteCountByFolder.set(n.folderId, (noteCountByFolder.get(n.folderId) || 0) + 1);
        }
        const starredCount = store.notes.filter(n => n.pinned).length;
        const curBoundFolder = findFolderForChat(cur);

        let html = `
            <div class="fm-folder-row ${activeFolderId === VIEW_RECENT && !searchQuery ? 'fm-active' : ''}" data-select-folder="${VIEW_RECENT}">
                <i class="fa-solid fa-clock-rotate-left fm-fld-ico"></i>
                <span class="fm-folder-label">最近便笺</span>
                <span class="fm-badge-count">${store.notes.length}</span>
            </div>
            <div class="fm-folder-row ${activeFolderId === VIEW_STARRED && !searchQuery ? 'fm-active' : ''}" data-select-folder="${VIEW_STARRED}">
                <i class="fa-solid fa-star fm-fld-ico" style="color:var(--fm-star);"></i>
                <span class="fm-folder-label">星标置顶</span>
                <span class="fm-badge-count">${starredCount}</span>
            </div>
        `;

        // 1. 最外层全局文件夹
        const rootFolders = store.folders.filter(f => f.ownerType === 'root');
        html += `
            <div class="fm-tree-section-head">
                <span>全局文件夹</span>
                <button type="button" class="fm-tree-add-btn" data-new-folder-owner="root" title="新建全局文件夹">
                    <i class="fa-solid fa-plus"></i>新建
                </button>
            </div>
        `;
        if (rootFolders.length === 0) {
            html += `<div style="padding:2px 8px 6px;font-size:11.5px;color:var(--fm-muted);">存放通用设定、小剧场等跨角色内容</div>`;
        } else {
            for (const f of rootFolders) {
                html += renderFolderRowHTML(f, noteCountByFolder.get(f.id) || 0, curBoundFolder?.id === f.id);
            }
        }

        // 2. 角色文件夹分组
        const charGroups = collectOwnerGroups('character', cur);
        html += `
            <div class="fm-tree-section-head">
                <span>角色文件夹</span>
                <span>${charGroups.length}</span>
            </div>
        `;
        if (charGroups.length === 0) {
            html += `<div style="padding:2px 8px 6px;font-size:11.5px;color:var(--fm-muted);">进入角色聊天写下便笺后自动归类</div>`;
        } else {
            for (const grp of charGroups) {
                html += renderOwnerGroupHTML(grp, noteCountByFolder, cur, curBoundFolder);
            }
        }

        // 3. 群聊文件夹（仅当有群聊文件夹或当前处于群聊时展示）
        const groupGroups = collectOwnerGroups('group', cur);
        if (groupGroups.length > 0) {
            html += `
                <div class="fm-tree-section-head">
                    <span>群聊文件夹</span>
                    <span>${groupGroups.length}</span>
                </div>
            `;
            for (const grp of groupGroups) {
                html += renderOwnerGroupHTML(grp, noteCountByFolder, cur, curBoundFolder);
            }
        }

        return html;
    }

    function collectOwnerGroups(ownerType, cur) {
        const map = new Map();
        for (const f of store.folders) {
            if (f.ownerType !== ownerType) continue;
            if (!map.has(f.ownerKey)) {
                const info = resolveOwnerInfo(ownerType, f.ownerKey, f.ownerName);
                map.set(f.ownerKey, {
                    ownerType,
                    ownerKey: f.ownerKey,
                    name: info.name,
                    avatarUrl: info.avatarUrl,
                    folders: [],
                    hasDraft: false,
                });
            }
            map.get(f.ownerKey).folders.push(f);
        }
        // 方案 A：若当前处于聊天中，且该聊天尚未建文件夹，仅在面板内展示临时“当前聊天”入口，不写入存储
        if (cur.inChat && cur.ownerType === ownerType) {
            const bound = findFolderForChat(cur);
            if (!map.has(cur.ownerKey)) {
                map.set(cur.ownerKey, {
                    ownerType,
                    ownerKey: cur.ownerKey,
                    name: cur.ownerName,
                    avatarUrl: cur.avatarUrl,
                    folders: [],
                    hasDraft: !bound,
                });
            } else if (!bound) {
                map.get(cur.ownerKey).hasDraft = true;
            }
        }
        return [...map.values()].sort((a, b) => {
            // 当前角色置顶显示
            const aCur = cur.inChat && cur.ownerType === ownerType && cur.ownerKey === a.ownerKey ? 1 : 0;
            const bCur = cur.inChat && cur.ownerType === ownerType && cur.ownerKey === b.ownerKey ? 1 : 0;
            if (aCur !== bCur) return bCur - aCur;
            return a.name.localeCompare(b.name, 'zh-CN');
        });
    }

    function renderOwnerGroupHTML(grp, noteCountByFolder, cur, curBoundFolder) {
        const key = `${grp.ownerType}:${grp.ownerKey}`;
        const expanded = expandedOwners.has(key);
        const totalNotes = grp.folders.reduce((sum, f) => sum + (noteCountByFolder.get(f.id) || 0), 0);
        const avatarHTML = grp.avatarUrl
            ? `<img class="fm-owner-avatar" src="${escapeHtml(grp.avatarUrl)}" alt="">`
            : `<span class="fm-owner-avatar-placeholder"><i class="fa-solid ${grp.ownerType === 'group' ? 'fa-users' : 'fa-user'}"></i></span>`;

        let childrenHTML = '';
        if (grp.hasDraft) {
            childrenHTML += `
                <div class="fm-folder-row ${activeFolderId === DRAFT_FOLDER_ID ? 'fm-active' : ''}" data-select-folder="${DRAFT_FOLDER_ID}">
                    <i class="fa-regular fa-comment-dots fm-fld-ico"></i>
                    <span class="fm-folder-label" title="${escapeHtml(cur.chatId)}">${escapeHtml(cur.chatId)}</span>
                    <span class="fm-tag-cur">当前</span>
                </div>
            `;
        }
        // 聊天文件夹和角色子文件夹排序：当前聊天优先，其次按更新时间
        const sortedFlds = [...grp.folders].sort((a, b) => {
            const aCur = curBoundFolder?.id === a.id ? 1 : 0;
            const bCur = curBoundFolder?.id === b.id ? 1 : 0;
            if (aCur !== bCur) return bCur - aCur;
            if (a.kind !== b.kind) return a.kind === 'custom' ? -1 : 1;
            return (b.updatedAt || 0) - (a.updatedAt || 0);
        });
        for (const f of sortedFlds) {
            childrenHTML += renderFolderRowHTML(f, noteCountByFolder.get(f.id) || 0, curBoundFolder?.id === f.id);
        }

        return `
            <div class="fm-owner-group">
                <div class="fm-owner-row ${expanded ? 'fm-expanded' : ''}" data-toggle-owner="${escapeHtml(key)}">
                    <i class="fa-solid fa-chevron-right fm-owner-caret"></i>
                    ${avatarHTML}
                    <span class="fm-owner-name" title="${escapeHtml(grp.name)}">${escapeHtml(grp.name)}</span>
                    <span class="fm-badge-count">${totalNotes}</span>
                    <button type="button" class="fm-mini-btn" data-new-sub-owner-type="${grp.ownerType}" data-new-sub-owner-key="${escapeHtml(grp.ownerKey)}" data-new-sub-owner-name="${escapeHtml(grp.name)}" title="在此角色下新建子文件夹">
                        <i class="fa-solid fa-folder-plus"></i>
                    </button>
                </div>
                <div class="fm-owner-children ${expanded ? '' : 'fm-collapsed'}">${childrenHTML}</div>
            </div>
        `;
    }

    function renderFolderRowHTML(folder, count, isCurrentChat) {
        const active = activeFolderId === folder.id && !searchQuery;
        const ico = folder.kind === 'chat' ? 'fa-regular fa-comments' : 'fa-regular fa-folder';
        const multiHint = folder.boundChats.length > 1 ? ` · 共用${folder.boundChats.length}窗` : '';
        return `
            <div class="fm-folder-row ${active ? 'fm-active' : ''}" data-select-folder="${escapeHtml(folder.id)}" data-drop-folder="${escapeHtml(folder.id)}">
                <i class="${ico} fm-fld-ico"></i>
                <span class="fm-folder-label" title="${escapeHtml(folder.name + multiHint)}">${escapeHtml(folder.name)}</span>
                ${isCurrentChat ? '<span class="fm-tag-cur">当前</span>' : ''}
                ${folder.boundChats.length > 1 && !isCurrentChat ? `<span class="fm-badge-count" title="已关联 ${folder.boundChats.length} 个聊天窗口">${folder.boundChats.length}窗</span>` : ''}
                <span class="fm-badge-count">${count}</span>
                <span class="fm-folder-acts">
                    <button type="button" class="fm-mini-btn" data-rename-folder="${escapeHtml(folder.id)}" title="重命名文件夹"><i class="fa-solid fa-pen"></i></button>
                    <button type="button" class="fm-mini-btn" data-bind-folder="${escapeHtml(folder.id)}" title="绑定/关联聊天窗口"><i class="fa-solid fa-link"></i></button>
                    <button type="button" class="fm-mini-btn" data-delete-folder="${escapeHtml(folder.id)}" title="删除文件夹"><i class="fa-solid fa-trash"></i></button>
                </span>
            </div>
        `;
    }

    function renderMainHeaderHTML(cur) {
        let title = '最近便笺';
        let sub = '点击左侧文件夹可按角色或聊天查看';
        let actions = '';

        if (searchQuery.trim()) {
            title = `搜索：“${searchQuery.trim()}”`;
            sub = searchScope === 'all' ? '范围：全部文件夹' : '范围：当前文件夹';
        } else if (activeFolderId === VIEW_STARRED) {
            title = '星标置顶';
            sub = '所有带星标的重要便笺';
        } else if (activeFolderId === VIEW_RECENT) {
            title = '最近便笺';
            sub = cur.inChat ? `当前聊天：${cur.ownerName} · ${cur.chatId}` : '酒馆主界面 · 浏览全部便笺';
            actions = `<button type="button" class="fm-pill-btn fm-primary" id="fm-btn-quick-new"><i class="fa-solid fa-plus"></i><span>新建便笺</span></button>`;
        } else if (activeFolderId === DRAFT_FOLDER_ID) {
            title = cur.chatId || '当前聊天';
            sub = `${cur.ownerName} · 新建首条便笺或改名后自动保存此文件夹`;
            actions = `
                <button type="button" class="fm-pill-btn" id="fm-btn-draft-rename" title="给当前聊天文件夹起名"><i class="fa-solid fa-pen"></i><span>改名</span></button>
                <button type="button" class="fm-pill-btn fm-primary" id="fm-btn-new-note"><i class="fa-solid fa-plus"></i><span>新建便笺</span></button>
            `;
        } else {
            const fld = store.folders.find(f => f.id === activeFolderId);
            if (fld) {
                title = fld.name;
                const ownerLabel = fld.ownerType === 'root'
                    ? '全局文件夹'
                    : resolveOwnerInfo(fld.ownerType, fld.ownerKey, fld.ownerName).name;
                const bindDesc = fld.boundChats.length
                    ? `已关联 ${fld.boundChats.length} 个聊天窗口`
                    : '未绑定聊天窗口';
                sub = `${ownerLabel} · ${bindDesc}`;
                actions = `
                    <button type="button" class="fm-pill-btn" id="fm-btn-fld-rename" data-rename-folder="${escapeHtml(fld.id)}" title="重命名文件夹"><i class="fa-solid fa-pen"></i></button>
                    <button type="button" class="fm-pill-btn" id="fm-btn-fld-bind" data-bind-folder="${escapeHtml(fld.id)}" title="绑定/续写关联聊天"><i class="fa-solid fa-link"></i><span>关联聊天</span></button>
                    <button type="button" class="fm-pill-btn fm-primary" id="fm-btn-new-note"><i class="fa-solid fa-plus"></i><span>新建便笺</span></button>
                `;
            }
        }

        return `
            <div class="fm-main-bar">
                <div class="fm-main-title-wrap">
                    <div class="fm-main-title">${escapeHtml(title)}</div>
                    <div class="fm-main-sub">${escapeHtml(sub)}</div>
                </div>
                ${actions}
            </div>
        `;
    }

    function renderNotesColHTML(cur) {
        const notes = getNotesForActiveView();
        const showFolderTag = Boolean(searchQuery.trim() || activeFolderId === VIEW_RECENT || activeFolderId === VIEW_STARRED);

        if (activeFolderId === DRAFT_FOLDER_ID && !searchQuery.trim()) {
            const sameOwnerFolders = store.folders.filter(f => f.ownerType === cur.ownerType && f.ownerKey === cur.ownerKey);
            return `
                <div class="fm-notes-col fm-full-col">
                    <div class="fm-empty">
                        ${FISH_SVG}
                        <div class="fm-empty-title">当前聊天还没有便笺</div>
                        <div class="fm-empty-desc">记下第一条剧情细节后，会自动归入「${escapeHtml(cur.ownerName)}」文件夹下，不写不占地方。</div>
                        <div class="fm-empty-actions">
                            <button type="button" class="fm-pill-btn fm-primary" id="fm-draft-create-note"><i class="fa-solid fa-plus"></i><span>新建第一条便笺</span></button>
                            ${sameOwnerFolders.length ? `<button type="button" class="fm-pill-btn" id="fm-draft-inherit"><i class="fa-solid fa-link"></i><span>沿用同角色旧文件夹（续写二窗）</span></button>` : ''}
                        </div>
                    </div>
                </div>
            `;
        }

        if (notes.length === 0) {
            return `
                <div class="fm-notes-col fm-full-col">
                    <div class="fm-empty">
                        ${FISH_SVG}
                        <div class="fm-empty-title">${searchQuery.trim() ? '没有搜到匹配的便笺' : '这里空空的'}</div>
                        <div class="fm-empty-desc">${searchQuery.trim() ? '换个关键词试试，或切换到“搜全部”。' : '点右上角「新建便笺」，或在聊天中划词一键存入。'}</div>
                    </div>
                </div>
            `;
        }

        const cards = notes.map(n => {
            const active = n.id === activeNoteId;
            const snippet = (n.content || '').replace(/\s+/g, ' ').trim() || '（暂无正文）';
            const remarkLine = (n.remark || '').replace(/\s+/g, ' ').trim();
            return `
                <div class="fm-note-card ${active ? 'fm-active' : ''}" data-note-id="${escapeHtml(n.id)}" draggable="true">
                    <div class="fm-note-card-top">
                        <div class="fm-note-card-title">${escapeHtml(n.title || '未命名便笺')}</div>
                        ${n.pinned ? '<i class="fa-solid fa-star fm-star-ico" title="已置顶"></i>' : ''}
                        <button type="button" class="fm-mini-btn fm-card-del-btn" data-quick-del-note="${escapeHtml(n.id)}" title="删除便笺"><i class="fa-solid fa-trash"></i></button>
                    </div>
                    <div class="fm-note-card-snippet">${escapeHtml(snippet)}</div>
                    ${remarkLine ? `<div class="fm-note-card-remark" title="${escapeHtml(remarkLine)}">备注：${escapeHtml(remarkLine)}</div>` : ''}
                    <div class="fm-note-card-meta">
                        ${showFolderTag ? `<span class="fm-note-card-folder" title="${escapeHtml(getFolderDisplayPath(n.folderId))}">${escapeHtml(getFolderDisplayPath(n.folderId))}</span>` : '<span></span>'}
                        <span>${escapeHtml(formatTime(n.updatedAt))}</span>
                    </div>
                </div>
            `;
        }).join('');

        return `<div class="fm-notes-col" id="fm-notes-col">${cards}</div>`;
    }

    function renderEditorColHTML() {
        const notes = getNotesForActiveView();
        if (notes.length === 0) return '';
        let note = notes.find(n => n.id === activeNoteId);
        if (!note) {
            note = notes[0];
            activeNoteId = note.id;
        }
        const folderPath = getFolderDisplayPath(note.folderId);
        return `
            <div class="fm-editor-col" id="fm-editor-col">
                <div class="fm-editor-toolbar">
                    <button type="button" class="fm-pill-btn fm-mobile-only" id="fm-btn-back-list"><i class="fa-solid fa-arrow-left"></i><span>返回</span></button>
                    <button type="button" class="fm-pill-btn" id="fm-btn-copy" title="复制便笺正文"><i class="fa-regular fa-copy"></i><span>复制</span></button>
                    <button type="button" class="fm-pill-btn fm-primary" id="fm-btn-insert" title="在聊天输入框光标位置插入正文"><i class="fa-solid fa-arrow-turn-down"></i><span>插入输入框</span></button>
                    <div style="flex:1;"></div>
                    <button type="button" class="fm-icon-btn ${note.pinned ? 'fm-active' : ''}" id="fm-btn-pin" title="${note.pinned ? '取消置顶' : '星标置顶'}">
                        <i class="${note.pinned ? 'fa-solid' : 'fa-regular'} fa-star" style="${note.pinned ? 'color:var(--fm-star);' : ''}"></i>
                    </button>
                    <button type="button" class="fm-icon-btn" id="fm-btn-export-img" title="导出为高清图片"><i class="fa-regular fa-image"></i></button>
                    <button type="button" class="fm-icon-btn" id="fm-btn-move" title="移动到其他文件夹"><i class="fa-solid fa-folder-tree"></i></button>
                    <button type="button" class="fm-icon-btn fm-danger-btn" id="fm-btn-del-note" title="删除这条便笺"><i class="fa-solid fa-trash"></i></button>
                </div>
                <input type="text" class="fm-editor-title" id="fm-edit-title" placeholder="输入便笺标题…" value="${escapeHtml(note.title)}">
                <textarea class="fm-editor-textarea" id="fm-edit-content" placeholder="在这里记下剧情细节、划词原文或设定…">${escapeHtml(note.content)}</textarea>
                <div class="fm-remark-box">
                    <div class="fm-remark-head">
                        <span><i class="fa-regular fa-comment-dots"></i> 备注 / 批注</span>
                        <button type="button" class="fm-mini-btn" id="fm-btn-copy-remark" title="复制备注"><i class="fa-regular fa-copy"></i></button>
                    </div>
                    <textarea class="fm-editor-remark" id="fm-edit-remark" placeholder="写点自己的备注、伏笔提醒或想法…">${escapeHtml(note.remark || '')}</textarea>
                </div>
                <div class="fm-editor-footer">
                    <span title="${escapeHtml(folderPath)}">📁 ${escapeHtml(folderPath)}</span>
                    <span id="fm-save-hint">${(note.content || '').length} 字${(note.remark || '').length ? ` · 备注 ${note.remark.length} 字` : ''} · 已自动保存</span>
                </div>
            </div>
        `;
    }

    function renderSettingsHTML() {
        const s = store.settings;
        const themeCards = THEMES.map(t => `
            <button type="button" class="fm-theme-card ${s.theme === t.id ? 'fm-active' : ''}" data-pick-theme="${t.id}">
                <div class="fm-theme-swatches">${t.swatches.map(c => `<span class="fm-swatch" style="background:${c};"></span>`).join('')}</div>
                <div style="font-size:13px;font-weight:700;">${escapeHtml(t.name)}</div>
                <div style="font-size:11px;color:var(--fm-muted);">${escapeHtml(t.desc)}</div>
            </button>
        `).join('');

        const hasBE = Boolean(mainWin.BookExcerpt && mainWin.BookExcerpt.apiVersion >= 1);

        return `
            <div class="fm-settings-view">
                <div style="display:flex;align-items:center;justify-content:space-between;">
                    <div style="font-size:15px;font-weight:700;">外观与设置</div>
                    <button type="button" class="fm-pill-btn" id="fm-settings-back"><i class="fa-solid fa-arrow-left"></i><span>返回便笺</span></button>
                </div>

                <div class="fm-setting-card">
                    <div class="fm-setting-card-title"><i class="fa-solid fa-palette"></i> 外观皮肤</div>
                    <div class="fm-theme-grid">${themeCards}</div>
                </div>

                <div class="fm-setting-card">
                    <div class="fm-setting-card-title"><i class="fa-solid fa-sliders"></i> 悬浮球与划词</div>
                    <div class="fm-setting-row">
                        <div>
                            <div>显示小鱼悬浮球</div>
                            <div class="fm-setting-row-desc">隐藏后仍可从魔棒菜单打开</div>
                        </div>
                        <label class="fm-switch">
                            <input type="checkbox" id="fm-set-fab" ${s.showFab ? 'checked' : ''}>
                            <span class="fm-switch-slider"></span>
                        </label>
                    </div>
                    <div class="fm-setting-row">
                        <div>
                            <div>开启划词记便笺</div>
                            <div class="fm-setting-row-desc">${hasBE ? '已检测到「书摘」，按钮自动融入书摘划词条' : '选中聊天文字时弹出快捷记便笺小条'}</div>
                        </div>
                        <label class="fm-switch">
                            <input type="checkbox" id="fm-set-sel" ${s.enableSelection ? 'checked' : ''}>
                            <span class="fm-switch-slider"></span>
                        </label>
                    </div>
                    <div class="fm-setting-row">
                        <div>
                            <div>划词保存方式</div>
                            <div class="fm-setting-row-desc">弹窗式可选择追加到已有便笺，秒存式点一下直接保存</div>
                        </div>
                        <div class="fm-seg">
                            <button type="button" class="${s.selectionMode === 'popup' ? 'fm-active' : ''}" data-sel-mode="popup">弹窗确认</button>
                            <button type="button" class="${s.selectionMode === 'instant' ? 'fm-active' : ''}" data-sel-mode="instant">一键秒存</button>
                        </div>
                    </div>
                    <div>
                        <button type="button" class="fm-pill-btn" id="fm-set-reset-fab"><i class="fa-solid fa-arrows-rotate"></i><span>重置悬浮球与窗口位置</span></button>
                    </div>
                </div>

                <div class="fm-setting-card">
                    <div class="fm-setting-card-title"><i class="fa-solid fa-cloud"></i> 数据同步与备份</div>
                    <div class="fm-setting-row">
                        <div>
                            <div>酒馆后台文件同步</div>
                            <div class="fm-setting-row-desc" id="fm-sync-status">${escapeHtml(lastSyncStatus)}</div>
                        </div>
                        <button type="button" class="fm-pill-btn" id="fm-btn-sync-now"><i class="fa-solid fa-rotate"></i><span>立即同步</span></button>
                    </div>
                    <div style="display:flex;flex-wrap:wrap;gap:8px;">
                        <button type="button" class="fm-pill-btn" id="fm-btn-export-json"><i class="fa-solid fa-download"></i><span>导出备份 (JSON)</span></button>
                        <button type="button" class="fm-pill-btn" id="fm-btn-import-json"><i class="fa-solid fa-upload"></i><span>导入备份</span></button>
                        <button type="button" class="fm-pill-btn" id="fm-btn-export-txt"><i class="fa-regular fa-file-lines"></i><span>导出纯文本 (TXT)</span></button>
                        <input type="file" id="fm-import-file" accept=".json,application/json" style="display:none;">
                    </div>
                </div>
            </div>
        `;
    }

    function updateSyncStatusEl() {
        const el = panelEl?.querySelector('#fm-sync-status');
        if (el) el.textContent = lastSyncStatus;
    }

    // =========================================================================
    // 面板事件绑定
    // =========================================================================
    function bindBodyEvents(body, cur) {
        body.querySelector('#fm-sidebar-scrim')?.addEventListener('click', () => {
            mobileSidebarOpen = false;
            syncMobileSidebar();
        });

        // 搜索框
        const searchInput = body.querySelector('#fm-search-input');
        searchInput?.addEventListener('input', (e) => {
            const pos = e.target.selectionStart;
            searchQuery = e.target.value;
            renderPanel();
            const nextInput = panelEl.querySelector('#fm-search-input');
            if (nextInput) {
                nextInput.focus();
                try { nextInput.setSelectionRange(pos, pos); } catch { /* ignore */ }
            }
        });
        body.querySelector('#fm-search-clear')?.addEventListener('click', () => {
            searchQuery = '';
            renderPanel();
        });
        body.querySelectorAll('[data-scope]').forEach(btn => {
            btn.addEventListener('click', () => {
                searchScope = btn.dataset.scope;
                renderPanel();
            });
        });

        // 展开/收起角色文件夹
        body.querySelectorAll('[data-toggle-owner]').forEach(row => {
            row.addEventListener('click', (e) => {
                if (e.target.closest('button')) return;
                const key = row.dataset.toggleOwner;
                if (expandedOwners.has(key)) expandedOwners.delete(key);
                else expandedOwners.add(key);
                renderPanel();
            });
        });

        // 新建最外层自定义文件夹
        body.querySelector('[data-new-folder-owner="root"]')?.addEventListener('click', () => {
            promptNewFolder('root', '', '');
        });

        // 新建角色/群聊下子文件夹
        body.querySelectorAll('[data-new-sub-owner-type]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                promptNewFolder(btn.dataset.newSubOwnerType, btn.dataset.newSubOwnerKey, btn.dataset.newSubOwnerName);
            });
        });

        // 切换选中文件夹
        body.querySelectorAll('[data-select-folder]').forEach(row => {
            row.addEventListener('click', (e) => {
                if (e.target.closest('button')) return;
                activeFolderId = row.dataset.selectFolder;
                searchQuery = '';
                mobileSidebarOpen = false;
                mobileEditing = false;
                const list = getNotesForActiveView();
                activeNoteId = list.length ? list[0].id : null;
                renderPanel();
            });
        });

        // 文件夹操作按钮（侧边栏 + 顶部栏共用）
        body.querySelectorAll('[data-rename-folder]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                promptRenameFolder(btn.dataset.renameFolder);
            });
        });
        body.querySelectorAll('[data-bind-folder]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                openBindChatsModal(btn.dataset.bindFolder);
            });
        });
        body.querySelectorAll('[data-delete-folder]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                confirmDeleteFolder(btn.dataset.deleteFolder);
            });
        });

        // 拖拽便笺到文件夹（电脑端）
        body.querySelectorAll('[data-drop-folder]').forEach(row => {
            row.addEventListener('dragover', (e) => {
                if (!draggedNoteId) return;
                e.preventDefault();
                row.classList.add('fm-drop-over');
            });
            row.addEventListener('dragleave', () => row.classList.remove('fm-drop-over'));
            row.addEventListener('drop', (e) => {
                e.preventDefault();
                row.classList.remove('fm-drop-over');
                const targetFolderId = row.dataset.dropFolder;
                if (draggedNoteId && targetFolderId) {
                    moveNoteToFolder(draggedNoteId, targetFolderId);
                    draggedNoteId = null;
                }
            });
        });

        // 新建便笺按钮
        body.querySelector('#fm-btn-new-note')?.addEventListener('click', () => createNoteInActiveFolder());
        body.querySelector('#fm-draft-create-note')?.addEventListener('click', () => createNoteInActiveFolder());
        body.querySelector('#fm-btn-draft-rename')?.addEventListener('click', () => {
            openInputDialog({
                title: '给当前聊天文件夹起名',
                label: '文件夹名称',
                value: cur.chatId || '',
                placeholder: '例如：现代校园线 / 第一卷',
                onConfirm: (name) => {
                    const fld = ensureCurrentChatFolder(name);
                    if (fld) {
                        activeFolderId = fld.id;
                        renderPanel();
                    }
                },
            });
        });
        body.querySelector('#fm-draft-inherit')?.addEventListener('click', () => openInheritFolderModal(cur));
        body.querySelector('#fm-btn-quick-new')?.addEventListener('click', () => {
            if (cur.inChat) {
                const fld = ensureCurrentChatFolder();
                if (fld) {
                    activeFolderId = fld.id;
                    createNoteInActiveFolder();
                }
                return;
            }
            if (store.folders.length === 0) {
                const now = Date.now();
                const fld = {
                    id: genId('fld'),
                    kind: 'custom',
                    ownerType: 'root',
                    ownerKey: '',
                    ownerName: '',
                    name: '随手记',
                    boundChats: [],
                    createdAt: now,
                    updatedAt: now,
                };
                store.folders.push(fld);
                activeFolderId = fld.id;
                createNoteInActiveFolder();
            } else {
                openFolderPickerDialog({
                    title: '选择要存入的文件夹',
                    onSelect: (fldId) => {
                        activeFolderId = fldId;
                        createNoteInActiveFolder();
                    },
                });
            }
        });

        // 便笺卡片点击、快捷删除与拖拽
        body.querySelectorAll('[data-quick-del-note]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                confirmDeleteNote(btn.dataset.quickDelNote);
            });
        });
        body.querySelectorAll('.fm-note-card').forEach(card => {
            card.addEventListener('click', (e) => {
                if (e.target.closest('[data-quick-del-note]')) return;
                activeNoteId = card.dataset.noteId;
                mobileEditing = true;
                renderPanel();
            });
            card.addEventListener('dragstart', (e) => {
                draggedNoteId = card.dataset.noteId;
                card.classList.add('fm-dragging-card');
                try { e.dataTransfer.setData('text/plain', draggedNoteId); } catch { /* ignore */ }
            });
            card.addEventListener('dragend', () => {
                draggedNoteId = null;
                card.classList.remove('fm-dragging-card');
                body.querySelectorAll('.fm-drop-over').forEach(el => el.classList.remove('fm-drop-over'));
            });
        });

        // 编辑器事件
        const note = store.notes.find(n => n.id === activeNoteId);
        if (note) {
            const titleEl = body.querySelector('#fm-edit-title');
            const contentEl = body.querySelector('#fm-edit-content');
            const remarkEl = body.querySelector('#fm-edit-remark');
            const hintEl = body.querySelector('#fm-save-hint');

            const onEdit = () => {
                note.title = titleEl.value;
                note.content = contentEl.value;
                note.remark = remarkEl ? remarkEl.value : (note.remark || '');
                note.updatedAt = Date.now();
                const escId = mainWin.CSS?.escape ? mainWin.CSS.escape(note.id) : note.id;
                const cardEl = body.querySelector(`.fm-note-card[data-note-id="${escId}"]`);
                const cardTitle = cardEl?.querySelector('.fm-note-card-title');
                const cardSnippet = cardEl?.querySelector('.fm-note-card-snippet');
                if (cardTitle) cardTitle.textContent = note.title || '未命名便笺';
                if (cardSnippet) cardSnippet.textContent = (note.content || '').replace(/\s+/g, ' ').trim() || '（暂无正文）';
                if (cardEl) {
                    const remarkLine = (note.remark || '').replace(/\s+/g, ' ').trim();
                    let remarkPreview = cardEl.querySelector('.fm-note-card-remark');
                    if (remarkLine) {
                        if (!remarkPreview) {
                            remarkPreview = mainDoc.createElement('div');
                            remarkPreview.className = 'fm-note-card-remark';
                            cardEl.insertBefore(remarkPreview, cardEl.querySelector('.fm-note-card-meta'));
                        }
                        remarkPreview.textContent = `备注：${remarkLine}`;
                        remarkPreview.title = remarkLine;
                    } else if (remarkPreview) {
                        remarkPreview.remove();
                    }
                }
                if (hintEl) {
                    hintEl.textContent = `${note.content.length} 字${note.remark.length ? ` · 备注 ${note.remark.length} 字` : ''} · 已自动保存`;
                }
                scheduleSave();
            };
            titleEl?.addEventListener('input', onEdit);
            contentEl?.addEventListener('input', onEdit);
            remarkEl?.addEventListener('input', onEdit);

            body.querySelector('#fm-btn-back-list')?.addEventListener('click', () => {
                mobileEditing = false;
                renderPanel();
            });
            body.querySelector('#fm-btn-copy')?.addEventListener('click', async () => {
                const ok = await copyText(note.content || note.remark || '');
                notify(ok ? '已复制正文到剪贴板。' : '复制失败，请手动选中复制。', ok ? 'success' : 'error');
            });
            body.querySelector('#fm-btn-copy-remark')?.addEventListener('click', async () => {
                if (!(note.remark || '').trim()) {
                    notify('备注为空。', 'info');
                    return;
                }
                const ok = await copyText(note.remark);
                notify(ok ? '已复制备注到剪贴板。' : '复制失败，请手动选中复制。', ok ? 'success' : 'error');
            });
            body.querySelector('#fm-btn-insert')?.addEventListener('click', () => {
                insertTextAtCursor(note.content || note.remark || '');
            });
            body.querySelector('#fm-btn-pin')?.addEventListener('click', () => {
                note.pinned = !note.pinned;
                note.updatedAt = Date.now();
                scheduleSave();
                renderPanel();
            });
            body.querySelector('#fm-btn-export-img')?.addEventListener('click', () => {
                openExportImageModal(note);
            });
            body.querySelector('#fm-btn-move')?.addEventListener('click', () => {
                openFolderPickerDialog({
                    title: '移动便笺到文件夹',
                    excludeFolderId: note.folderId,
                    onSelect: (targetId) => moveNoteToFolder(note.id, targetId),
                });
            });
            body.querySelector('#fm-btn-del-note')?.addEventListener('click', () => {
                confirmDeleteNote(note.id);
            });
        }
    }

    function bindSettingsEvents(body) {
        body.querySelector('#fm-settings-back')?.addEventListener('click', () => {
            activeView = 'notes';
            renderPanel();
        });
        body.querySelectorAll('[data-pick-theme]').forEach(btn => {
            btn.addEventListener('click', () => {
                store.settings.theme = btn.dataset.pickTheme;
                applyTheme();
                scheduleSave();
                renderPanel();
            });
        });
        body.querySelector('#fm-set-fab')?.addEventListener('change', (e) => {
            store.settings.showFab = e.target.checked;
            syncFabVisibility();
            syncExtSettingsUI();
            scheduleSave();
        });
        body.querySelector('#fm-set-sel')?.addEventListener('change', (e) => {
            store.settings.enableSelection = e.target.checked;
            syncExtSettingsUI();
            syncBookExcerptIntegration();
            scheduleSave();
        });
        body.querySelectorAll('[data-sel-mode]').forEach(btn => {
            btn.addEventListener('click', () => {
                store.settings.selectionMode = btn.dataset.selMode;
                scheduleSave();
                renderPanel();
            });
        });
        body.querySelector('#fm-set-reset-fab')?.addEventListener('click', () => {
            store.settings.fabPos = null;
            store.settings.fabPosMobile = null;
            store.settings.windowRect = null;
            applyFabPosition();
            if (panelEl) {
                panelEl.classList.remove('fm-positioned', 'fm-maximized');
                panelEl.style.left = '';
                panelEl.style.top = '';
                panelEl.style.width = '';
                panelEl.style.height = '';
            }
            isPanelMaximized = false;
            scheduleSave();
            notify('已重置悬浮球与窗口位置。', 'info');
        });
        body.querySelector('#fm-btn-sync-now')?.addEventListener('click', async () => {
            const ok = await uploadServerData(false);
            if (ok) notify('已同步到酒馆后台。', 'success');
        });
        body.querySelector('#fm-btn-export-json')?.addEventListener('click', exportBackupJson);
        body.querySelector('#fm-btn-export-txt')?.addEventListener('click', exportNotesTxt);
        const fileInput = body.querySelector('#fm-import-file');
        body.querySelector('#fm-btn-import-json')?.addEventListener('click', () => fileInput?.click());
        fileInput?.addEventListener('change', (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            importBackupJson(file);
            fileInput.value = '';
        });
    }

    // =========================================================================
    // 文件夹与便笺操作
    // =========================================================================
    function createNoteInActiveFolder(initialTitle = '', initialContent = '', initialRemark = '') {
        let folderId = activeFolderId;
        if (folderId === DRAFT_FOLDER_ID) {
            const fld = ensureCurrentChatFolder();
            if (!fld) {
                notify('当前未进入聊天。', 'warning');
                return null;
            }
            folderId = fld.id;
            activeFolderId = fld.id;
        }
        if (!store.folders.some(f => f.id === folderId)) {
            notify('请先选择一个文件夹。', 'info');
            return null;
        }
        const now = Date.now();
        const note = {
            id: genId('note'),
            folderId,
            title: initialTitle,
            content: initialContent,
            remark: initialRemark,
            pinned: false,
            createdAt: now,
            updatedAt: now,
        };
        store.notes.unshift(note);
        activeNoteId = note.id;
        mobileEditing = true;
        scheduleSave();
        syncFabVisibility();
        renderPanel();
        setTimeout(() => {
            panelEl?.querySelector(initialTitle ? '#fm-edit-content' : '#fm-edit-title')?.focus();
        }, 30);
        return note;
    }

    function moveNoteToFolder(noteId, targetFolderId) {
        const note = store.notes.find(n => n.id === noteId);
        const target = store.folders.find(f => f.id === targetFolderId);
        if (!note || !target || note.folderId === targetFolderId) return;
        note.folderId = targetFolderId;
        note.updatedAt = Date.now();
        scheduleSave();
        syncFabVisibility();
        renderPanel();
        notify(`已移动到「${target.name}」。`, 'success');
    }

    function confirmDeleteNote(noteId) {
        const target = store.notes.find(n => n.id === noteId);
        if (!target) return;
        openConfirmDialog({
            title: '删除便笺',
            message: `确定删除「${target.title || '未命名便笺'}」吗？删除后无法恢复。`,
            danger: true,
            onConfirm: () => {
                store.notes = store.notes.filter(n => n.id !== noteId);
                if (activeNoteId === noteId) {
                    activeNoteId = null;
                    mobileEditing = false;
                }
                scheduleSave();
                syncFabVisibility();
                renderPanel();
                notify('已删除便笺。', 'info');
            },
        });
    }

    function promptNewFolder(ownerType, ownerKey, ownerName) {
        const title = ownerType === 'root' ? '新建全局文件夹' : `在「${ownerName}」下新建子文件夹`;
        openInputDialog({
            title,
            label: '文件夹名称',
            value: '',
            placeholder: ownerType === 'root' ? '例如：通用设定 / 小剧场 / 灵感集' : '例如：全路线通用设定',
            onConfirm: (name) => {
                const trimmed = name.trim();
                if (!trimmed) return;
                const now = Date.now();
                const fld = {
                    id: genId('fld'),
                    kind: 'custom',
                    ownerType,
                    ownerKey: ownerKey || '',
                    ownerName: ownerName || '',
                    name: trimmed,
                    boundChats: [],
                    createdAt: now,
                    updatedAt: now,
                };
                store.folders.push(fld);
                if (ownerType !== 'root') expandedOwners.add(`${ownerType}:${ownerKey}`);
                activeFolderId = fld.id;
                activeNoteId = null;
                mobileEditing = false;
                scheduleSave();
                renderPanel();
                notify(`已新建文件夹「${trimmed}」。`, 'success');
            },
        });
    }

    function promptRenameFolder(folderId) {
        const fld = store.folders.find(f => f.id === folderId);
        if (!fld) return;
        openInputDialog({
            title: '重命名文件夹',
            label: '新名称',
            value: fld.name,
            placeholder: '输入文件夹名称',
            onConfirm: (name) => {
                const trimmed = name.trim();
                if (!trimmed) return;
                fld.name = trimmed;
                fld.updatedAt = Date.now();
                scheduleSave();
                renderPanel();
            },
        });
    }

    function confirmDeleteFolder(folderId) {
        const fld = store.folders.find(f => f.id === folderId);
        if (!fld) return;
        const count = store.notes.filter(n => n.folderId === folderId).length;
        const msg = count > 0
            ? `确定删除文件夹「${fld.name}」吗？里面的 ${count} 条便笺也会一并删除，无法恢复。`
            : `确定删除空文件夹「${fld.name}」吗？`;
        openConfirmDialog({
            title: '删除文件夹',
            message: msg,
            danger: true,
            onConfirm: () => {
                store.folders = store.folders.filter(f => f.id !== folderId);
                store.notes = store.notes.filter(n => n.folderId !== folderId);
                if (activeFolderId === folderId) {
                    activeFolderId = VIEW_RECENT;
                    activeNoteId = null;
                }
                scheduleSave();
                syncFabVisibility();
                renderPanel();
                notify(`已删除文件夹「${fld.name}」。`, 'info');
            },
        });
    }

    function bindChatToFolder(folderId, chatId, replaceExisting, integrityId = '') {
        const fld = store.folders.find(f => f.id === folderId);
        const cleanId = stripJsonl(chatId);
        if (!fld || !cleanId) return;
        if (!Array.isArray(fld.boundIntegrityIds)) fld.boundIntegrityIds = [];
        // 从其他文件夹解除该 chatId 与 integrityId 的旧绑定，防止一个聊天命中多个文件夹
        for (const other of store.folders) {
            if (other.id !== folderId) {
                if (other.boundChats.some(id => stripJsonl(id) === cleanId)) {
                    other.boundChats = other.boundChats.filter(id => stripJsonl(id) !== cleanId);
                }
                if (integrityId && Array.isArray(other.boundIntegrityIds) && other.boundIntegrityIds.includes(integrityId)) {
                    other.boundIntegrityIds = other.boundIntegrityIds.filter(id => id !== integrityId);
                }
            }
        }
        if (replaceExisting) {
            fld.boundChats = [cleanId];
            fld.boundIntegrityIds = integrityId ? [integrityId] : [];
        } else {
            if (!fld.boundChats.some(id => stripJsonl(id) === cleanId)) {
                fld.boundChats.push(cleanId);
            }
            if (integrityId && !fld.boundIntegrityIds.includes(integrityId)) {
                fld.boundIntegrityIds.push(integrityId);
            }
        }
        fld.updatedAt = Date.now();
        scheduleSave();
        syncFabVisibility();
    }

    function openBindChatsModal(folderId) {
        const fld = store.folders.find(f => f.id === folderId);
        if (!fld) return;
        const cur = getChatContext();
        const isAlreadyBound = cur.inChat && fld.boundChats.includes(cur.chatId);

        ensureDialogModal();
        const card = dialogModalEl.querySelector('.fm-modal-card');
        card.innerHTML = `
            <div class="fm-modal-head">
                <span>🔗 关联聊天窗口 · ${escapeHtml(fld.name)}</span>
                <button type="button" class="fm-icon-btn" data-close-dialog><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="fm-modal-body">
                <div style="font-size:12.5px;color:var(--fm-muted);line-height:1.5;">
                    开新窗口续写时，可把新聊天也关联到这个文件夹，实现 1 窗、2 窗共用同一套便笺。
                </div>
                <div class="fm-field">
                    <label>已关联的聊天窗口（${fld.boundChats.length}）</label>
                    <div class="fm-bind-list" id="fm-bind-list">
                        ${fld.boundChats.length === 0
                            ? '<div style="font-size:12.5px;color:var(--fm-muted);padding:4px 0;">暂未关联任何聊天窗口</div>'
                            : fld.boundChats.map(cid => `
                                <div class="fm-bind-chip">
                                    <span title="${escapeHtml(cid)}">${escapeHtml(cid)}${cur.inChat && cur.chatId === cid ? '（当前）' : ''}</span>
                                    <button type="button" class="fm-mini-btn" data-unbind-chat="${escapeHtml(cid)}" title="解除关联"><i class="fa-solid fa-xmark"></i></button>
                                </div>
                            `).join('')}
                    </div>
                </div>
                ${cur.inChat && !isAlreadyBound ? `
                <div class="fm-field">
                    <label>当前所在聊天：${escapeHtml(cur.ownerName)} / ${escapeHtml(cur.chatId)}</label>
                    <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:2px;">
                        <button type="button" class="fm-pill-btn fm-primary" id="fm-bind-add"><i class="fa-solid fa-plus"></i><span>关联当前聊天（多窗共用）</span></button>
                        <button type="button" class="fm-pill-btn" id="fm-bind-replace"><i class="fa-solid fa-arrows-rotate"></i><span>改绑为当前聊天（替换旧绑定）</span></button>
                    </div>
                </div>` : ''}
                ${cur.inChat && isAlreadyBound ? `<div style="font-size:12.5px;color:var(--fm-accent);">✓ 当前聊天已关联到此文件夹。</div>` : ''}
                ${!cur.inChat ? `<div style="font-size:12.5px;color:var(--fm-muted);">提示：进入某个聊天后，再点此处可一键关联新聊天窗口。</div>` : ''}
            </div>
            <div class="fm-modal-foot">
                <button type="button" class="fm-pill-btn" data-close-dialog>完成</button>
            </div>
        `;

        card.querySelectorAll('[data-close-dialog]').forEach(b => b.addEventListener('click', closeDialogModal));
        card.querySelectorAll('[data-unbind-chat]').forEach(b => {
            b.addEventListener('click', () => {
                const cid = b.dataset.unbindChat;
                fld.boundChats = fld.boundChats.filter(x => x !== cid);
                if (cur.inChat && stripJsonl(cid) === stripJsonl(cur.chatId) && cur.integrityId && Array.isArray(fld.boundIntegrityIds)) {
                    fld.boundIntegrityIds = fld.boundIntegrityIds.filter(x => x !== cur.integrityId);
                }
                if (fld.boundChats.length === 0) {
                    fld.boundIntegrityIds = [];
                }
                fld.updatedAt = Date.now();
                scheduleSave();
                syncFabVisibility();
                openBindChatsModal(folderId);
                renderPanel();
            });
        });
        card.querySelector('#fm-bind-add')?.addEventListener('click', () => {
            bindChatToFolder(folderId, cur.chatId, false, cur.integrityId);
            activeFolderId = folderId;
            openBindChatsModal(folderId);
            renderPanel();
            notify('已关联当前聊天，多窗口共用此文件夹。', 'success');
        });
        card.querySelector('#fm-bind-replace')?.addEventListener('click', () => {
            bindChatToFolder(folderId, cur.chatId, true, cur.integrityId);
            activeFolderId = folderId;
            openBindChatsModal(folderId);
            renderPanel();
            notify('已改绑为当前聊天。', 'success');
        });

        dialogModalEl.classList.add('fm-open');
    }

    function openInheritFolderModal(cur) {
        const candidates = store.folders.filter(f => f.ownerType === cur.ownerType && f.ownerKey === cur.ownerKey);
        if (!candidates.length) return;
        ensureDialogModal();
        const card = dialogModalEl.querySelector('.fm-modal-card');
        card.innerHTML = `
            <div class="fm-modal-head">
                <span>🔗 沿用「${escapeHtml(cur.ownerName)}」的旧文件夹</span>
                <button type="button" class="fm-icon-btn" data-close-dialog><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="fm-modal-body">
                <div style="font-size:12.5px;color:var(--fm-muted);">选择一个已有文件夹，把当前新聊天关联上去（旧窗口与新窗口共用同一套便笺）：</div>
                <div class="fm-folder-pick-list">
                    ${candidates.map(f => {
                        const cnt = store.notes.filter(n => n.folderId === f.id).length;
                        return `<button type="button" class="fm-folder-pick-item" data-inherit-id="${escapeHtml(f.id)}">
                            <span>${escapeHtml(f.name)}</span>
                            <span class="fm-badge-count">${cnt} 条</span>
                        </button>`;
                    }).join('')}
                </div>
            </div>
            <div class="fm-modal-foot">
                <button type="button" class="fm-pill-btn" data-close-dialog>取消</button>
            </div>
        `;
        card.querySelectorAll('[data-close-dialog]').forEach(b => b.addEventListener('click', closeDialogModal));
        card.querySelectorAll('[data-inherit-id]').forEach(b => {
            b.addEventListener('click', () => {
                const fid = b.dataset.inheritId;
                bindChatToFolder(fid, cur.chatId, false, cur.integrityId);
                activeFolderId = fid;
                const list = getNotesForActiveView();
                activeNoteId = list.length ? list[0].id : null;
                closeDialogModal();
                renderPanel();
                notify('已关联到所选文件夹，继续记笔记吧！', 'success');
            });
        });
        dialogModalEl.classList.add('fm-open');
    }

    // =========================================================================
    // 通用对话框（输入 / 确认 / 选文件夹）
    // =========================================================================
    function ensureDialogModal() {
        if (dialogModalEl && mainDoc.body.contains(dialogModalEl)) return;
        dialogModalEl = mainDoc.createElement('div');
        dialogModalEl.id = 'fm-dialog-modal';
        dialogModalEl.className = 'fm-modal-overlay fm-themed';
        dialogModalEl.innerHTML = '<div class="fm-modal-card"></div>';
        dialogModalEl.addEventListener('click', (e) => {
            if (e.target === dialogModalEl) closeDialogModal();
        }, { signal });
        mainDoc.body.appendChild(dialogModalEl);
        applyTheme();
    }

    function closeDialogModal() {
        dialogModalEl?.classList.remove('fm-open');
        dialogModalEl?.querySelector('.fm-modal-card')?.classList.remove('fm-img-modal-card');
    }

    function openInputDialog({ title, label, value = '', placeholder = '', onConfirm }) {
        ensureDialogModal();
        const card = dialogModalEl.querySelector('.fm-modal-card');
        card.innerHTML = `
            <div class="fm-modal-head">
                <span>${escapeHtml(title)}</span>
                <button type="button" class="fm-icon-btn" data-close-dialog><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="fm-modal-body">
                <div class="fm-field">
                    <label>${escapeHtml(label)}</label>
                    <input type="text" class="fm-input" id="fm-dlg-input" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}">
                </div>
            </div>
            <div class="fm-modal-foot">
                <button type="button" class="fm-pill-btn" data-close-dialog>取消</button>
                <button type="button" class="fm-pill-btn fm-primary" id="fm-dlg-ok">确定</button>
            </div>
        `;
        const input = card.querySelector('#fm-dlg-input');
        const submit = () => {
            const v = input.value.trim();
            if (!v) {
                notify('名称不能为空。', 'warning');
                return;
            }
            closeDialogModal();
            onConfirm?.(v);
        };
        card.querySelectorAll('[data-close-dialog]').forEach(b => b.addEventListener('click', closeDialogModal));
        card.querySelector('#fm-dlg-ok').addEventListener('click', submit);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
        dialogModalEl.classList.add('fm-open');
        setTimeout(() => { input.focus(); input.select(); }, 30);
    }

    function openConfirmDialog({ title, message, danger = false, onConfirm }) {
        ensureDialogModal();
        const card = dialogModalEl.querySelector('.fm-modal-card');
        card.innerHTML = `
            <div class="fm-modal-head">
                <span>${escapeHtml(title)}</span>
                <button type="button" class="fm-icon-btn" data-close-dialog><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="fm-modal-body">
                <div style="font-size:13.5px;line-height:1.55;">${escapeHtml(message)}</div>
            </div>
            <div class="fm-modal-foot">
                <button type="button" class="fm-pill-btn" data-close-dialog>取消</button>
                <button type="button" class="fm-pill-btn ${danger ? '' : 'fm-primary'}" id="fm-dlg-ok" style="${danger ? 'background:var(--fm-danger);color:#fff;border-color:transparent;' : ''}">确定</button>
            </div>
        `;
        card.querySelectorAll('[data-close-dialog]').forEach(b => b.addEventListener('click', closeDialogModal));
        card.querySelector('#fm-dlg-ok').addEventListener('click', () => {
            closeDialogModal();
            onConfirm?.();
        });
        dialogModalEl.classList.add('fm-open');
    }

    function openFolderPickerDialog({ title, excludeFolderId = null, onSelect }) {
        ensureDialogModal();
        const groups = new Map();
        for (const f of store.folders) {
            if (f.id === excludeFolderId) continue;
            const gName = f.ownerType === 'root'
                ? '全局文件夹'
                : resolveOwnerInfo(f.ownerType, f.ownerKey, f.ownerName).name;
            if (!groups.has(gName)) groups.set(gName, []);
            groups.get(gName).push(f);
        }

        let listHTML = '';
        for (const [gName, list] of groups.entries()) {
            listHTML += `<div class="fm-folder-pick-group">${escapeHtml(gName)}</div>`;
            for (const f of list) {
                const cnt = store.notes.filter(n => n.folderId === f.id).length;
                listHTML += `<button type="button" class="fm-folder-pick-item" data-pick-fld="${escapeHtml(f.id)}">
                    <span>${escapeHtml(f.name)}</span>
                    <span class="fm-badge-count">${cnt} 条</span>
                </button>`;
            }
        }
        if (!listHTML) {
            listHTML = '<div style="font-size:13px;color:var(--fm-muted);padding:8px 0;">没有其他可选文件夹。</div>';
        }

        const card = dialogModalEl.querySelector('.fm-modal-card');
        card.innerHTML = `
            <div class="fm-modal-head">
                <span>${escapeHtml(title)}</span>
                <button type="button" class="fm-icon-btn" data-close-dialog><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="fm-modal-body">
                <div class="fm-folder-pick-list">${listHTML}</div>
            </div>
            <div class="fm-modal-foot">
                <button type="button" class="fm-pill-btn" data-close-dialog>取消</button>
            </div>
        `;
        card.querySelectorAll('[data-close-dialog]').forEach(b => b.addEventListener('click', closeDialogModal));
        card.querySelectorAll('[data-pick-fld]').forEach(b => {
            b.addEventListener('click', () => {
                const fid = b.dataset.pickFld;
                closeDialogModal();
                onSelect?.(fid);
            });
        });
        dialogModalEl.classList.add('fm-open');
    }

    // =========================================================================
    // 便笺导出高清图片（纯离线 Canvas，3 套风格，电脑/安卓下载 + iOS 弹图长按）
    // =========================================================================
    function getThemePaletteForImage() {
        const t = store.settings.theme || 'tavern';
        if (t === 'deep-ink') {
            return { bg1: '#0c1524', bg2: '#132238', card: '#182a45', border: '#355682', text: '#e8f1fc', muted: '#93aecf', accent: '#5db7ff', remarkBg: 'rgba(93,183,255,0.12)' };
        }
        if (t === 'warm-cafe') {
            return { bg1: '#1e1510', bg2: '#2c1f17', card: '#34251c', border: '#6c4f3b', text: '#f5e9db', muted: '#bfa58e', accent: '#d89250', remarkBg: 'rgba(216,146,80,0.13)' };
        }
        if (t === 'cream-paper') {
            return { bg1: '#f8f1e3', bg2: '#fdf9f0', card: '#fffdf8', border: '#dcc9ad', text: '#3d3026', muted: '#857362', accent: '#c47b47', remarkBg: 'rgba(196,123,71,0.10)' };
        }
        if (t === 'sky-mist') {
            return { bg1: '#e3f1ff', bg2: '#f5faff', card: 'rgba(255,255,255,0.92)', border: '#bdd9f5', text: '#1c3147', muted: '#5a7896', accent: '#3b8eea', remarkBg: 'rgba(59,142,234,0.10)' };
        }
        // 跟随酒馆：默认优雅深灰蓝
        return { bg1: '#181b24', bg2: '#222634', card: '#282d3d', border: '#414861', text: '#eceef5', muted: '#a0a8be', accent: '#68b0ff', remarkBg: 'rgba(104,176,255,0.12)' };
    }

    function wrapCanvasParagraphs(ctx, text, maxWidth) {
        const lines = [];
        const rawLines = String(text || '').replace(/\r\n/g, '\n').split('\n');
        for (const para of rawLines) {
            if (!para) {
                lines.push('');
                continue;
            }
            const chars = Array.from(para);
            let cur = '';
            for (const ch of chars) {
                const test = cur + ch;
                if (cur && ctx.measureText(test).width > maxWidth) {
                    lines.push(cur);
                    cur = ch;
                } else {
                    cur = test;
                }
            }
            if (cur) lines.push(cur);
        }
        return lines;
    }

    function drawRoundRectPath(ctx, x, y, w, h, r) {
        const rad = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + rad, y);
        ctx.arcTo(x + w, y, x + w, y + h, rad);
        ctx.arcTo(x + w, y + h, x, y + h, rad);
        ctx.arcTo(x, y + h, x, y, rad);
        ctx.arcTo(x, y, x + w, y, rad);
        ctx.closePath();
    }

    function drawCanvasFishIcon(ctx, x, y, size, color) {
        ctx.save();
        ctx.translate(x, y);
        const s = size / 24;
        ctx.scale(s, s);
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 1.9;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        // 鱼身
        ctx.beginPath();
        ctx.moveTo(6.5, 12);
        ctx.bezierCurveTo(9, 7.8, 13.7, 6.6, 18.7, 8.8);
        ctx.bezierCurveTo(19.8, 9.3, 20.5, 10.6, 20.5, 12);
        ctx.bezierCurveTo(20.5, 13.4, 19.8, 14.7, 18.7, 15.2);
        ctx.bezierCurveTo(13.7, 17.4, 9, 16.2, 6.5, 12);
        ctx.stroke();
        // 鱼尾
        ctx.beginPath();
        ctx.moveTo(6.5, 12);
        ctx.lineTo(3, 8.8);
        ctx.lineTo(3, 15.2);
        ctx.closePath();
        ctx.stroke();
        // 鱼眼
        ctx.beginPath();
        ctx.arc(16.4, 11.2, 1.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    function renderNoteToPngDataUrl(note, opts) {
        const {
            style = 'sticky', // 'sticky' | 'bookmark' | 'theme'
            showTitle = true,
            showRemark = true,
            showSource = true,
            showFooter = true,
        } = opts;

        const W = 720;
        const scale = 2;
        const fontFamily = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif';

        // 确定配色方案
        let pal;
        if (style === 'sticky') {
            pal = { bg1: '#f5ead6', bg2: '#efe0c5', card: '#fffcf3', border: '#dec9a4', text: '#3a2d22', muted: '#8b7760', accent: '#c97b42', remarkBg: '#f9f0df', tape: 'rgba(227, 177, 122, 0.58)' };
        } else if (style === 'bookmark') {
            pal = { bg1: '#ebe6dc', bg2: '#f4f0e8', card: '#fdfbf6', border: '#c9bda8', text: '#2c2621', muted: '#7a7066', accent: '#7f6246', remarkBg: '#f3eee4', innerBorder: '#e2d9c8' };
        } else {
            pal = getThemePaletteForImage();
        }

        const outerPad = style === 'bookmark' ? 38 : 34;
        const cardPadX = style === 'bookmark' ? 44 : 38;
        const cardPadTop = style === 'sticky' ? 50 : 40;
        const cardPadBottom = 34;
        const contentW = W - outerPad * 2 - cardPadX * 2;

        // 测量排版高度
        const measureCanvas = mainDoc.createElement('canvas');
        const mctx = measureCanvas.getContext('2d');

        const titleText = (note.title || '未命名便笺').trim();
        const bodyText = (note.content || '').trim() || '（暂无正文）';
        const remarkText = (note.remark || '').trim();
        const sourcePath = getFolderDisplayPath(note.folderId);
        const timeStr = formatTime(note.updatedAt || Date.now());

        mctx.font = `700 28px ${fontFamily}`;
        const titleLines = showTitle ? wrapCanvasParagraphs(mctx, titleText, contentW) : [];

        mctx.font = `400 20px ${fontFamily}`;
        const bodyLines = wrapCanvasParagraphs(mctx, bodyText, contentW);

        mctx.font = `400 18px ${fontFamily}`;
        const remarkLines = (showRemark && remarkText) ? wrapCanvasParagraphs(mctx, remarkText, contentW - 34) : [];

        const titleH = titleLines.length ? titleLines.length * 40 + 22 : 0;
        const sourceTopH = (showSource && sourcePath && style !== 'bookmark') ? 32 : 0;
        const bodyH = Math.max(44, bodyLines.length * 34);
        const remarkBoxH = remarkLines.length ? (36 + remarkLines.length * 30 + 18) : 0;
        const remarkGap = remarkBoxH ? 24 : 0;
        const footerH = (showFooter || (showSource && sourcePath && style === 'bookmark')) ? 54 : 0;

        const cardH = cardPadTop + sourceTopH + titleH + bodyH + remarkGap + remarkBoxH + footerH + cardPadBottom;
        const totalH = Math.min(8200, Math.max(360, cardH + outerPad * 2));

        const canvas = mainDoc.createElement('canvas');
        canvas.width = W * scale;
        canvas.height = totalH * scale;
        const ctx = canvas.getContext('2d');
        ctx.scale(scale, scale);

        // 1. 背景渐变
        const bgGrad = ctx.createLinearGradient(0, 0, W, totalH);
        bgGrad.addColorStop(0, pal.bg1);
        bgGrad.addColorStop(1, pal.bg2);
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, W, totalH);

        // 手账风轻微点阵底纹
        if (style === 'sticky') {
            ctx.fillStyle = 'rgba(160, 128, 88, 0.14)';
            for (let gx = 18; gx < W; gx += 24) {
                for (let gy = 18; gy < totalH; gy += 24) {
                    ctx.beginPath();
                    ctx.arc(gx, gy, 1.1, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
        }

        // 2. 主卡片与投影
        const cardX = outerPad;
        const cardY = outerPad;
        const cardW = W - outerPad * 2;
        const drawCardH = totalH - outerPad * 2;

        ctx.save();
        ctx.shadowColor = style === 'theme' ? 'rgba(0, 0, 0, 0.30)' : 'rgba(90, 68, 42, 0.16)';
        ctx.shadowBlur = 24;
        ctx.shadowOffsetY = 8;
        drawRoundRectPath(ctx, cardX, cardY, cardW, drawCardH, style === 'bookmark' ? 12 : 18);
        ctx.fillStyle = pal.card;
        ctx.fill();
        ctx.restore();

        drawRoundRectPath(ctx, cardX, cardY, cardW, drawCardH, style === 'bookmark' ? 12 : 18);
        ctx.strokeStyle = pal.border;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // 风格专属装饰
        if (style === 'sticky') {
            // 顶部半透明和纸胶带
            ctx.save();
            ctx.translate(W / 2, cardY + 2);
            ctx.rotate(-0.025);
            ctx.fillStyle = pal.tape;
            ctx.fillRect(-72, -13, 144, 26);
            ctx.restore();
        } else if (style === 'bookmark') {
            // 精致书页内双线框
            drawRoundRectPath(ctx, cardX + 12, cardY + 12, cardW - 24, drawCardH - 24, 8);
            ctx.strokeStyle = pal.innerBorder;
            ctx.lineWidth = 1;
            ctx.stroke();
        }

        // 3. 文字绘制
        let y = cardY + cardPadTop;
        const leftX = cardX + cardPadX;

        if (showSource && sourcePath && style !== 'bookmark') {
            ctx.font = `600 14px ${fontFamily}`;
            ctx.fillStyle = pal.accent;
            ctx.fillText(`📁  ${sourcePath}`, leftX, y);
            y += sourceTopH;
        }

        if (showTitle && titleLines.length) {
            ctx.font = `700 28px ${fontFamily}`;
            ctx.fillStyle = pal.text;
            for (const line of titleLines) {
                ctx.fillText(line, leftX, y + 26);
                y += 40;
            }
            // 标题下淡分隔线
            ctx.beginPath();
            ctx.moveTo(leftX, y + 4);
            ctx.lineTo(leftX + contentW, y + 4);
            ctx.strokeStyle = pal.border;
            ctx.lineWidth = 1;
            ctx.stroke();
            y += 22;
        }

        // 正文
        ctx.font = `400 20px ${fontFamily}`;
        ctx.fillStyle = pal.text;
        for (const line of bodyLines) {
            if (y + 34 > cardY + drawCardH - footerH - remarkBoxH - 12) break;
            if (line) ctx.fillText(line, leftX, y + 24);
            // 手账风轻微横线
            if (style === 'sticky') {
                ctx.beginPath();
                ctx.moveTo(leftX, y + 32);
                ctx.lineTo(leftX + contentW, y + 32);
                ctx.strokeStyle = 'rgba(180, 152, 114, 0.16)';
                ctx.lineWidth = 1;
                ctx.stroke();
            }
            y += 34;
        }

        // 独立备注框
        if (remarkLines.length) {
            y += remarkGap;
            drawRoundRectPath(ctx, leftX, y, contentW, remarkBoxH, 10);
            ctx.fillStyle = pal.remarkBg;
            ctx.fill();
            ctx.fillStyle = pal.accent;
            drawRoundRectPath(ctx, leftX, y, 4, remarkBoxH, 2);
            ctx.fill();

            ctx.font = `600 14px ${fontFamily}`;
            ctx.fillStyle = pal.accent;
            ctx.fillText('备注 / 批注', leftX + 18, y + 24);

            ctx.font = `400 18px ${fontFamily}`;
            ctx.fillStyle = pal.text;
            let ry = y + 52;
            for (const line of remarkLines) {
                if (line) ctx.fillText(line, leftX + 18, ry);
                ry += 30;
            }
            y += remarkBoxH;
        }

        // 底部落款栏
        if (footerH > 0) {
            const footY = cardY + drawCardH - cardPadBottom - 6;
            ctx.beginPath();
            ctx.moveTo(leftX, footY - 26);
            ctx.lineTo(leftX + contentW, footY - 26);
            ctx.strokeStyle = pal.border;
            ctx.lineWidth = 1;
            ctx.stroke();

            if (showFooter) {
                drawCanvasFishIcon(ctx, leftX, footY - 16, 20, pal.accent);
                ctx.font = `600 14px ${fontFamily}`;
                ctx.fillStyle = pal.muted;
                ctx.fillText('鱼的记忆', leftX + 26, footY);
            }

            const rightParts = [];
            if (showSource && sourcePath && style === 'bookmark') rightParts.push(sourcePath);
            if (showFooter && timeStr) rightParts.push(timeStr);
            const rightText = rightParts.join('  ·  ');
            if (rightText) {
                ctx.font = `400 13.5px ${fontFamily}`;
                ctx.fillStyle = pal.muted;
                const tw = ctx.measureText(rightText).width;
                ctx.fillText(rightText, leftX + contentW - tw, footY);
            }
        }

        return canvas.toDataURL('image/png');
    }

    function openImageLightbox(dataUrl) {
        const box = mainDoc.createElement('div');
        box.className = 'fm-img-lightbox fm-themed';
        box.innerHTML = `
            <div class="fm-img-lightbox-tip">长按下方图片即可保存到相册，点空白处关闭</div>
            <div class="fm-img-lightbox-scroll"><img src="${dataUrl}" alt="鱼的记忆便笺图片"></div>
            <button type="button" class="fm-pill-btn" id="fm-lb-close">关闭预览</button>
        `;
        const close = () => box.remove();
        box.addEventListener('click', (e) => {
            if (e.target === box || e.target.closest('#fm-lb-close')) close();
        });
        mainDoc.body.appendChild(box);
    }

    function openExportImageModal(note) {
        ensureDialogModal();
        const opts = {
            style: 'sticky',
            showTitle: true,
            showRemark: Boolean((note.remark || '').trim()),
            showSource: true,
            showFooter: true,
        };
        let currentDataUrl = '';

        const card = dialogModalEl.querySelector('.fm-modal-card');
        card.classList.add('fm-img-modal-card');

        const updatePreview = () => {
            currentDataUrl = renderNoteToPngDataUrl(note, opts);
            const img = card.querySelector('#fm-img-preview');
            if (img) img.src = currentDataUrl;
        };

        const renderModal = () => {
            const hasRemark = Boolean((note.remark || '').trim());
            card.innerHTML = `
                <div class="fm-modal-head">
                    <span>🖼️ 导出便笺高清图片</span>
                    <button type="button" class="fm-icon-btn" data-close-img><i class="fa-solid fa-xmark"></i></button>
                </div>
                <div class="fm-modal-body">
                    <div class="fm-img-style-row">
                        <button type="button" class="fm-img-style-btn ${opts.style === 'sticky' ? 'fm-active' : ''}" data-img-style="sticky">
                            <span>🗒️ 手账便利贴</span>
                            <small>暖纸点阵胶带</small>
                        </button>
                        <button type="button" class="fm-img-style-btn ${opts.style === 'bookmark' ? 'fm-active' : ''}" data-img-style="bookmark">
                            <span>🔖 书签明信片</span>
                            <small>典雅精装书页</small>
                        </button>
                        <button type="button" class="fm-img-style-btn ${opts.style === 'theme' ? 'fm-active' : ''}" data-img-style="theme">
                            <span>🎨 跟随当前皮肤</span>
                            <small>极简长图卡片</small>
                        </button>
                    </div>
                    <div class="fm-img-opts">
                        <label><input type="checkbox" id="fm-io-title" ${opts.showTitle ? 'checked' : ''}> 标题</label>
                        ${hasRemark ? `<label><input type="checkbox" id="fm-io-remark" ${opts.showRemark ? 'checked' : ''}> 独立备注</label>` : ''}
                        <label><input type="checkbox" id="fm-io-source" ${opts.showSource ? 'checked' : ''}> 角色/文件夹出处</label>
                        <label><input type="checkbox" id="fm-io-footer" ${opts.showFooter ? 'checked' : ''}> 时间与落款</label>
                    </div>
                    <div class="fm-img-preview-box">
                        <img id="fm-img-preview" alt="便笺图片预览">
                    </div>
                </div>
                <div class="fm-modal-foot">
                    <button type="button" class="fm-pill-btn" id="fm-img-popup-save" title="适合 iOS 或不支持直接下载的手机浏览器"><i class="fa-solid fa-mobile-screen"></i><span>弹图长按保存</span></button>
                    <button type="button" class="fm-pill-btn fm-primary" id="fm-img-download"><i class="fa-solid fa-download"></i><span>下载高清图</span></button>
                </div>
            `;

            const closeImg = () => {
                card.classList.remove('fm-img-modal-card');
                closeDialogModal();
            };
            card.querySelectorAll('[data-close-img]').forEach(b => b.addEventListener('click', closeImg));
            card.querySelectorAll('[data-img-style]').forEach(b => {
                b.addEventListener('click', () => {
                    opts.style = b.dataset.imgStyle;
                    renderModal();
                });
            });
            card.querySelector('#fm-io-title')?.addEventListener('change', (e) => { opts.showTitle = e.target.checked; updatePreview(); });
            card.querySelector('#fm-io-remark')?.addEventListener('change', (e) => { opts.showRemark = e.target.checked; updatePreview(); });
            card.querySelector('#fm-io-source')?.addEventListener('change', (e) => { opts.showSource = e.target.checked; updatePreview(); });
            card.querySelector('#fm-io-footer')?.addEventListener('change', (e) => { opts.showFooter = e.target.checked; updatePreview(); });

            card.querySelector('#fm-img-popup-save')?.addEventListener('click', () => {
                if (currentDataUrl) openImageLightbox(currentDataUrl);
            });
            card.querySelector('#fm-img-download')?.addEventListener('click', () => {
                if (!currentDataUrl) return;
                const safeTitle = (note.title || '鱼的记忆').replace(/[\\/:*?"<>|]/g, '_').slice(0, 24);
                const a = mainDoc.createElement('a');
                a.href = currentDataUrl;
                a.download = `${safeTitle}.png`;
                mainDoc.body.appendChild(a);
                a.click();
                a.remove();
                notify('已开始下载高清图片。', 'success');
            });

            updatePreview();
        };

        renderModal();
        dialogModalEl.classList.add('fm-open');
    }

    // =========================================================================
    // 导出 / 导入备份
    // =========================================================================
    function downloadTextFile(filename, text, mime = 'application/json') {
        const blob = new Blob([text], { type: `${mime};charset=utf-8` });
        const url = mainWin.URL.createObjectURL(blob);
        const a = mainDoc.createElement('a');
        a.href = url;
        a.download = filename;
        mainDoc.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => mainWin.URL.revokeObjectURL(url), 1000);
    }

    function exportBackupJson() {
        const stamp = new Date().toISOString().slice(0, 10);
        downloadTextFile(`fish-memory-backup-${stamp}.json`, JSON.stringify(store, null, 2), 'application/json');
        notify('已导出备份文件。', 'success');
    }

    function exportNotesTxt() {
        const lines = [];
        for (const f of store.folders) {
            const notes = getSortedNotes(store.notes.filter(n => n.folderId === f.id));
            if (!notes.length) continue;
            lines.push(`==================== ${getFolderDisplayPath(f.id)} ====================`);
            for (const n of notes) {
                lines.push(`\n[${n.pinned ? '★ ' : ''}${n.title || '未命名便笺'}] (${formatTime(n.updatedAt)})`);
                lines.push(n.content || '');
                if ((n.remark || '').trim()) {
                    lines.push(`备注：${n.remark.trim()}`);
                }
                lines.push('');
            }
        }
        const stamp = new Date().toISOString().slice(0, 10);
        downloadTextFile(`fish-memory-notes-${stamp}.txt`, lines.join('\n') || '暂无便笺', 'text/plain');
        notify('已导出纯文本便笺。', 'success');
    }

    function importBackupJson(file) {
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const parsed = normalizeStore(JSON.parse(String(reader.result || '')));
                openConfirmDialog({
                    title: '导入备份',
                    message: `备份包含 ${parsed.folders.length} 个文件夹、${parsed.notes.length} 条便笺。确定合并到当前便笺库吗？（同 ID 会保留较新内容）`,
                    onConfirm: () => {
                        const fldMap = new Map(store.folders.map(f => [f.id, f]));
                        for (const f of parsed.folders) {
                            const old = fldMap.get(f.id);
                            if (!old || f.updatedAt > old.updatedAt) fldMap.set(f.id, f);
                        }
                        const noteMap = new Map(store.notes.map(n => [n.id, n]));
                        for (const n of parsed.notes) {
                            const old = noteMap.get(n.id);
                            if (!old || n.updatedAt > old.updatedAt) noteMap.set(n.id, n);
                        }
                        store.folders = [...fldMap.values()];
                        store.notes = [...noteMap.values()];
                        scheduleSave(true);
                        syncFabVisibility();
                        renderPanel();
                        notify('备份已成功合并导入！', 'success');
                    },
                });
            } catch {
                notify('备份文件格式无效，请选择鱼的记忆导出的 JSON 文件。', 'error');
            }
        };
        reader.readAsText(file, 'utf-8');
    }

    // =========================================================================
    // 划词记便笺（书摘官方接口融合 + 独立原创双端划词与起点终点选取）
    // =========================================================================
    function syncBookExcerptIntegration() {
        if (typeof beRemoveBtn === 'function') {
            try { beRemoveBtn(); } catch { /* ignore */ }
            beRemoveBtn = null;
        }
        if (!store.settings.enableSelection) {
            hideStandaloneSelBar();
            clearRangeStartAnchor();
            return;
        }
        const be = mainWin.BookExcerpt;
        if (be && be.apiVersion >= 1 && typeof be.addSelectionButton === 'function') {
            try {
                beRemoveBtn = be.addSelectionButton({
                    id: BE_BTN_ID,
                    label: '鱼的记忆',
                    icon: 'fa-solid fa-fish',
                    where: 'chat',
                    onClick: ({ text }) => {
                        if (text && text.trim()) {
                            handleSelectedText(text.trim());
                        }
                    },
                });
            } catch (err) {
                console.warn('[鱼的记忆] 注册书摘划词按钮失败:', err);
            }
        }
    }

    function isBookExcerptBarShowing() {
        const beBar = mainDoc.getElementById('be-float-bar');
        return Boolean(beBar && beBar.classList.contains('show'));
    }

    function createSelectionUI() {
        mainDoc.getElementById('fm-sel-bar')?.remove();
        mainDoc.getElementById('fm-range-banner')?.remove();
        mainDoc.getElementById('fm-quick-modal')?.remove();

        selBarEl = mainDoc.createElement('div');
        selBarEl.id = 'fm-sel-bar';
        selBarEl.className = 'fm-themed';
        selBarEl.innerHTML = `
            <button type="button" class="fm-sel-btn" id="fm-sel-save"><i class="fa-solid fa-fish"></i><span>记便笺</span></button>
            <span class="fm-sel-div"></span>
            <button type="button" class="fm-sel-btn" id="fm-sel-anchor"><i class="fa-solid fa-location-dot"></i><span id="fm-sel-anchor-label">标起点</span></button>
        `;
        // 阻止点击小条时清空文字选区；兼容移动端 touchend 立即触发
        selBarEl.addEventListener('pointerdown', (e) => e.preventDefault(), { signal });
        const bindSelTap = (btn, fn) => {
            let locked = false;
            const fire = (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (locked) return;
                locked = true;
                setTimeout(() => { locked = false; }, 280);
                fn();
            };
            btn.addEventListener('click', fire, { signal });
            btn.addEventListener('touchend', fire, { passive: false, signal });
        };
        bindSelTap(selBarEl.querySelector('#fm-sel-save'), () => {
            const txt = lastSelectionText;
            hideStandaloneSelBar();
            try { mainWin.getSelection()?.removeAllRanges(); } catch { /* ignore */ }
            if (txt) handleSelectedText(txt);
        });
        bindSelTap(selBarEl.querySelector('#fm-sel-anchor'), () => {
            handleRangeAnchorAction();
        });
        mainDoc.body.appendChild(selBarEl);

        rangeBannerEl = mainDoc.createElement('div');
        rangeBannerEl.id = 'fm-range-banner';
        rangeBannerEl.className = 'fm-themed';
        rangeBannerEl.innerHTML = `
            <i class="fa-solid fa-location-dot" style="color:var(--fm-accent);"></i>
            <span class="fm-range-text" id="fm-range-text"></span>
            <button type="button" class="fm-pill-btn" id="fm-range-cancel">取消</button>
        `;
        rangeBannerEl.querySelector('#fm-range-cancel').addEventListener('click', () => clearRangeStartAnchor(), { signal });
        mainDoc.body.appendChild(rangeBannerEl);

        quickModalEl = mainDoc.createElement('div');
        quickModalEl.id = 'fm-quick-modal';
        quickModalEl.className = 'fm-modal-overlay fm-themed';
        quickModalEl.innerHTML = '<div class="fm-modal-card"></div>';
        quickModalEl.addEventListener('click', (e) => {
            if (e.target === quickModalEl) quickModalEl.classList.remove('fm-open');
        }, { signal });
        mainDoc.body.appendChild(quickModalEl);

        // 监听聊天区划词（仅在无书摘浮动条时显示独立小条）
        const scheduleSelectionCheck = (delay) => {
            if (!store.settings.enableSelection) return;
            if (selDebounce) clearTimeout(selDebounce);
            selDebounce = setTimeout(checkStandaloneSelection, delay);
        };
        mainDoc.addEventListener('selectionchange', () => scheduleSelectionCheck(180), { signal });
        mainDoc.addEventListener('mouseup', () => scheduleSelectionCheck(140), { signal });
        mainDoc.addEventListener('touchend', () => scheduleSelectionCheck(200), { signal });
        mainDoc.addEventListener('pointerdown', (e) => {
            if (selBarEl && !selBarEl.contains(e.target)) {
                hideStandaloneSelBar();
            }
        }, { signal });
    }

    function isNodeInsideChatMessage(node) {
        const el = node?.nodeType === 1 ? node : node?.parentElement;
        return Boolean(el && el.closest('#chat .mes .mes_text'));
    }

    function checkStandaloneSelection() {
        if (!store.settings.enableSelection) {
            hideStandaloneSelBar();
            return;
        }
        // 若书摘浮动条正在显示（且我们已融合进去），则绝不重复弹第二个条！
        if (isBookExcerptBarShowing() && typeof beRemoveBtn === 'function') {
            hideStandaloneSelBar();
            return;
        }
        const sel = mainWin.getSelection?.();
        if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
            hideStandaloneSelBar();
            return;
        }
        let range;
        try {
            range = sel.getRangeAt(0);
        } catch {
            hideStandaloneSelBar();
            return;
        }
        if (!isNodeInsideChatMessage(range.startContainer) || !isNodeInsideChatMessage(range.endContainer)) {
            hideStandaloneSelBar();
            return;
        }
        const text = sel.toString().trim();
        if (!text) {
            hideStandaloneSelBar();
            return;
        }
        lastSelectionText = text;
        lastSelectionRange = range.cloneRange();
        showStandaloneSelBar(range);
    }

    function showStandaloneSelBar(range) {
        if (!selBarEl) return;
        const label = selBarEl.querySelector('#fm-sel-anchor-label');
        if (label) label.textContent = rangeStartAnchor ? '到此为止' : '标起点';

        const rects = range.getClientRects();
        const rect = rects.length ? rects[0] : range.getBoundingClientRect();
        selBarEl.classList.add('fm-show');
        const bw = selBarEl.offsetWidth || 168;
        const bh = selBarEl.offsetHeight || 36;
        const vw = mainWin.innerWidth;
        const vh = mainWin.innerHeight;

        let left = (rect.left + rect.right) / 2 - bw / 2;
        left = Math.max(8, Math.min(vw - bw - 8, left));
        // 优先放在选区上方，避免与手机自带底部菜单或阅读视线冲突
        let top = rect.top - bh - 10;
        if (top < 12) {
            const lastRect = rects.length ? rects[rects.length - 1] : rect;
            top = Math.min(vh - bh - 12, lastRect.bottom + 10);
        }
        selBarEl.style.left = `${Math.round(left)}px`;
        selBarEl.style.top = `${Math.round(top)}px`;
    }

    function hideStandaloneSelBar() {
        selBarEl?.classList.remove('fm-show');
    }

    function clearRangeStartAnchor() {
        rangeStartAnchor = null;
        rangeBannerEl?.classList.remove('fm-show');
    }

    function handleRangeAnchorAction() {
        if (!lastSelectionRange) return;
        if (!rangeStartAnchor) {
            // 第一步：记录起点
            const startEl = lastSelectionRange.startContainer.nodeType === 1
                ? lastSelectionRange.startContainer
                : lastSelectionRange.startContainer.parentElement;
            const mesEl = startEl?.closest('#chat .mes');
            const snippet = lastSelectionText.replace(/\s+/g, ' ').slice(0, 14);
            rangeStartAnchor = {
                range: lastSelectionRange.cloneRange(),
                mesEl,
                snippet,
            };
            hideStandaloneSelBar();
            try { mainWin.getSelection()?.removeAllRanges(); } catch { /* ignore */ }
            const txtEl = rangeBannerEl?.querySelector('#fm-range-text');
            if (txtEl) {
                txtEl.textContent = `已标起点「${snippet}${lastSelectionText.length > 14 ? '…' : ''}」→ 请再划选结尾片段后点「到此为止」`;
            }
            rangeBannerEl?.classList.add('fm-show');
            return;
        }

        // 第二步：合拢起点到终点
        let combinedText = '';
        try {
            const r1 = rangeStartAnchor.range;
            const r2 = lastSelectionRange;
            const combined = mainDoc.createRange();
            const cmp = r1.compareBoundaryPoints(mainWin.Range.START_TO_START, r2);
            if (cmp <= 0) {
                combined.setStart(r1.startContainer, r1.startOffset);
                combined.setEnd(r2.endContainer, r2.endOffset);
            } else {
                combined.setStart(r2.startContainer, r2.startOffset);
                combined.setEnd(r1.endContainer, r1.endOffset);
            }
            combinedText = combined.toString().trim();
        } catch (err) {
            console.warn('[鱼的记忆] 合并起止选区失败:', err);
        }

        clearRangeStartAnchor();
        hideStandaloneSelBar();
        try { mainWin.getSelection()?.removeAllRanges(); } catch { /* ignore */ }

        if (!combinedText) {
            notify('未能合并起止文本（原楼层可能已刷新），请重新标记起点。', 'warning');
            return;
        }
        handleSelectedText(combinedText);
    }

    function handleSelectedText(text) {
        if (!text) return;
        if (store.settings.selectionMode === 'instant') {
            instantSaveSnippet(text);
        } else {
            openQuickSaveModal(text);
        }
    }

    function instantSaveSnippet(text) {
        const cur = getChatContext();
        let targetFld = cur.inChat ? ensureCurrentChatFolder() : store.folders[0];
        if (!targetFld) {
            const now = Date.now();
            targetFld = {
                id: genId('fld'),
                kind: 'custom',
                ownerType: 'root',
                ownerKey: '',
                ownerName: '',
                name: '随手记',
                boundChats: [],
                createdAt: now,
                updatedAt: now,
            };
            store.folders.push(targetFld);
        }
        const now = Date.now();
        const note = {
            id: genId('note'),
            folderId: targetFld.id,
            title: makeAutoTitle(text),
            content: text,
            remark: '',
            pinned: false,
            createdAt: now,
            updatedAt: now,
        };
        store.notes.unshift(note);
        scheduleSave();
        syncFabVisibility();
        if (isPanelOpen) renderPanel();
        notify(`已存入「${targetFld.name}」。`, 'success');
    }

    function openQuickSaveModal(text) {
        const cur = getChatContext();
        const curBound = findFolderForChat(cur);
        const defaultFolderValue = cur.inChat
            ? (curBound ? curBound.id : DRAFT_FOLDER_ID)
            : (store.folders[0]?.id || '__fm_new_default__');

        let mode = 'new'; // 'new' | 'append'
        let selectedFolderVal = defaultFolderValue;
        let draftTitle = makeAutoTitle(text);
        let draftContent = text;
        let draftRemark = '';

        const card = quickModalEl.querySelector('.fm-modal-card');
        card.innerHTML = '';

        const syncDraftFromDom = () => {
            const cEl = card.querySelector('#fm-qk-content');
            const rEl = card.querySelector('#fm-qk-remark');
            const tEl = card.querySelector('#fm-qk-title');
            if (cEl) draftContent = cEl.value;
            if (rEl) draftRemark = rEl.value;
            if (tEl) draftTitle = tEl.value;
        };

        const buildFolderOptions = () => {
            const opts = [];
            if (cur.inChat && !curBound) {
                opts.push(`<option value="${DRAFT_FOLDER_ID}">当前聊天：${escapeHtml(cur.ownerName)} / ${escapeHtml(cur.chatId)}</option>`);
            }
            for (const f of store.folders) {
                const label = getFolderDisplayPath(f.id) + (curBound?.id === f.id ? '（当前聊天）' : '');
                opts.push(`<option value="${escapeHtml(f.id)}">${escapeHtml(label)}</option>`);
            }
            if (!opts.length) {
                opts.push('<option value="__fm_new_default__">随手记（自动新建）</option>');
            }
            return opts.join('');
        };

        const renderQuickBody = () => {
            const existingNotes = (selectedFolderVal === DRAFT_FOLDER_ID || selectedFolderVal === '__fm_new_default__')
                ? []
                : getSortedNotes(store.notes.filter(n => n.folderId === selectedFolderVal));
            if (mode === 'append' && existingNotes.length === 0) {
                mode = 'new';
            }

            card.innerHTML = `
                <div class="fm-modal-head">
                    <span>🐟 存入鱼的记忆</span>
                    <button type="button" class="fm-icon-btn" id="fm-qk-close"><i class="fa-solid fa-xmark"></i></button>
                </div>
                <div class="fm-modal-body">
                    <div class="fm-field">
                        <label>存入文件夹</label>
                        <select class="fm-select" id="fm-qk-folder">${buildFolderOptions()}</select>
                    </div>
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                        <div class="fm-seg">
                            <button type="button" class="${mode === 'new' ? 'fm-active' : ''}" data-qk-mode="new">存为新便笺</button>
                            <button type="button" class="${mode === 'append' ? 'fm-active' : ''}" data-qk-mode="append" ${existingNotes.length === 0 ? 'disabled style="opacity:0.45;cursor:not-allowed;"' : ''}>追加到已有便笺</button>
                        </div>
                        <span style="font-size:11px;color:var(--fm-muted);">${existingNotes.length} 条已有</span>
                    </div>
                    ${mode === 'new' ? `
                    <div class="fm-field">
                        <label>便笺标题</label>
                        <input type="text" class="fm-input" id="fm-qk-title" value="${escapeHtml(draftTitle)}" placeholder="输入标题">
                    </div>` : `
                    <div class="fm-field">
                        <label>选择要追加的便笺</label>
                        <select class="fm-select" id="fm-qk-target-note">
                            ${existingNotes.map(n => `<option value="${escapeHtml(n.id)}">${escapeHtml(n.title || '未命名便笺')}</option>`).join('')}
                        </select>
                    </div>`}
                    <div class="fm-field">
                        <label>划词内容（可直接修改）</label>
                        <textarea class="fm-textarea" id="fm-qk-content">${escapeHtml(draftContent)}</textarea>
                    </div>
                    <div class="fm-field">
                        <label>单独备注 / 批注（选填）</label>
                        <textarea class="fm-textarea fm-textarea-sm" id="fm-qk-remark" placeholder="写点自己的备注、伏笔提醒或想法…">${escapeHtml(draftRemark)}</textarea>
                    </div>
                </div>
                <div class="fm-modal-foot">
                    <button type="button" class="fm-pill-btn" id="fm-qk-cancel">取消</button>
                    <button type="button" class="fm-pill-btn fm-primary" id="fm-qk-save">保存</button>
                </div>
            `;

            const fldSel = card.querySelector('#fm-qk-folder');
            fldSel.value = selectedFolderVal;
            fldSel.addEventListener('change', () => {
                syncDraftFromDom();
                selectedFolderVal = fldSel.value;
                renderQuickBody();
            });
            card.querySelectorAll('[data-qk-mode]').forEach(btn => {
                btn.addEventListener('click', () => {
                    if (btn.disabled) return;
                    syncDraftFromDom();
                    mode = btn.dataset.qkMode;
                    renderQuickBody();
                });
            });
            const close = () => {
                quickModalEl.classList.remove('fm-open');
                card.innerHTML = '';
            };
            card.querySelector('#fm-qk-close').addEventListener('click', close);
            card.querySelector('#fm-qk-cancel').addEventListener('click', close);
            card.querySelector('#fm-qk-save').addEventListener('click', () => {
                const finalContent = card.querySelector('#fm-qk-content').value.trim();
                const finalRemark = (card.querySelector('#fm-qk-remark')?.value || '').trim();
                if (!finalContent && !finalRemark) {
                    notify('正文和备注不能同时为空。', 'warning');
                    return;
                }
                let targetFldId = selectedFolderVal;
                if (targetFldId === DRAFT_FOLDER_ID) {
                    const fld = ensureCurrentChatFolder();
                    if (!fld) return;
                    targetFldId = fld.id;
                } else if (targetFldId === '__fm_new_default__') {
                    const now = Date.now();
                    const fld = {
                        id: genId('fld'),
                        kind: 'custom',
                        ownerType: 'root',
                        ownerKey: '',
                        ownerName: '',
                        name: '随手记',
                        boundChats: [],
                        createdAt: now,
                        updatedAt: now,
                    };
                    store.folders.push(fld);
                    targetFldId = fld.id;
                }

                if (mode === 'append') {
                    const noteId = card.querySelector('#fm-qk-target-note')?.value;
                    const note = store.notes.find(n => n.id === noteId);
                    if (note) {
                        if (finalContent) {
                            note.content = note.content ? `${note.content}\n\n${finalContent}` : finalContent;
                        }
                        if (finalRemark) {
                            note.remark = note.remark ? `${note.remark}\n\n${finalRemark}` : finalRemark;
                        }
                        note.updatedAt = Date.now();
                        activeFolderId = targetFldId;
                        activeNoteId = note.id;
                        scheduleSave();
                        syncFabVisibility();
                        close();
                        if (isPanelOpen) renderPanel();
                        notify(`已追加到「${note.title || '未命名便笺'}」。`, 'success');
                        return;
                    }
                }

                const finalTitle = (card.querySelector('#fm-qk-title')?.value || '').trim() || makeAutoTitle(finalContent || finalRemark);
                const now = Date.now();
                const note = {
                    id: genId('note'),
                    folderId: targetFldId,
                    title: finalTitle,
                    content: finalContent,
                    remark: finalRemark,
                    pinned: false,
                    createdAt: now,
                    updatedAt: now,
                };
                store.notes.unshift(note);
                activeFolderId = targetFldId;
                activeNoteId = note.id;
                scheduleSave();
                syncFabVisibility();
                close();
                if (isPanelOpen) renderPanel();
                const targetFld = store.folders.find(f => f.id === targetFldId);
                notify(`已存入「${targetFld?.name || '鱼的记忆'}」。`, 'success');
            });
        };

        renderQuickBody();
        quickModalEl.classList.add('fm-open');
    }

    // =========================================================================
    // 酒馆事件联动与清理
    // =========================================================================
    function bindSillyTavernEvents() {
        const ctx = getST();
        if (!ctx?.eventSource || !ctx?.eventTypes) return;

        const on = (evtName, fn) => {
            if (!evtName) return;
            ctx.eventSource.on(evtName, fn);
            stEventHandlers.push([evtName, fn]);
        };

        const handleChatChanged = () => {
            clearRangeStartAnchor();
            hideStandaloneSelBar();
            syncFabVisibility();
            if (isPanelOpen && activeView === 'notes') {
                focusCurrentChatFolder();
                mobileEditing = false;
                renderPanel();
            }
        };

        on(ctx.eventTypes.CHAT_CHANGED, handleChatChanged);
        on(ctx.eventTypes.GROUP_UPDATED, handleChatChanged);
        on(ctx.eventTypes.CHAT_RENAMED, (arg1, arg2) => {
            const rawOld = (arg1 && typeof arg1 === 'object') ? arg1.oldFileName : arg1;
            const rawNew = (arg1 && typeof arg1 === 'object') ? arg1.newFileName : arg2;
            const oldName = stripJsonl(rawOld);
            const newName = stripJsonl(rawNew);
            if (!oldName || !newName || oldName === newName) return;
            let changed = false;
            for (const f of store.folders) {
                const idx = f.boundChats.findIndex(c => stripJsonl(c) === oldName);
                if (idx !== -1) {
                    f.boundChats[idx] = newName;
                    if (stripJsonl(f.name) === oldName) f.name = newName;
                    f.updatedAt = Date.now();
                    changed = true;
                }
            }
            if (changed) {
                scheduleSave();
                syncFabVisibility();
                if (isPanelOpen) renderPanel();
            }
        });
    }

    function cleanup() {
        if (saveTimer) {
            clearTimeout(saveTimer);
            saveTimer = null;
        }
        if (selDebounce) {
            clearTimeout(selDebounce);
            selDebounce = null;
        }
        abortCtrl.abort();

        const ctx = getST();
        if (ctx?.eventSource) {
            for (const [evtName, fn] of stEventHandlers) {
                try { ctx.eventSource.removeListener?.(evtName, fn); } catch { /* ignore */ }
                try { ctx.eventSource.off?.(evtName, fn); } catch { /* ignore */ }
            }
        }
        stEventHandlers = [];

        if (typeof beRemoveBtn === 'function') {
            try { beRemoveBtn(); } catch { /* ignore */ }
            beRemoveBtn = null;
        }
        if (actionReg && typeof actionReg.unregister === 'function') {
            try { actionReg.unregister(); } catch { /* ignore */ }
            actionReg = null;
        }

        [styleEl, fabEl, backdropEl, panelEl, selBarEl, rangeBannerEl, quickModalEl, dialogModalEl, wandFallbackEl, extSettingsEl]
            .forEach(el => { try { el?.remove(); } catch { /* ignore */ } });

        if (mainWin.__fishMemoryCleanup === cleanup) {
            delete mainWin.__fishMemoryCleanup;
        }
    }

    mainWin.__fishMemoryCleanup = cleanup;
    if (isIframeMode) {
        window.addEventListener('pagehide', cleanup);
        window.addEventListener('unload', cleanup);
    }

    // =========================================================================
    // 启动入口
    // =========================================================================
    async function boot() {
        injectStyles();
        createFab();
        createPanel();
        createSelectionUI();
        applyTheme();
        bindSendTextareaTracker();
        registerWandEntry();
        mountExtSettingsDrawer();
        bindSillyTavernEvents();

        // 监听书摘加载完成事件（应对书摘晚于本脚本启动）
        mainWin.addEventListener('book-excerpt:ready', () => syncBookExcerptIntegration(), { signal });
        const onViewportChange = () => {
            applyFabPosition();
            if (isPanelOpen) {
                backdropEl.classList.toggle('fm-open', isMobileViewport());
            }
        };
        mainWin.addEventListener('resize', onViewportChange, { signal });
        mainWin.addEventListener('orientationchange', () => setTimeout(onViewportChange, 120), { signal });
        mainWin.visualViewport?.addEventListener('resize', onViewportChange, { signal });
        mainWin.visualViewport?.addEventListener('scroll', onViewportChange, { signal });
        mainDoc.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && isPanelOpen) {
                if (dialogModalEl?.classList.contains('fm-open')) closeDialogModal();
                else if (quickModalEl?.classList.contains('fm-open')) quickModalEl.classList.remove('fm-open');
                else closePanel();
            }
        }, { signal });

        await loadInitialData();
        applyFabPosition();
        syncBookExcerptIntegration();
        const lateTimer = setTimeout(() => {
            applyFabPosition();
            syncBookExcerptIntegration();
        }, 1200);
        signal.addEventListener('abort', () => clearTimeout(lateTimer));
        console.log('[鱼的记忆] 已就绪 🐟');
    }

    function waitAndBoot() {
        if (getST()) {
            boot();
            return;
        }
        let tries = 0;
        const timer = setInterval(() => {
            tries += 1;
            if (getST()) {
                clearInterval(timer);
                boot();
            } else if (tries > 200) {
                clearInterval(timer);
                console.warn('[鱼的记忆] 等待 SillyTavern 上下文超时。');
            }
        }, 150);
        signal.addEventListener('abort', () => clearInterval(timer));
    }

    waitAndBoot();
})();
