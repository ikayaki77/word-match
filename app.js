(function () {
  'use strict';

  const WORDS = Array.isArray(window.WORDS) ? window.WORDS : [];
  const LESSONS = Array.isArray(window.LESSONS) ? window.LESSONS : [];
  const EXPANSIONS = Array.isArray(window.EXPANSIONS) ? window.EXPANSIONS : [];
  const EXPANSION_META = window.EXPANSION_META || {};
  const META = window.META || {};
  const WORD_BY_ID = new Map(WORDS.map((w) => [w.id, w]));
  EXPANSIONS.forEach((item) => {
    if (!WORD_BY_ID.has(item.id)) WORD_BY_ID.set(item.id, item);
  });
  const EXPANSION_WORDS = EXPANSIONS.filter((item) => item.type === '单词');
  const LESSON_BY_ID = new Map(LESSONS.map((l) => [l.id, l]));
  const STORAGE = { wrong: 'wm_wrong_v1', favorites: 'wm_fav_v1' };
  const KIND_LABEL = { video: 'VIDEO', recording: 'REC', wordlist: 'WORD LIST' };
  const PAIRS_PER_ROUND = 5;
  const RANDOM_TOTAL = 25;
  const QUIZ_TOTAL = 10;
  const MATCH_INSTRUCTION = '先点左边英文，再点右边中文；配对成功后卡片会变暗。';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const state = {
    currentView: 'practice',
    activity: 'match',
    mode: 'random',
    choiceMode: 'random',
    spellMode: 'random',
    session: null,
    wrong: loadWrong(),
    favorites: loadFavorites(),
    wordFilters: { search: '', unit: 'all', type: 'all', pro: 'all' },
    toastTimer: null,
  };

  function readJSON(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      // 本地记录不可用时仍允许继续练习。
    }
  }

  function loadWrong() {
    const raw = readJSON(STORAGE.wrong, {});
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    Object.keys(raw).forEach((key) => {
      const id = Number(key);
      if (!WORD_BY_ID.has(id)) return;
      const rec = raw[key] || {};
      out[id] = {
        count: Math.max(1, Number(rec.count) || 1),
        lastAt: Number(rec.lastAt) || 0,
      };
    });
    return out;
  }

  function loadFavorites() {
    const raw = readJSON(STORAGE.favorites, []);
    const out = new Set();
    if (!Array.isArray(raw)) return out;
    raw.forEach((id) => {
      const n = Number(id);
      if (WORD_BY_ID.has(n)) out.add(n);
    });
    return out;
  }

  function saveWrong() { writeJSON(STORAGE.wrong, state.wrong); }
  function saveFavorites() { writeJSON(STORAGE.favorites, Array.from(state.favorites)); }

  function lessonIdOf(item) {
    return `${item.unit}_${item.module}_${item.section}`;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.appendChild(use);
    return svg;
  }

  function badge(text, cls) {
    return el('span', `badge ${cls}`, text);
  }

  function normalizePos(pos) {
    return pos === 'phr. v.' ? 'v. phr.' : pos;
  }

  function choicePos(item) {
    if (item.pos) return normalizePos(item.pos);
    if (item.type === '短语' && Array.isArray(item.confusables)) {
      const counts = new Map();
      item.confusables.forEach((entry) => {
        if (!entry.pos) return;
        const pos = normalizePos(entry.pos);
        counts.set(pos, (counts.get(pos) || 0) + 1);
      });
      let best = '';
      let max = 0;
      counts.forEach((count, pos) => {
        if (count > max) {
          best = pos;
          max = count;
        }
      });
      if (best) return best;
    }
    return item.type === '短语' ? '短语' : '—';
  }

  function shuffle(items) {
    const arr = items.slice();
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function formatDuration(ms) {
    const sec = Math.max(1, Math.round(ms / 1000));
    if (sec < 60) return `${sec}s`;
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}m ${s}s`;
  }

  function showToast(message, duration = 1900) {
    const toast = $('#toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('is-visible');
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => {
      toast.classList.remove('is-visible');
    }, duration);
  }

  function setInstruction(text) {
    const node = $('#gameInstructionText');
    if (node) node.textContent = text;
  }

  function setGameArea(area) {
    const board = $('#gameBoardArea');
    const choice = $('#choiceArea');
    const spell = $('#spellArea');
    if (board) board.hidden = area !== 'match';
    if (choice) choice.hidden = area !== 'choice';
    if (spell) spell.hidden = area !== 'spell';
  }

  function openGameArea(area) {
    setGameArea(area);
    const result = $('#gameResult');
    const banner = $('#roundBanner');
    const game = $('#gamePanel');
    if (result) result.hidden = true;
    if (banner) banner.hidden = true;
    if (game) game.classList.remove('is-finished');
  }

  function updateBadges() {
    const wrongCount = Object.keys(state.wrong).length;
    const favCount = state.favorites.size;
    const wrongBadge = $('#wrongBadge');
    const favBadge = $('#favBadge');
    if (wrongBadge) {
      wrongBadge.textContent = String(wrongCount);
      wrongBadge.classList.toggle('is-visible', wrongCount > 0);
    }
    if (favBadge) {
      favBadge.textContent = String(favCount);
      favBadge.classList.toggle('is-visible', favCount > 0);
    }
  }

  function makeStarButton(id, isFav) {
    const btn = el('button', `star-btn${isFav ? ' is-fav' : ''}`);
    btn.type = 'button';
    btn.dataset.favId = String(id);
    btn.title = isFav ? '取消收藏' : '加入收藏';
    btn.setAttribute('aria-label', isFav ? '取消收藏' : '加入收藏');
    btn.appendChild(icon('star'));
    return btn;
  }

  function wordLine(item) {
    const line = el('div', 'word-line');
    line.appendChild(el('span', 'word-text', item.word));
    line.appendChild(el('span', 'pos-tag', item.pos || '—'));
    if (item.type !== '单词') line.appendChild(badge(item.type, 'badge-type'));
    line.appendChild(badge(item.isPro ? '专业' : '非专业', item.isPro ? 'badge-pro' : 'badge-nonpro'));
    return line;
  }

  function sourceLine(item) {
    return el('span', 'source-line', item.source);
  }

  function createWordItem(item) {
    const row = el('div', 'word-item');
    row.appendChild(makeStarButton(item.id, state.favorites.has(item.id)));
    const body = el('div', 'word-body');
    body.appendChild(wordLine(item));
    body.appendChild(el('div', 'meaning-text', item.cn));
    row.appendChild(body);
    return row;
  }

  function createWrongItem(item, rec) {
    const row = el('div', 'stack-item is-wrong');
    const mark = el('span', 'stack-icon');
    mark.appendChild(icon('wrong'));
    row.appendChild(mark);

    const main = el('div', 'stack-main');
    main.appendChild(wordLine(item));
    main.appendChild(el('div', 'meaning-text', item.cn));
    main.appendChild(sourceLine(item));
    row.appendChild(main);

    const side = el('div', 'stack-side');
    side.appendChild(el('span', 'count-pill', `错 ${rec.count} 次`));
    const remove = el('button', 'remove-btn', '移除');
    remove.type = 'button';
    remove.dataset.removeWrong = String(item.id);
    side.appendChild(remove);
    row.appendChild(side);
    return row;
  }

  function createFavoriteItem(item) {
    const row = el('div', 'stack-item is-favorite');
    row.appendChild(makeStarButton(item.id, true));
    const main = el('div', 'stack-main');
    main.appendChild(wordLine(item));
    main.appendChild(el('div', 'meaning-text', item.cn));
    main.appendChild(sourceLine(item));
    row.appendChild(main);
    return row;
  }

  function renderLessonGrid() {
    const grid = $('#lessonGrid');
    if (!grid) return;
    grid.innerHTML = '';
    const units = ['U3', 'U4', 'U5'];
    units.forEach((unit) => {
      const lessons = LESSONS.filter((l) => l.unit === unit);
      if (!lessons.length) return;
      const total = lessons.reduce((sum, l) => sum + l.count, 0);
      const group = el('section', 'lesson-group');
      group.dataset.unit = unit;
      const title = el('div', 'lesson-group-title');
      title.appendChild(el('strong', '', unit));
      title.appendChild(el('span', '', `${total} 对`));
      group.appendChild(title);

      lessons.forEach((lesson) => {
        const card = el('button', 'lesson-card');
        card.type = 'button';
        card.dataset.lessonId = lesson.id;
        const main = el('span', 'lesson-main');
        main.appendChild(el('span', 'lesson-code', lesson.label));
        main.appendChild(el('span', 'lesson-meta', `${KIND_LABEL[lesson.kind] || 'LESSON'} · ${lesson.count} 对`));
        card.appendChild(main);
        const arrow = el('span', 'lesson-arrow');
        arrow.appendChild(icon('arrow'));
        card.appendChild(arrow);
        group.appendChild(card);
      });
      grid.appendChild(group);
    });
  }

  function renderQuizLessonGrids() {
    const lessonsWithWords = LESSONS.map((lesson) => ({
      lesson,
      entries: EXPANSION_WORDS.filter((item) => lessonIdOf(item) === lesson.id),
    })).filter((entry) => entry.entries.length);
    const gridIds = ['choiceLessonGrid', 'spellLessonGrid'];
    const badgeIds = ['choiceLessonCount', 'spellLessonCount'];
    const units = ['U3', 'U4', 'U5'];

    gridIds.forEach((gridId) => {
      const grid = $(`#${gridId}`);
      if (!grid) return;
      grid.innerHTML = '';
      units.forEach((unit) => {
        const lessons = lessonsWithWords.filter((entry) => entry.lesson.unit === unit);
        if (!lessons.length) return;
        const total = lessons.reduce((sum, entry) => sum + entry.entries.length, 0);
        const group = el('section', 'lesson-group');
        const title = el('div', 'lesson-group-title');
        title.appendChild(el('strong', '', unit));
        title.appendChild(el('span', '', `${total} 词`));
        group.appendChild(title);
        lessons.forEach(({ lesson, entries }) => {
          const card = el('button', 'lesson-card');
          card.type = 'button';
          card.dataset.quizLessonId = lesson.id;
          const main = el('span', 'lesson-main');
          main.appendChild(el('span', 'lesson-code', lesson.label));
          main.appendChild(el('span', 'lesson-meta', `${KIND_LABEL[lesson.kind] || 'LESSON'} · ${entries.length} 词`));
          card.appendChild(main);
          const arrow = el('span', 'lesson-arrow');
          arrow.appendChild(icon('arrow'));
          card.appendChild(arrow);
          group.appendChild(card);
        });
        grid.appendChild(group);
      });
    });
    badgeIds.forEach((badgeId) => {
      const badge = $(`#${badgeId}`);
      if (badge) badge.textContent = `${lessonsWithWords.length} 个课次`;
    });
  }

  function renderWordList() {
    const list = $('#wordList');
    const count = $('#wordCount');
    const empty = $('#wordEmpty');
    if (!list || !count) return;

    const f = state.wordFilters;
    const query = f.search.trim().toLowerCase();
    const filtered = WORDS.filter((item) => {
      if (f.unit !== 'all' && item.unit !== f.unit) return false;
      if (f.type !== 'all' && item.type !== f.type) return false;
      if (f.pro === 'pro' && !item.isPro) return false;
      if (f.pro === 'nonpro' && item.isPro) return false;
      if (query && !`${item.word} ${item.pos} ${item.cn}`.toLowerCase().includes(query)) return false;
      return true;
    });

    count.textContent = `显示 ${filtered.length} / ${WORDS.length} 条`;
    list.innerHTML = '';

    if (!filtered.length) {
      list.hidden = true;
      if (empty) empty.hidden = false;
      return;
    }
    list.hidden = false;
    if (empty) empty.hidden = true;

    LESSONS.forEach((lesson) => {
      const entries = filtered.filter((item) => lessonIdOf(item) === lesson.id);
      if (!entries.length) return;
      const group = el('section', 'word-group');
      const head = el('div', 'word-group-head');
      const title = el('div', 'word-group-title');
      title.appendChild(el('span', 'word-group-code', lesson.label));
      title.appendChild(el('span', 'word-group-kind', KIND_LABEL[lesson.kind] || ''));
      head.appendChild(title);
      head.appendChild(el('span', 'word-group-count', `${entries.length} 条`));
      group.appendChild(head);
      entries.forEach((item) => group.appendChild(createWordItem(item)));
      list.appendChild(group);
    });
  }

  function renderWrongList() {
    const list = $('#wrongList');
    const empty = $('#wrongEmpty');
    const count = $('#wrongCount');
    const practice = $('#wrongPractice');
    const clear = $('#clearWrong');
    if (!list || !empty || !count) return;

    const entries = Object.keys(state.wrong)
      .map((id) => ({ item: WORD_BY_ID.get(Number(id)), rec: state.wrong[Number(id)] }))
      .filter((entry) => entry.item && entry.rec)
      .sort((a, b) => (b.rec.lastAt || 0) - (a.rec.lastAt || 0));

    count.textContent = String(entries.length);
    if (practice) practice.disabled = entries.length === 0;
    if (clear) clear.disabled = entries.length === 0;

    if (!entries.length) {
      list.hidden = true;
      list.innerHTML = '';
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    list.hidden = false;
    list.innerHTML = '';
    entries.forEach(({ item, rec }) => list.appendChild(createWrongItem(item, rec)));
  }

  function renderFavoritesList() {
    const list = $('#favoriteList');
    const empty = $('#favoriteEmpty');
    const count = $('#favoriteCount');
    const practice = $('#favoritePractice');
    const clear = $('#clearFavorites');
    if (!list || !empty || !count) return;

    const entries = Array.from(state.favorites)
      .map((id) => WORD_BY_ID.get(id))
      .filter(Boolean);

    count.textContent = String(entries.length);
    if (practice) practice.disabled = entries.length === 0;
    if (clear) clear.disabled = entries.length === 0;

    if (!entries.length) {
      list.hidden = true;
      list.innerHTML = '';
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    list.hidden = false;
    list.innerHTML = '';
    entries.forEach((item) => list.appendChild(createFavoriteItem(item)));
  }

  function toggleFavorite(id) {
    if (!WORD_BY_ID.has(id)) return;
    if (state.favorites.has(id)) {
      state.favorites.delete(id);
      showToast('已取消收藏');
    } else {
      state.favorites.add(id);
      showToast('已收藏');
    }
    saveFavorites();
    updateBadges();
    renderWordList();
    renderFavoritesList();
  }

  function addWrong(id) {
    if (!WORD_BY_ID.has(id)) return;
    const rec = state.wrong[id] || { count: 0, lastAt: 0 };
    rec.count += 1;
    rec.lastAt = Date.now();
    state.wrong[id] = rec;
    saveWrong();
    updateBadges();
  }

  function removeWrong(id) {
    delete state.wrong[id];
    saveWrong();
    updateBadges();
    renderWrongList();
    showToast('已移出错题本');
  }

  function clearWrong() {
    if (!Object.keys(state.wrong).length) return;
    if (!window.confirm('清空错题本？')) return;
    state.wrong = {};
    saveWrong();
    updateBadges();
    renderWrongList();
    showToast('错题本已清空');
  }

  function clearFavorites() {
    if (!state.favorites.size) return;
    if (!window.confirm('清空收藏本？')) return;
    state.favorites.clear();
    saveFavorites();
    updateBadges();
    renderWordList();
    renderFavoritesList();
    showToast('收藏本已清空');
  }

  function setMode(mode) {
    state.mode = mode;
    const randomBtn = $('#modeRandom');
    const lessonBtn = $('#modeLesson');
    const randomPanel = $('#randomPanel');
    const lessonPanel = $('#lessonPanel');
    if (randomBtn) {
      randomBtn.classList.toggle('is-active', mode === 'random');
      randomBtn.setAttribute('aria-selected', String(mode === 'random'));
    }
    if (lessonBtn) {
      lessonBtn.classList.toggle('is-active', mode === 'lesson');
      lessonBtn.setAttribute('aria-selected', String(mode === 'lesson'));
    }
    if (randomPanel) randomPanel.hidden = mode !== 'random';
    if (lessonPanel) lessonPanel.hidden = mode !== 'lesson';
  }

  function setChoiceMode(mode) {
    state.choiceMode = mode === 'lesson' ? 'lesson' : 'random';
    const randomBtn = $('#choiceModeRandom');
    const lessonBtn = $('#choiceModeLesson');
    const randomPanel = $('#choicePanel');
    const lessonPanel = $('#choiceLessonPanel');
    if (randomBtn) {
      randomBtn.classList.toggle('is-active', state.choiceMode === 'random');
      randomBtn.setAttribute('aria-selected', String(state.choiceMode === 'random'));
    }
    if (lessonBtn) {
      lessonBtn.classList.toggle('is-active', state.choiceMode === 'lesson');
      lessonBtn.setAttribute('aria-selected', String(state.choiceMode === 'lesson'));
    }
    if (randomPanel) randomPanel.hidden = state.choiceMode !== 'random';
    if (lessonPanel) lessonPanel.hidden = state.choiceMode !== 'lesson';
  }

  function setSpellMode(mode) {
    state.spellMode = mode === 'lesson' ? 'lesson' : 'random';
    const randomBtn = $('#spellModeRandom');
    const lessonBtn = $('#spellModeLesson');
    const randomPanel = $('#spellPanel');
    const lessonPanel = $('#spellLessonPanel');
    if (randomBtn) {
      randomBtn.classList.toggle('is-active', state.spellMode === 'random');
      randomBtn.setAttribute('aria-selected', String(state.spellMode === 'random'));
    }
    if (lessonBtn) {
      lessonBtn.classList.toggle('is-active', state.spellMode === 'lesson');
      lessonBtn.setAttribute('aria-selected', String(state.spellMode === 'lesson'));
    }
    if (randomPanel) randomPanel.hidden = state.spellMode !== 'random';
    if (lessonPanel) lessonPanel.hidden = state.spellMode !== 'lesson';
  }

  function setActivity(activity) {
    const valid = ['match', 'choice', 'spell'];
    if (!valid.includes(activity)) activity = 'match';
    state.activity = activity;
    $$('.activity-btn').forEach((btn) => {
      const active = btn.dataset.activity === activity;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    const modeSwitch = $('#modeSwitch');
    const choiceModeSwitch = $('#choiceModeSwitch');
    const spellModeSwitch = $('#spellModeSwitch');
    const randomPanel = $('#randomPanel');
    const lessonPanel = $('#lessonPanel');
    const choicePanel = $('#choicePanel');
    const choiceLessonPanel = $('#choiceLessonPanel');
    const spellPanel = $('#spellPanel');
    const spellLessonPanel = $('#spellLessonPanel');
    if (modeSwitch) modeSwitch.hidden = activity !== 'match';
    if (choiceModeSwitch) choiceModeSwitch.hidden = activity !== 'choice';
    if (spellModeSwitch) spellModeSwitch.hidden = activity !== 'spell';
    if (activity === 'match') setMode(state.mode);
    else if (activity === 'choice') setChoiceMode(state.choiceMode);
    else setSpellMode(state.spellMode);
    if (activity !== 'match') {
      if (randomPanel) randomPanel.hidden = true;
      if (lessonPanel) lessonPanel.hidden = true;
    }
    if (activity !== 'choice') {
      if (choicePanel) choicePanel.hidden = true;
      if (choiceLessonPanel) choiceLessonPanel.hidden = true;
    }
    if (activity !== 'spell') {
      if (spellPanel) spellPanel.hidden = true;
      if (spellLessonPanel) spellLessonPanel.hidden = true;
    }
  }

  function switchView(view) {
    const valid = ['practice', 'words', 'wrong', 'favorites'];
    if (!valid.includes(view)) view = 'practice';
    state.currentView = view;
    $$('.view').forEach((section) => {
      section.classList.toggle('is-active', section.id === `view-${view}`);
    });
    $$('.nav-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.nav === view);
    });
    if (view === 'words') renderWordList();
    if (view === 'wrong') renderWrongList();
    if (view === 'favorites') renderFavoritesList();
    if (view === 'practice') syncPracticeView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function syncPracticeView() {
    const setup = $('#practiceSetup');
    const game = $('#gamePanel');
    if (!setup || !game) return;
    if (state.session) {
      setup.hidden = true;
      game.hidden = false;
    } else {
      setup.hidden = false;
      game.hidden = true;
    }
  }

  function createSession(entries, meta) {
    return {
      entries: shuffle(entries),
      total: entries.length,
      rounds: Math.max(1, Math.ceil(entries.length / PAIRS_PER_ROUND)),
      roundIndex: 0,
      roundPairs: [],
      matchedInRound: 0,
      matchedTotal: 0,
      mistakes: 0,
      startedAt: Date.now(),
      selectedLeft: null,
      selectedRight: null,
      busy: false,
      roundComplete: false,
      finished: false,
      wrongTouched: new Set(),
      meta,
    };
  }

  function startSession(entries, meta) {
    if (!entries.length) {
      if (meta && meta.emptyMessage) showToast(meta.emptyMessage);
      return;
    }
    state.session = createSession(entries, meta);
    switchView('practice');
    startRound();
  }

  function startRandomSession() {
    const count = Math.min(RANDOM_TOTAL, WORDS.length);
    if (!count) return;
    const entries = shuffle(WORDS).slice(0, count);
    startSession(entries, {
      mode: 'random',
      title: '随机混合',
      subtitle: `${count} 对 · ${Math.ceil(count / PAIRS_PER_ROUND)} 轮`,
      badge: 'RANDOM',
      lessonId: null,
    });
  }

  function startLessonSession(lessonId) {
    const lesson = LESSON_BY_ID.get(lessonId);
    if (!lesson) return;
    const entries = WORDS.filter((item) => lessonIdOf(item) === lessonId);
    startSession(entries, {
      mode: 'lesson',
      title: lesson.label,
      subtitle: `${entries.length} 对 · ${Math.ceil(entries.length / PAIRS_PER_ROUND)} 轮`,
      badge: KIND_LABEL[lesson.kind] || 'LESSON',
      lessonId,
    });
  }

  function startWrongSession() {
    setActivity('match');
    const entries = Object.keys(state.wrong)
      .map((id) => WORD_BY_ID.get(Number(id)))
      .filter(Boolean);
    startSession(entries, {
      mode: 'wrong',
      title: '错题重练',
      subtitle: `${entries.length} 对`,
      badge: 'REVIEW',
      lessonId: null,
      emptyMessage: '错题本还是空的，先去练习吧。',
    });
  }

  function startFavoriteSession() {
    setActivity('match');
    const entries = Array.from(state.favorites)
      .map((id) => WORD_BY_ID.get(id))
      .filter(Boolean);
    startSession(entries, {
      mode: 'favorites',
      title: '收藏重练',
      subtitle: `${entries.length} 对`,
      badge: 'STARRED',
      lessonId: null,
      emptyMessage: '收藏本还是空的，先去单词表加星吧。',
    });
  }

  function createQuizSession(mode, entries, meta) {
    return {
      mode,
      entries,
      total: entries.length,
      index: 0,
      correct: 0,
      mistakes: 0,
      startedAt: Date.now(),
      wrongTouched: new Set(),
      finished: false,
      answered: false,
      current: null,
      choiceOptions: [],
      spellTarget: '',
      hintUsed: false,
      meta,
    };
  }

  function startChoiceSession(lessonId = null) {
    const lesson = lessonId ? LESSON_BY_ID.get(lessonId) : null;
    if (lessonId && !lesson) {
      showToast('找不到该课次');
      return;
    }
    const pool = lesson ? EXPANSION_WORDS.filter((item) => lessonIdOf(item) === lessonId) : EXPANSION_WORDS;
    const entries = shuffle(pool).slice(0, lesson ? pool.length : Math.min(QUIZ_TOTAL, pool.length));
    if (!entries.length) {
      showToast(lesson ? '该课次暂时没有非专业单词' : '暂时没有可辨析的单词');
      return;
    }
    state.session = createQuizSession('choice', entries, {
      title: lesson ? `单词辨析 · ${lesson.label}` : '单词辨析',
      subtitle: lesson ? `${entries.length} 题 · 非专业词汇` : `${entries.length} 题 · 随机混合 · 非专业词汇`,
      badge: 'CHOICE',
      unit: '题',
      lessonId: lesson ? lessonId : null,
    });
    setChoiceMode(lesson ? 'lesson' : 'random');
    setActivity('choice');
    switchView('practice');
    openGameArea('choice');
    setInstruction('看中文和词性，从 4 个英文选项中选出正确的一项。');
    renderChoiceQuestion();
  }

  function startSpellSession(lessonId = null) {
    const lesson = lessonId ? LESSON_BY_ID.get(lessonId) : null;
    if (lessonId && !lesson) {
      showToast('找不到该课次');
      return;
    }
    const pool = lesson ? EXPANSION_WORDS.filter((item) => lessonIdOf(item) === lessonId) : EXPANSION_WORDS;
    const entries = shuffle(pool).slice(0, lesson ? pool.length : Math.min(QUIZ_TOTAL, pool.length));
    if (!entries.length) {
      showToast(lesson ? '该课次暂时没有非专业单词' : '暂时没有可拼写的单词');
      return;
    }
    state.session = createQuizSession('spell', entries, {
      title: lesson ? `拼写 · ${lesson.label}` : '拼写',
      subtitle: lesson ? `${entries.length} 词 · 非专业词汇` : `${entries.length} 词 · 随机混合 · 非专业词汇`,
      badge: 'SPELL',
      unit: '词',
      lessonId: lesson ? lessonId : null,
    });
    setSpellMode(lesson ? 'lesson' : 'random');
    setActivity('spell');
    switchView('practice');
    openGameArea('spell');
    setInstruction('看中文和词性，按字母数拼写；可使用首字母提示。');
    renderSpellQuestion();
  }

  function startRound() {
    const s = state.session;
    if (!s) return;
    const start = s.roundIndex * PAIRS_PER_ROUND;
    s.roundPairs = s.entries.slice(start, start + PAIRS_PER_ROUND);
    s.left = shuffle(s.roundPairs);
    s.right = shuffle(s.roundPairs);
    s.matchedInRound = 0;
    s.selectedLeft = null;
    s.selectedRight = null;
    s.busy = false;
    s.roundComplete = false;
    s.finished = false;

    openGameArea('match');
    setInstruction(MATCH_INSTRUCTION);

    renderBoard();
    updateGameHeader();
  }

  function createCard(item, side) {
    const card = el('button', 'card');
    card.type = 'button';
    card.dataset.id = String(item.id);
    card.dataset.side = side;
    card.setAttribute('aria-pressed', 'false');
    if (side === 'left') {
      card.setAttribute('aria-label', `英文：${item.word}`);
      if (item.type !== '单词') {
        card.appendChild(el('span', 'card-kind', item.type));
      }
      card.appendChild(el('span', 'card-word', item.word));
      if (item.word.length > 18) card.classList.add('is-long');
    } else {
      card.setAttribute('aria-label', `中文释义：${item.cn}`);
      card.appendChild(el('span', 'card-cn', item.cn));
      if (item.cn.length > 38) card.classList.add('is-long');
    }
    return card;
  }

  function renderBoard() {
    const s = state.session;
    const left = $('#leftColumn');
    const right = $('#rightColumn');
    if (!s || !left || !right) return;
    left.innerHTML = '';
    right.innerHTML = '';
    s.left.forEach((item) => left.appendChild(createCard(item, 'left')));
    s.right.forEach((item) => right.appendChild(createCard(item, 'right')));
    const count = String(s.roundPairs.length);
    const leftCount = $('#leftCount');
    const rightCount = $('#rightCount');
    if (leftCount) leftCount.textContent = count;
    if (rightCount) rightCount.textContent = count;
    updateSelectionUI();
  }

  function updateGameHeader() {
    const s = state.session;
    if (!s) return;
    const set = (id, text) => {
      const node = $(id);
      if (node) node.textContent = text;
    };
    set('#gameTitle', s.meta.title);
    set('#gameSub', s.meta.subtitle);
    set('#gameBadge', s.meta.badge);
    set('#roundLabel', `第 ${s.roundIndex + 1} / ${s.rounds} 轮`);
    set('#progressLabel', `已配对 ${s.matchedTotal} / ${s.total}`);
    set('#pairLabel', `本轮 ${s.matchedInRound} / ${s.roundPairs.length} 对`);
    const fill = $('#progressFill');
    if (fill) fill.style.width = `${s.total ? (s.matchedTotal / s.total) * 100 : 0}%`;
  }

  function updateSelectionUI() {
    const s = state.session;
    if (!s) return;
    $$('#gameBoardArea .card').forEach((card) => {
      const id = Number(card.dataset.id);
      const side = card.dataset.side;
      const selected = side === 'left' ? s.selectedLeft === id : s.selectedRight === id;
      card.classList.toggle('is-selected', selected);
      card.setAttribute('aria-pressed', String(selected));
    });
  }

  function handleBoardClick(event) {
    const card = event.target.closest('.card');
    const s = state.session;
    if (!card || !s || s.busy || s.roundComplete || s.finished) return;
    if (card.classList.contains('is-matched')) return;
    const side = card.dataset.side;
    const id = Number(card.dataset.id);
    if (side === 'left') {
      s.selectedLeft = s.selectedLeft === id ? null : id;
    } else if (side === 'right') {
      s.selectedRight = s.selectedRight === id ? null : id;
    }
    updateSelectionUI();
    if (s.selectedLeft !== null && s.selectedRight !== null) evaluateSelection();
  }

  function evaluateSelection() {
    const s = state.session;
    if (!s) return;
    const leftId = s.selectedLeft;
    const rightId = s.selectedRight;
    if (leftId === null || rightId === null) return;
    s.busy = true;

    if (leftId === rightId) {
      markMatched(leftId);
      s.selectedLeft = null;
      s.selectedRight = null;
      s.matchedInRound += 1;
      s.matchedTotal += 1;
      updateSelectionUI();
      updateGameHeader();
      if (s.matchedInRound >= s.roundPairs.length) {
        s.roundComplete = true;
        window.setTimeout(() => {
          if (state.session !== s) return;
          s.busy = false;
          showRoundBanner();
        }, 230);
      } else {
        window.setTimeout(() => {
          if (state.session !== s) return;
          s.busy = false;
        }, 140);
      }
      return;
    }

    s.mistakes += 1;
    addWrong(leftId);
    addWrong(rightId);
    s.wrongTouched.add(leftId);
    s.wrongTouched.add(rightId);
    markWrong(leftId, rightId);
    showToast('配对错误，已加入错题本');
    window.setTimeout(() => {
      if (state.session !== s) return;
      clearWrongMark(leftId, rightId);
      s.selectedLeft = null;
      s.selectedRight = null;
      s.busy = false;
      updateSelectionUI();
    }, 480);
  }

  function markMatched(id) {
    $$(`#gameBoardArea .card[data-id="${id}"]`).forEach((card) => {
      card.classList.add('is-matched');
      card.classList.remove('is-selected');
      card.disabled = true;
      card.setAttribute('aria-disabled', 'true');
      card.setAttribute('aria-pressed', 'false');
    });
  }

  function markWrong(leftId, rightId) {
    [leftId, rightId].forEach((id) => {
      $$(`#gameBoardArea .card[data-id="${id}"]`).forEach((card) => {
        card.classList.add('is-wrong');
      });
    });
  }

  function clearWrongMark(leftId, rightId) {
    [leftId, rightId].forEach((id) => {
      $$(`#gameBoardArea .card[data-id="${id}"]`).forEach((card) => {
        card.classList.remove('is-wrong');
      });
    });
  }

  function showRoundBanner() {
    const s = state.session;
    if (!s) return;
    const banner = $('#roundBanner');
    const text = $('#roundBannerText');
    const next = $('#roundNext');
    if (text) text.textContent = `本轮完成 · ${s.roundPairs.length} 对`;
    if (next) next.textContent = s.roundIndex + 1 < s.rounds ? '下一轮' : '查看结果';
    if (banner) banner.hidden = false;
  }

  function advanceRound() {
    const s = state.session;
    if (!s || !s.roundComplete) return;
    if (s.roundIndex + 1 < s.rounds) {
      s.roundIndex += 1;
      startRound();
    } else {
      finishSession();
    }
  }

  function updateQuizHeader(s) {
    const set = (id, text) => {
      const node = $(id);
      if (node) node.textContent = text;
    };
    const unit = s.meta.unit || '题';
    const answeredCount = s.index + (s.answered ? 1 : 0);
    set('#gameTitle', s.meta.title);
    set('#gameSub', s.meta.subtitle);
    set('#gameBadge', s.meta.badge);
    set('#roundLabel', `第 ${Math.min(s.index + 1, s.total)} / ${s.total} ${unit}`);
    set('#progressLabel', s.mode === 'spell' ? `已拼 ${answeredCount} / ${s.total}` : `已答 ${answeredCount} / ${s.total}`);
    set('#pairLabel', s.mode === 'spell' ? `拼对 ${s.correct} / ${s.total}` : `答对 ${s.correct} / ${s.total}`);
    const fill = $('#progressFill');
    if (fill) fill.style.width = `${s.total ? (answeredCount / s.total) * 100 : 0}%`;
  }

  function renderChoiceQuestion() {
    const s = state.session;
    if (!s || s.mode !== 'choice' || s.finished) return;
    if (s.index >= s.total) {
      finishSession();
      return;
    }
    openGameArea('choice');
    s.answered = false;
    s.current = s.entries[s.index];
    const target = s.current;
    const targetPos = choicePos(target);
    const options = shuffle([
      { word: target.word, pos: targetPos, cn: target.cn, correct: true },
      ...target.confusables.map((item) => ({ ...item, correct: false })),
    ]);
    s.choiceOptions = options;

    const promptCn = $('#choicePromptCn');
    const promptPos = $('#choicePromptPos');
    const optionsRoot = $('#choiceOptions');
    const feedback = $('#choiceFeedback');
    const next = $('#choiceNext');
    if (promptCn) promptCn.textContent = target.cn;
    if (promptPos) promptPos.textContent = targetPos;
    if (feedback) {
      feedback.textContent = '';
      feedback.className = 'challenge-feedback';
    }
    if (next) {
      next.hidden = true;
      next.textContent = '下一题';
    }
    if (optionsRoot) {
      optionsRoot.innerHTML = '';
      const letters = ['A', 'B', 'C', 'D'];
      options.forEach((option, index) => {
        const btn = el('button', 'choice-option');
        btn.type = 'button';
        btn.dataset.optionIndex = String(index);
        btn.dataset.correct = String(option.correct);
        btn.appendChild(el('span', 'choice-letter', letters[index] || String(index + 1)));
        const copy = el('span', 'choice-copy');
        copy.appendChild(el('strong', 'choice-word', option.word));
        btn.appendChild(copy);
        optionsRoot.appendChild(btn);
      });
    }
    updateQuizHeader(s);
    const firstOption = $('#choiceOptions .choice-option');
    if (firstOption) firstOption.focus();
  }

  function handleChoiceClick(event) {
    const option = event.target.closest('.choice-option');
    const s = state.session;
    if (!option || !s || s.mode !== 'choice' || s.answered || s.finished) return;
    const selectedIndex = Number(option.dataset.optionIndex);
    const selected = s.choiceOptions[selectedIndex];
    if (!selected) return;
    const target = s.current;
    s.answered = true;
    $$('#choiceOptions .choice-option').forEach((btn) => {
      const opt = s.choiceOptions[Number(btn.dataset.optionIndex)];
      btn.disabled = true;
      if (opt && opt.correct) btn.classList.add('is-correct');
      if (btn === option && opt && !opt.correct) btn.classList.add('is-wrong');
    });
    const feedback = $('#choiceFeedback');
    const next = $('#choiceNext');
    if (selected.correct) {
      s.correct += 1;
      if (feedback) {
        feedback.textContent = '答对了。';
        feedback.className = 'challenge-feedback is-correct';
      }
    } else {
      s.mistakes += 1;
      addWrong(target.id);
      s.wrongTouched.add(target.id);
      if (feedback) {
        feedback.textContent = `正确答案：${target.word} · 已记入错题本`;
        feedback.className = 'challenge-feedback is-wrong';
      }
    }
    if (next) {
      next.hidden = false;
      next.textContent = s.index + 1 >= s.total ? '查看结果' : '下一题';
      next.focus();
    }
    updateQuizHeader(s);
  }

  function advanceChoice() {
    const s = state.session;
    if (!s || s.mode !== 'choice' || !s.answered || s.finished) return;
    if (s.index + 1 >= s.total) {
      finishSession();
      return;
    }
    s.index += 1;
    renderChoiceQuestion();
  }

  function renderSpellQuestion() {
    const s = state.session;
    if (!s || s.mode !== 'spell' || s.finished) return;
    if (s.index >= s.total) {
      finishSession();
      return;
    }
    openGameArea('spell');
    s.answered = false;
    s.hintUsed = false;
    s.current = s.entries[s.index];
    const target = s.current;
    s.spellTarget = target.spellTarget || target.word;
    const letters = s.spellTarget.replace(/-/g, '');
    const promptCn = $('#spellPromptCn');
    const promptPos = $('#spellPromptPos');
    const meta = $('#spellMeta');
    const inputsRoot = $('#spellInputs');
    const feedback = $('#spellFeedback');
    const next = $('#spellNext');
    const hint = $('#spellHint');
    if (promptCn) promptCn.textContent = target.cn;
    if (promptPos) promptPos.textContent = target.pos || '—';
    if (meta) meta.textContent = `共 ${letters.length} 个字母${s.spellTarget.includes('-') ? '（连字符固定）' : ''}`;
    if (feedback) {
      feedback.textContent = '';
      feedback.className = 'challenge-feedback';
    }
    if (next) {
      next.hidden = true;
      next.textContent = '下一题';
    }
    if (hint) {
      hint.disabled = false;
      hint.textContent = '首字母提示';
    }
    if (inputsRoot) {
      inputsRoot.innerHTML = '';
      let letterIndex = 0;
      s.spellTarget.split('').forEach((ch) => {
        if (ch === '-') {
          inputsRoot.appendChild(el('span', 'spell-hyphen', '-'));
          return;
        }
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'letter-box';
        input.maxLength = 1;
        input.autocomplete = 'off';
        input.autocapitalize = 'off';
        input.spellcheck = false;
        input.setAttribute('aria-label', `第 ${letterIndex + 1} 个字母`);
        input.dataset.letterIndex = String(letterIndex);
        inputsRoot.appendChild(input);
        letterIndex += 1;
      });
    }
    updateQuizHeader(s);
    const firstInput = $('#spellInputs .letter-box');
    if (firstInput) firstInput.focus();
  }

  function handleSpellKeydown(event) {
    const input = event.target.closest('.letter-box');
    const s = state.session;
    if (!input || !s || s.mode !== 'spell' || s.answered || s.finished) return;
    const inputs = $$('#spellInputs .letter-box');
    const index = inputs.indexOf(input);
    if (event.key === 'Backspace' && !input.value && index > 0) {
      event.preventDefault();
      inputs[index - 1].focus();
    } else if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      inputs[index - 1].focus();
    } else if (event.key === 'ArrowRight' && index < inputs.length - 1) {
      event.preventDefault();
      inputs[index + 1].focus();
    }
  }

  function handleSpellInput(event) {
    const input = event.target.closest('.letter-box');
    const s = state.session;
    if (!input || !s || s.mode !== 'spell' || s.answered || s.finished) return;
    let value = input.value.replace(/[^A-Za-z]/g, '').toLowerCase();
    if (value.length > 1) value = value.slice(-1);
    input.value = value;
    const inputs = $$('#spellInputs .letter-box');
    const index = inputs.indexOf(input);
    if (value && index < inputs.length - 1) inputs[index + 1].focus();
    if (inputs.every((box) => box.value)) {
      window.setTimeout(() => {
        if (state.session === s) evaluateSpelling();
      }, 35);
    }
  }

  function evaluateSpelling() {
    const s = state.session;
    if (!s || s.mode !== 'spell' || s.answered || s.finished) return;
    const inputs = $$('#spellInputs .letter-box');
    if (!inputs.length || inputs.some((box) => !box.value)) return;
    const expected = s.spellTarget.replace(/-/g, '').toLowerCase();
    const answer = inputs.map((box) => box.value.toLowerCase()).join('');
    const correct = answer === expected;
    const target = s.current;
    s.answered = true;
    inputs.forEach((input, index) => {
      input.disabled = true;
      const ok = input.value.toLowerCase() === expected[index];
      input.classList.toggle('is-correct', ok);
      input.classList.toggle('is-wrong', !ok);
    });
    const feedback = $('#spellFeedback');
    const next = $('#spellNext');
    const hint = $('#spellHint');
    if (hint) {
      hint.disabled = true;
      hint.textContent = '已完成';
    }
    if (correct) {
      s.correct += 1;
      if (feedback) {
        feedback.textContent = '拼对了。';
        feedback.className = 'challenge-feedback is-correct';
      }
    } else {
      s.mistakes += 1;
      addWrong(target.id);
      s.wrongTouched.add(target.id);
      if (feedback) {
        feedback.textContent = `正确拼写：${s.spellTarget} · 已记入错题本`;
        feedback.className = 'challenge-feedback is-wrong';
      }
    }
    if (next) {
      next.hidden = false;
      next.textContent = s.index + 1 >= s.total ? '查看结果' : '下一题';
      next.focus();
    }
    updateQuizHeader(s);
  }

  function useSpellHint() {
    const s = state.session;
    if (!s || s.mode !== 'spell' || s.answered || s.finished || s.hintUsed) return;
    const inputs = $$('#spellInputs .letter-box');
    if (!inputs.length) return;
    const expected = s.spellTarget.replace(/-/g, '').toLowerCase();
    inputs[0].value = expected.charAt(0);
    inputs[0].classList.add('is-hint');
    s.hintUsed = true;
    const hint = $('#spellHint');
    if (hint) {
      hint.disabled = true;
      hint.textContent = '已提示首字母';
    }
    const nextEmpty = inputs.find((box) => !box.value);
    if (nextEmpty) nextEmpty.focus();
    if (inputs.every((box) => box.value)) evaluateSpelling();
  }

  function advanceSpell() {
    const s = state.session;
    if (!s || s.mode !== 'spell' || !s.answered || s.finished) return;
    if (s.index + 1 >= s.total) {
      finishSession();
      return;
    }
    s.index += 1;
    renderSpellQuestion();
  }

  function finishSession() {
    const s = state.session;
    if (!s) return;
    s.finished = true;
    s.busy = false;
    s.roundComplete = true;
    const result = $('#gameResult');
    const game = $('#gamePanel');
    setGameArea('none');
    const banner = $('#roundBanner');
    if (banner) banner.hidden = true;
    if (result) result.hidden = false;
    if (game) game.classList.add('is-finished');

    const isQuiz = s.mode === 'choice' || s.mode === 'spell';
    const isMatch = !isQuiz;
    const unit = s.mode === 'spell' ? '词' : '题';
    const successLabel = isQuiz ? (s.mode === 'choice' ? '答对' : '拼对') : '配对成功';
    const successCount = isQuiz ? s.correct : s.total;
    const set = (id, text) => {
      const node = $(id);
      if (node) node.textContent = text;
    };
    set('#resultTitle', `${s.meta.title} · 完成`);
    set('#resultSub', isQuiz
      ? `${s.total} ${unit}完成，${successLabel} ${s.correct} ${unit}；错题本已自动记录。`
      : `${s.total} 对全部配对完成，错题本已自动记录。`);
    set('#statPairs', String(successCount));
    set('#statPairsLabel', successLabel);
    set('#statMistakes', String(s.mistakes));
    set('#statTime', formatDuration(Date.now() - s.startedAt));
    set('#statWrong', String(s.wrongTouched.size));
    set('#resultPrimary', (s.mode === 'random' || (isQuiz && !s.meta.lessonId)) ? '再来一组' : '再练一次');
    set('#roundLabel', '完成');
    set('#progressLabel', isMatch ? `已配对 ${s.total} / ${s.total}` : `已${s.mode === 'choice' ? '答' : '拼'} ${s.total} / ${s.total}`);
    set('#pairLabel', isMatch ? '全部完成' : `${successLabel} ${s.correct} / ${s.total}`);
    const fill = $('#progressFill');
    if (fill) fill.style.width = '100%';
  }

  function retrySession() {
    const s = state.session;
    if (!s) return;
    if (s.mode === 'random') startRandomSession();
    else if (s.mode === 'lesson') startLessonSession(s.meta.lessonId);
    else if (s.mode === 'wrong') startWrongSession();
    else if (s.mode === 'favorites') startFavoriteSession();
    else if (s.mode === 'choice') startChoiceSession(s.meta.lessonId || null);
    else if (s.mode === 'spell') startSpellSession(s.meta.lessonId || null);
  }

  function exitSession() {
    const s = state.session;
    if (!s) return;
    if (!s.finished && !window.confirm('确定退出本次练习？')) return;
    state.session = null;
    syncPracticeView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function bindEvents() {
    document.addEventListener('click', (event) => {
      const nav = event.target.closest('[data-nav]');
      if (nav) {
        event.preventDefault();
        switchView(nav.dataset.nav);
      }
    });

    const activitySwitch = $('.activity-switch');
    if (activitySwitch) {
      activitySwitch.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-activity]');
        if (btn) setActivity(btn.dataset.activity);
      });
    }

    const modeRandom = $('#modeRandom');
    const modeLesson = $('#modeLesson');
    if (modeRandom) modeRandom.addEventListener('click', () => setMode('random'));
    if (modeLesson) modeLesson.addEventListener('click', () => setMode('lesson'));

    const startChoice = $('#startChoice');
    if (startChoice) startChoice.addEventListener('click', () => startChoiceSession());
    const startSpell = $('#startSpell');
    if (startSpell) startSpell.addEventListener('click', () => startSpellSession());
    const choiceModeRandom = $('#choiceModeRandom');
    if (choiceModeRandom) choiceModeRandom.addEventListener('click', () => setChoiceMode('random'));
    const choiceModeLesson = $('#choiceModeLesson');
    if (choiceModeLesson) choiceModeLesson.addEventListener('click', () => setChoiceMode('lesson'));
    const spellModeRandom = $('#spellModeRandom');
    if (spellModeRandom) spellModeRandom.addEventListener('click', () => setSpellMode('random'));
    const spellModeLesson = $('#spellModeLesson');
    if (spellModeLesson) spellModeLesson.addEventListener('click', () => setSpellMode('lesson'));
    const choiceLessonGrid = $('#choiceLessonGrid');
    if (choiceLessonGrid) {
      choiceLessonGrid.addEventListener('click', (event) => {
        const card = event.target.closest('[data-quiz-lesson-id]');
        if (card) startChoiceSession(card.dataset.quizLessonId);
      });
    }
    const spellLessonGrid = $('#spellLessonGrid');
    if (spellLessonGrid) {
      spellLessonGrid.addEventListener('click', (event) => {
        const card = event.target.closest('[data-quiz-lesson-id]');
        if (card) startSpellSession(card.dataset.quizLessonId);
      });
    }
    const choiceOptions = $('#choiceOptions');
    if (choiceOptions) choiceOptions.addEventListener('click', handleChoiceClick);
    const choiceNext = $('#choiceNext');
    if (choiceNext) choiceNext.addEventListener('click', advanceChoice);
    const spellInputs = $('#spellInputs');
    if (spellInputs) {
      spellInputs.addEventListener('input', handleSpellInput);
      spellInputs.addEventListener('keydown', handleSpellKeydown);
    }
    const spellHint = $('#spellHint');
    if (spellHint) spellHint.addEventListener('click', useSpellHint);
    const spellNext = $('#spellNext');
    if (spellNext) spellNext.addEventListener('click', advanceSpell);

    const startRandom = $('#startRandom');
    if (startRandom) startRandom.addEventListener('click', startRandomSession);

    const lessonGrid = $('#lessonGrid');
    if (lessonGrid) {
      lessonGrid.addEventListener('click', (event) => {
        const card = event.target.closest('[data-lesson-id]');
        if (card) startLessonSession(card.dataset.lessonId);
      });
    }

    const boardColumns = $('#boardColumns');
    if (boardColumns) boardColumns.addEventListener('click', handleBoardClick);

    const roundNext = $('#roundNext');
    if (roundNext) roundNext.addEventListener('click', advanceRound);
    const exitGame = $('#exitGame');
    if (exitGame) exitGame.addEventListener('click', exitSession);
    const resultPrimary = $('#resultPrimary');
    if (resultPrimary) resultPrimary.addEventListener('click', retrySession);
    const resultSecondary = $('#resultSecondary');
    if (resultSecondary) {
      resultSecondary.addEventListener('click', () => {
        state.session = null;
        syncPracticeView();
      });
    }

    const wordSearch = $('#wordSearch');
    if (wordSearch) {
      wordSearch.addEventListener('input', (event) => {
        state.wordFilters.search = event.target.value;
        renderWordList();
      });
    }
    const filterMap = { filterUnit: 'unit', filterType: 'type', filterPro: 'pro' };
    Object.keys(filterMap).forEach((id) => {
      const node = $(`#${id}`);
      if (node) {
        node.addEventListener('change', (event) => {
          state.wordFilters[filterMap[id]] = event.target.value;
          renderWordList();
        });
      }
    });

    const wordList = $('#wordList');
    if (wordList) {
      wordList.addEventListener('click', (event) => {
        const star = event.target.closest('[data-fav-id]');
        if (star) toggleFavorite(Number(star.dataset.favId));
      });
    }
    const favoriteList = $('#favoriteList');
    if (favoriteList) {
      favoriteList.addEventListener('click', (event) => {
        const star = event.target.closest('[data-fav-id]');
        if (star) toggleFavorite(Number(star.dataset.favId));
      });
    }
    const wrongList = $('#wrongList');
    if (wrongList) {
      wrongList.addEventListener('click', (event) => {
        const remove = event.target.closest('[data-remove-wrong]');
        if (remove) removeWrong(Number(remove.dataset.removeWrong));
      });
    }

    const wrongPractice = $('#wrongPractice');
    if (wrongPractice) wrongPractice.addEventListener('click', startWrongSession);
    const clearWrongBtn = $('#clearWrong');
    if (clearWrongBtn) clearWrongBtn.addEventListener('click', clearWrong);
    const favoritePractice = $('#favoritePractice');
    if (favoritePractice) favoritePractice.addEventListener('click', startFavoriteSession);
    const clearFavoritesBtn = $('#clearFavorites');
    if (clearFavoritesBtn) clearFavoritesBtn.addEventListener('click', clearFavorites);
  }

  function init() {
    renderLessonGrid();
    renderQuizLessonGrids();
    renderWordList();
    renderWrongList();
    renderFavoritesList();
    updateBadges();
    setMode('random');
    setChoiceMode('random');
    setSpellMode('random');
    setActivity('match');
    bindEvents();
    syncPracticeView();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
