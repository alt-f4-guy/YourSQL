// 첫 실행 안내: 학습 사이클을 소개하고 하루 목표·알림을 한 번에 저장한다.
(() => {
  const api = window.onboarding, $ = id => document.getElementById(id);
  const pages = [...document.querySelectorAll('.ob-page')].map(page => page.dataset.page);
  const MAX = 20;
  let index = 0, cycles = 1, reminder = false, unitCount = 40, first = true, finished = false, busy = false;

  // 본 창과 같은 테마 선택을 따른다. 고른 테마가 없으면 시스템 밝기를 따른다.
  async function applyTheme() {
    try {
      const {themes} = await api.themes();
      let selected; try { selected = localStorage.getItem('sql-practice-theme'); } catch {}
      const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const theme = themes.find(t => t.id === selected) || themes.find(t => t.scheme === (dark ? 'dark' : 'light')) || themes[0];
      if (!theme) return;
      document.documentElement.style.colorScheme = theme.scheme || 'light';
      for (const [key, value] of Object.entries(theme.colors || {})) document.documentElement.style.setProperty(`--${key}`, value);
    } catch {}
  }

  const validCycles = value => Number.isInteger(value) && value >= 1 && value <= MAX;
  function renderGoal() {
    const value = Number($('ob-cycles').value), valid = validCycles(value);
    $('ob-goal-error').hidden = valid;
    if (valid) cycles = value;
    for (const button of document.querySelectorAll('[data-cycles]')) {
      const checked = Number(button.dataset.cycles) === cycles;
      button.setAttribute('aria-checked', String(checked));
      button.tabIndex = checked || (!document.querySelector(`[data-cycles="${cycles}"]`) && button.dataset.cycles === '1') ? 0 : -1;
    }
    $('ob-minus').disabled = cycles <= 1;
    $('ob-plus').disabled = cycles >= MAX;
    $('ob-goal-count').innerHTML = '';
    $('ob-goal-count').append('하루 ', strong(`빈칸 ${cycles * 6}문제 + 쿼리 ${cycles * 2}문제`), `를 풀어요.`);
    const days = Math.ceil(unitCount / cycles);
    $('ob-goal-days').textContent = `매일 목표를 채우면 ${unitCount}개 단원을 ${days}일 만에 마칠 수 있어요.`;
    return valid;
  }
  const strong = text => Object.assign(document.createElement('strong'), {textContent: text});
  function setCycles(value) { $('ob-cycles').value = String(value); renderGoal(); }

  const tour = {
    today: ['오늘의 학습', '앱을 열면 가장 먼저 보이는 화면이에요. 오늘 남은 문제와 목표 달성 여부를 보여 줘요.', ['‘오늘의 학습 시작’을 누르면 개념 → 빈칸 → 쿼리 순서로 이어져요.', '목표를 채운 뒤에는 ‘추가 학습하기’로 다음 세트를 풀 수 있어요.']],
    concept: ['개념 학습', '40개 단원의 개념과 빈칸 문제를 모아 둔 곳이에요.', ['단원마다 기본 3문제와 변형 3문제가 있어요.', '오늘 배정과 별개로 원하는 단원을 골라 연습할 수 있어요.']],
    query: ['쿼리 작성', '편집기에서 SQL을 직접 쓰고 실행·제출해요.', ['⌘↵로 실행, ⌘⇧↵로 제출해요. Windows에서는 ⌘ 대신 Ctrl을 눌러요.', '막히면 힌트와 해설을 볼 수 있어요. 채점에는 MySQL Server가 필요해요.']],
    review: ['복습', '틀린 문제만 모아 잊기 전에 다시 풀어요.', ['첫 복습은 다음 날, 이후 완료일부터 3일 뒤·7일 뒤에 만나요.', '복습할 문제가 있으면 메뉴 옆에 개수가 표시돼요.']],
    activity: ['학습 기록', '날짜별로 푼 문제 수와 목표 달성 여부를 달력으로 보여 줘요.', ['연속 학습일과 오답 기록도 여기서 확인해요.']]
  };
  function showTour(key) {
    for (const tab of document.querySelectorAll('[data-tour]')) {
      const active = tab.dataset.tour === key;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    }
    const [name, copy, tips] = tour[key];
    $('ob-tour-name').textContent = name;
    $('ob-tour-copy').textContent = copy;
    $('ob-tour-tips').replaceChildren(...tips.map(tip => Object.assign(document.createElement('li'), {textContent: tip})));
  }

  function renderFinal() {
    $('ob-final-goal').textContent = `${cycles}세트 · 빈칸 ${cycles * 6}문제 + 쿼리 ${cycles * 2}문제`;
    $('ob-final-reminder').textContent = reminder ? '켜짐 · 오후 8시에 목표가 남아 있으면 알려드려요' : '꺼짐';
  }

  function go(next) {
    if (pages[index] === 'goal' && !renderGoal()) { $('ob-cycles').focus(); return; }
    index = Math.max(0, Math.min(pages.length - 1, next));
    const name = pages[index];
    for (const page of document.querySelectorAll('.ob-page')) page.hidden = page.dataset.page !== name;
    document.querySelectorAll('#ob-steps li').forEach((li, i) => {
      li.classList.toggle('done', i < index);
      if (i === index) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    $('ob-position').textContent = `${index + 1} / ${pages.length}`;
    $('ob-back').hidden = index === 0;
    $('ob-skip').hidden = name === 'ready';
    $('ob-next').textContent = name === 'welcome' ? '시작하기' : name === 'ready' ? (first ? '학습 시작하기' : '저장하고 닫기') : '다음';
    if (name === 'ready') renderFinal();
    $('ob-finish-error').hidden = true;
    document.querySelector(`.ob-page[data-page="${name}"] h1`)?.focus({preventScroll: true});
  }

  async function finish({skip = false} = {}) {
    if (busy) return;
    if (finished) { await api.close(); return; }
    busy = true; $('ob-next').disabled = true; $('ob-skip').disabled = true;
    try {
      // 건너뛰면 기본값(1세트·알림 유지)만 기록한다.
      const result = await api.finish(skip ? {} : {dailyCycles: cycles, reminder});
      finished = true;
      if (!skip && reminder && result.reminder?.status === 'registration-error') {
        const error = $('ob-finish-error');
        error.textContent = `알림을 등록하지 못했어요. ${result.reminder.lastError || ''} 설정 › 학습 알림에서 다시 시도할 수 있어요.`.trim();
        error.hidden = false;
        $('ob-next').textContent = '그래도 시작하기';
        return;
      }
      await api.close();
    } catch (error) {
      const box = $('ob-finish-error');
      if (pages[index] !== 'ready') go(pages.indexOf('ready'));
      box.textContent = `설정을 저장하지 못했어요. ${error.message || ''}`.trim();
      box.hidden = false;
    } finally { busy = false; $('ob-next').disabled = false; $('ob-skip').disabled = false; }
  }

  $('ob-next').addEventListener('click', () => pages[index] === 'ready' ? void finish() : go(index + 1));
  $('ob-back').addEventListener('click', () => go(index - 1));
  // 처음 실행에서는 기본값으로 건너뛰고, 다시 보기에서는 저장하지 않고 닫는다.
  $('ob-skip').addEventListener('click', () => void (first ? finish({skip: true}) : api.close()));
  document.querySelectorAll('[data-cycles]').forEach(button => button.addEventListener('click', () => setCycles(Number(button.dataset.cycles))));
  $('ob-cycles').addEventListener('input', renderGoal);
  $('ob-minus').addEventListener('click', () => setCycles(Math.max(1, cycles - 1)));
  $('ob-plus').addEventListener('click', () => setCycles(Math.min(MAX, cycles + 1)));
  // 라디오 그룹과 탭 목록은 방향키로 이동한다.
  const arrows = (selector, activate) => document.querySelectorAll(selector).forEach((el, i, all) => el.addEventListener('keydown', event => {
    const step = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[event.key];
    if (!step) return;
    event.preventDefault();
    const target = all[(i + step + all.length) % all.length];
    activate(target); target.focus();
  }));
  arrows('[data-cycles]', el => setCycles(Number(el.dataset.cycles)));
  arrows('[data-tour]', el => showTour(el.dataset.tour));
  document.querySelectorAll('[data-tour]').forEach(tab => tab.addEventListener('click', () => showTour(tab.dataset.tour)));
  $('ob-demo-blank').addEventListener('click', () => {
    const blank = $('ob-demo-blank');
    blank.textContent = 'WHERE'; blank.classList.add('filled'); blank.disabled = true;
    $('ob-demo-feedback').textContent = '정답! 조건으로 행을 거를 때는 WHERE를 써요. 실제 문제에서는 직접 입력해요.';
  });
  $('ob-reminder').addEventListener('change', () => { reminder = $('ob-reminder').checked; });
  $('ob-test-reminder').addEventListener('click', async () => {
    const button = $('ob-test-reminder'), status = $('ob-test-status');
    button.disabled = true; status.textContent = '요청하는 중…';
    try {
      const result = await api.testReminder();
      status.textContent = result.requested ? '알림을 보냈어요. 보이지 않으면 시스템 알림 설정을 확인해 주세요.' : '알림을 보내지 못했어요. 시스템 알림 설정을 확인해 주세요.';
    } catch (error) { status.textContent = `알림을 보내지 못했어요. ${error.message || ''}`.trim(); }
    finally { button.disabled = false; }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target === document.body) { event.preventDefault(); $('ob-next').click(); }
  });

  document.querySelectorAll('.ob-page h1').forEach(h => { h.tabIndex = -1; });
  void applyTheme();
  api.state().then(state => {
    unitCount = state.unitCount || unitCount;
    first = state.first;
    reminder = Boolean(state.reminderEnabled);
    $('ob-reminder').checked = reminder;
    $('ob-permission').textContent = state.platform === 'darwin'
      ? '처음 알림을 보낼 때 macOS가 허용 여부를 물어요. 시스템 설정 › 알림에서 YourSQL을 허용해 주세요.'
      : 'Windows 설정 › 시스템 › 알림에서 YourSQL 알림이 켜져 있는지 확인해 주세요.';
    if (!first) {
      // 설정에서 다시 연 경우 현재 값으로 시작하고 건너뛰기는 저장 없이 닫는다.
      $('ob-skip').textContent = '닫기';
      $('ob-welcome-title').textContent = '학습 방법을 다시 살펴볼까요?';
      document.querySelector('[data-page="welcome"] .ob-eyebrow').textContent = '튜토리얼 다시 보기';
      document.querySelector('[data-page="welcome"] .ob-note').textContent = '현재 설정으로 시작해요. 마지막 단계에서 저장하면 바뀐 목표와 알림이 적용됩니다.';
    }
    setCycles(validCycles(state.dailyCycles) ? state.dailyCycles : Math.min(Math.max(1, state.dailyCycles || 1), MAX));
  }).catch(() => renderGoal()).finally(() => { showTour('today'); go(0); });

})();
