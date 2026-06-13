// ===== 대한민국 전쟁 시뮬레이터 — 게임 엔진 =====
(function () {
  'use strict';

  const canvas = document.getElementById('map');
  const ctx = canvas.getContext('2d');

  // ---- 게임 상태 ----
  let G = null;

  function newGame(diff) {
    const d = DIFFICULTY[diff];
    return {
      diff,
      cfg: d,
      turn: 1,
      over: false,
      // 플레이어(남한) 국가 자원
      money: d.startMoney,
      manpower: 90,
      supply: 70,
      usSupport: 20,
      morale: 62,
      // AI(북한)
      aiMoney: 500 * d.aiBudget,
      // 지역(깊은 복사)
      provs: PROVINCES.map(p => ({ ...p })),
      // 생산 큐: {provId, type, left}
      queue: [],
      // 이번 턴 공격/이동을 마친 지역
      acted: new Set(),
      // 외교 쿨다운
      cd: { usAid: 0, mobilize: 0 },
      selected: null,
      log: [],
    };
  }

  const prov = id => G.provs.find(p => p.id === id);
  const isAdj = (a, b) => (ADJACENCY[a] || []).includes(b);
  const southProvs = () => G.provs.filter(p => p.owner === 'south');
  const northProvs = () => G.provs.filter(p => p.owner === 'north');

  function log(msg, cls = 'l-info') {
    G.log.unshift({ msg, cls });
    if (G.log.length > 60) G.log.pop();
    renderLog();
  }

  // ================= 렌더링 =================
  function nodeRadius(t) { return Math.max(15, Math.min(34, 15 + t * 0.72)); }

  function colorFor(owner, dark) {
    if (owner === 'south') return dark ? '#1b4f8f' : '#2f7de1';
    if (owner === 'north') return dark ? '#8c2723' : '#d8403a';
    return dark ? '#444d59' : '#6b7785';
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // 인접선
    ctx.lineWidth = 2;
    const drawn = new Set();
    G.provs.forEach(p => {
      (ADJACENCY[p.id] || []).forEach(nid => {
        const key = [p.id, nid].sort().join('-');
        if (drawn.has(key)) return;
        drawn.add(key);
        const q = prov(nid);
        const front = p.owner !== q.owner;
        ctx.strokeStyle = front ? 'rgba(233,119,43,.55)' : 'rgba(120,140,160,.20)';
        ctx.lineWidth = front ? 3 : 2;
        if (front) ctx.setLineDash([6, 5]); else ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(q.x, q.y);
        ctx.stroke();
      });
    });
    ctx.setLineDash([]);

    const sel = G.selected ? prov(G.selected) : null;

    // 노드
    G.provs.forEach(p => {
      const r = nodeRadius(p.troops);
      const isSel = sel && sel.id === p.id;
      const attackable = sel && sel.owner === 'south' && p.owner === 'north' &&
        isAdj(sel.id, p.id) && !G.acted.has(sel.id);
      const reinforceable = sel && sel.owner === 'south' && p.owner === 'south' &&
        p.id !== sel.id && isAdj(sel.id, p.id) && !G.acted.has(sel.id);

      // 그림자
      ctx.beginPath();
      ctx.arc(p.x, p.y + 3, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,.35)';
      ctx.fill();

      // 본체
      const grad = ctx.createRadialGradient(p.x - r * 0.3, p.y - r * 0.3, r * 0.2, p.x, p.y, r);
      grad.addColorStop(0, colorFor(p.owner, false));
      grad.addColorStop(1, colorFor(p.owner, true));
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      // 테두리
      ctx.lineWidth = isSel ? 4 : 2;
      ctx.strokeStyle = isSel ? '#ffffff' : (p.capital ? '#e9b949' : 'rgba(255,255,255,.35)');
      ctx.stroke();

      // 공격/이동 가능 표시
      if (attackable || reinforceable) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2);
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = attackable ? '#ff5a52' : '#46c06a';
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 수도 별
      if (p.capital) {
        ctx.fillStyle = '#e9b949';
        ctx.font = '13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('★', p.x, p.y - r - 4);
      }

      // 병력 지수
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.troops, p.x, p.y);

      // 이름
      ctx.fillStyle = '#cdd9e6';
      ctx.font = '11px sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(p.name, p.x, p.y + r + 3);
    });
    ctx.textBaseline = 'alphabetic';
  }

  // ================= UI 갱신 =================
  function fmt(n) { return Math.round(n).toLocaleString('ko-KR'); }

  function renderTop() {
    document.getElementById('res-money').textContent = fmt(G.money);
    document.getElementById('res-manpower').textContent = fmt(G.manpower);
    document.getElementById('res-supply').textContent = fmt(G.supply);
    document.getElementById('res-us').textContent = fmt(G.usSupport);
    document.getElementById('res-morale').textContent = fmt(G.morale);
    document.getElementById('turn-label').textContent = G.turn + '주차';
  }

  function renderLog() {
    const el = document.getElementById('log');
    el.innerHTML = G.log.map(l => `<div class="${l.cls}">${l.msg}</div>`).join('');
  }

  function renderProvincePanel() {
    const p = G.selected ? prov(G.selected) : null;
    const nameEl = document.getElementById('prov-name');
    const ownerEl = document.getElementById('prov-owner');
    const actEl = document.getElementById('prov-actions');

    if (!p) {
      nameEl.textContent = '지역을 선택하세요';
      ownerEl.textContent = '';
      ownerEl.className = 'prov-owner';
      ['troops', 'fort', 'industry', 'pop'].forEach(k =>
        document.getElementById('prov-' + k).textContent = '-');
      actEl.innerHTML = '';
      return;
    }

    nameEl.textContent = (p.capital ? '★ ' : '') + p.name;
    const ownerName = p.owner === 'south' ? '대한민국' : p.owner === 'north' ? '북한' : '중립';
    ownerEl.textContent = ownerName;
    ownerEl.className = 'prov-owner ' + p.owner;
    document.getElementById('prov-troops').textContent = p.troops;
    document.getElementById('prov-fort').textContent = p.fort;
    document.getElementById('prov-industry').textContent = p.industry;
    document.getElementById('prov-pop').textContent = p.pop;

    let html = '';
    if (p.owner === 'south') {
      const acted = G.acted.has(p.id);
      // 공격 대상
      (ADJACENCY[p.id] || []).filter(n => prov(n).owner === 'north').forEach(n => {
        const t = prov(n);
        html += `<button class="btn attack" data-act="attack" data-target="${n}" ${acted ? 'disabled' : ''}>
          ⚔️ ${t.name} 공격 <small>적 병력 ${t.troops} · 요새 ${t.fort}${acted ? ' · (이번 주 행동 완료)' : ''}</small></button>`;
      });
      // 이동/증원
      (ADJACENCY[p.id] || []).filter(n => prov(n).owner === 'south').forEach(n => {
        const t = prov(n);
        const can = !acted && p.troops > 1;
        html += `<button class="btn" data-act="move" data-target="${n}" ${can ? '' : 'disabled'}>
          ➡️ ${t.name}(으)로 병력 이동 <small>현재 병력 절반을 증원</small></button>`;
      });
      // 요새화
      const fortCost = 80 + p.fort * 40;
      html += `<button class="btn ghost" data-act="fortify" ${G.money >= fortCost && p.fort < 9 ? '' : 'disabled'}>
        🧱 요새화 강화 (₩${fortCost}) <small>방어 보너스 +15% / 단계</small></button>`;
      // 생산 위치 안내
      html += `<button class="btn ghost" data-act="setbuild">🏭 이 지역을 군대 편성지로 지정 <small>현재 편성지: ${buildProvName()}</small></button>`;
    } else if (p.owner === 'north') {
      html += `<p style="color:var(--muted);font-size:12px;line-height:1.6">적 지역입니다. 인접한 아군 지역을 선택한 뒤 이 지역을 공격하세요.</p>`;
    }
    actEl.innerHTML = html;
  }

  let buildProvId = 'seo';
  function buildProvName() {
    const p = prov(buildProvId);
    return p && p.owner === 'south' ? p.name : '서울';
  }

  function renderBuildPanel() {
    const el = document.getElementById('build-list');
    let html = `<p style="color:var(--muted);font-size:12px;margin-bottom:6px">편성지: <b style="color:var(--gold)">${buildProvName()}</b></p>`;
    Object.values(UNIT_TYPES).forEach(u => {
      const can = G.money >= u.cost && G.manpower >= u.mp && G.supply >= u.supply;
      html += `<div class="build-item">
        <div class="bi-info">
          <span class="bi-icon">${u.icon}</span>
          <div>
            <div class="bi-name">${u.name} <span style="color:var(--ok)">+${u.power}</span></div>
            <div class="bi-cost">₩${u.cost} · 👥${u.mp} · 📦${u.supply} · ${u.turns}주</div>
          </div>
        </div>
        <button data-build="${u.key}" ${can ? '' : 'disabled'}>편성</button>
      </div>`;
    });
    // 생산 큐
    if (G.queue.length) {
      html += `<p style="color:var(--muted);font-size:12px;margin-top:8px">⏳ 편성 중: ` +
        G.queue.map(q => `${UNIT_TYPES[q.type].name}(${prov(q.provId).name}, ${q.left}주)`).join(', ') + `</p>`;
    }
    el.innerHTML = html;
  }

  function renderDiploPanel() {
    const el = document.getElementById('diplo-list');
    const usReady = G.cd.usAid <= 0;
    const mobReady = G.cd.mobilize <= 0;
    el.innerHTML = `
      <button class="btn" data-diplo="usAid" ${usReady ? '' : 'disabled'}>
        🤝 미국 군사원조 요청 ${usReady ? '' : `(${G.cd.usAid}주 후)`}
        <small>지원도 +15 · 자금 +180 · 물자 +50</small></button>
      <button class="btn" data-diplo="mobilize" ${mobReady ? '' : 'disabled'}>
        📢 총력전 동원령 ${mobReady ? '' : `(${G.cd.mobilize}주 후)`}
        <small>인력 +45 · 자금 +120 · 지지율 -8</small></button>
      <button class="btn ghost" data-diplo="bonds">
        💵 전시 국채 발행 <small>자금 +250 · 지지율 -5</small></button>`;
  }

  function renderAll() {
    renderTop();
    renderProvincePanel();
    renderBuildPanel();
    renderDiploPanel();
    draw();
  }

  // ================= 전투 =================
  function moraleFactor(m) { return 0.72 + m / 220; }     // 약 0.72 ~ 1.17
  function usFactor() { return 1 + G.usSupport * 0.0045; } // 지원도 보너스

  function attack(srcId, tgtId) {
    const src = prov(srcId), tgt = prov(tgtId);
    if (G.acted.has(srcId)) return;
    if (src.troops <= 1) { log('병력이 부족해 공격할 수 없습니다.', 'l-info'); return; }

    const force = src.troops;                 // 전 병력 투입
    const supplyOk = G.supply >= force;
    const atk = force * moraleFactor(G.morale) * usFactor() * (supplyOk ? 1 : 0.78) * rand(0.82, 1.2);
    const def = tgt.troops * (1 + tgt.fort * 0.15) * rand(0.85, 1.15);

    G.supply = Math.max(0, G.supply - Math.round(force * 0.8));
    G.acted.add(srcId);

    if (atk > def) {
      // 점령
      const ratio = atk / def;
      const atkLoss = Math.min(force - 1, Math.ceil(tgt.troops * 0.85 / ratio));
      const survivors = Math.max(1, force - atkLoss);
      log(`⚔️ <b>${src.name}</b> → <b>${tgt.name}</b> 점령! 아군 손실 ${atkLoss}, 적 섬멸.`, 'l-war');
      tgt.owner = 'south';
      tgt.troops = survivors;
      tgt.fort = Math.max(0, tgt.fort - 2);
      src.troops = 0;
      G.morale = Math.min(100, G.morale + 4);
      G.selected = tgt.id;
      checkVictory();
    } else {
      // 격퇴
      const ratio = atk / def;
      const atkLoss = Math.min(force - 1, Math.ceil(force * (0.45 + (1 - ratio) * 0.4)));
      const defLoss = Math.min(tgt.troops - 1, Math.ceil(tgt.troops * ratio * 0.55));
      src.troops -= atkLoss;
      tgt.troops = Math.max(1, tgt.troops - defLoss);
      log(`🩸 <b>${src.name}</b>의 <b>${tgt.name}</b> 공세 격퇴됨. 아군 손실 ${atkLoss}, 적 손실 ${defLoss}.`, 'l-war');
      G.morale = Math.max(0, G.morale - 3);
    }
    renderAll();
  }

  function moveTroops(srcId, tgtId) {
    const src = prov(srcId), tgt = prov(tgtId);
    if (G.acted.has(srcId) || src.troops <= 1) return;
    const move = Math.floor(src.troops / 2);
    src.troops -= move;
    tgt.troops += move;
    G.acted.add(srcId);
    log(`➡️ ${src.name} → ${tgt.name} 병력 ${move} 증원.`, 'l-info');
    G.selected = tgt.id;
    renderAll();
  }

  function fortify(id) {
    const p = prov(id);
    const cost = 80 + p.fort * 40;
    if (G.money < cost || p.fort >= 9) return;
    G.money -= cost;
    p.fort += 1;
    log(`🧱 ${p.name} 요새화 ${p.fort}단계로 강화.`, 'l-eco');
    renderAll();
  }

  function rand(a, b) { return a + Math.random() * (b - a); }

  // ================= 생산 / 외교 =================
  function buildUnit(key) {
    const u = UNIT_TYPES[key];
    if (G.money < u.cost || G.manpower < u.mp || G.supply < u.supply) return;
    const target = prov(buildProvId) && prov(buildProvId).owner === 'south' ? buildProvId : 'seo';
    G.money -= u.cost;
    G.manpower -= u.mp;
    G.supply -= u.supply;
    G.queue.push({ provId: target, type: key, left: u.turns });
    log(`🏭 ${prov(target).name}에서 ${u.name} 편성 시작 (${u.turns}주).`, 'l-eco');
    renderAll();
  }

  function diplo(action) {
    if (action === 'usAid') {
      if (G.cd.usAid > 0) return;
      G.usSupport = Math.min(100, G.usSupport + 15);
      G.money += 180; G.supply += 50;
      G.cd.usAid = 3;
      log('🤝 미국이 군사원조를 승인했습니다. 보급과 자금이 도착했습니다.', 'l-eco');
    } else if (action === 'mobilize') {
      if (G.cd.mobilize > 0) return;
      G.manpower += 45; G.money += 120; G.morale = Math.max(0, G.morale - 8);
      G.cd.mobilize = 4;
      log('📢 총력전 동원령 발동. 인력이 대거 충원되었으나 피로도가 누적됩니다.', 'l-eco');
    } else if (action === 'bonds') {
      G.money += 250; G.morale = Math.max(0, G.morale - 5);
      log('💵 전시 국채 발행으로 자금을 확보했습니다.', 'l-eco');
    }
    renderAll();
  }

  // ================= 턴 처리 =================
  function economyTick() {
    // 남한 수입
    const sp = southProvs();
    const ind = sp.reduce((s, p) => s + p.industry, 0);
    const pop = sp.reduce((s, p) => s + p.pop, 0);
    const troops = sp.reduce((s, p) => s + p.troops, 0);

    const income = Math.round(ind * 7);
    const upkeep = Math.round(troops * 2);
    G.money += income - upkeep;
    G.manpower += Math.round(pop * 0.03);
    G.supply += Math.round(ind * 1.2 - troops * 0.5);
    G.supply = Math.max(0, G.supply);
    G.usSupport = Math.max(0, G.usSupport - 1);          // 지원도 자연 감소
    // 사기 회복(전선 안정 시)
    G.morale = Math.min(100, G.morale + 2);

    log(`💰 ${G.turn}주차 결산 — 수입 ₩${income}, 유지비 ₩${upkeep}, 인력 +${Math.round(pop * 0.03)}.`, 'l-eco');
  }

  function productionTick() {
    const done = [];
    G.queue.forEach(q => {
      q.left -= 1;
      if (q.left <= 0) {
        const p = prov(q.provId);
        const u = UNIT_TYPES[q.type];
        const dest = p.owner === 'south' ? p : prov('seo');
        dest.troops += u.power;
        log(`✅ ${u.name} 편성 완료 → ${dest.name} (+${u.power}).`, 'l-eco');
        done.push(q);
      }
    });
    G.queue = G.queue.filter(q => !done.includes(q));
  }

  function cooldownTick() {
    G.cd.usAid = Math.max(0, G.cd.usAid - 1);
    G.cd.mobilize = Math.max(0, G.cd.mobilize - 1);
  }

  // ---- 북한 AI ----
  function aiTurn() {
    const aggro = G.cfg.aiAggro;
    // 경제
    const np = northProvs();
    const ind = np.reduce((s, p) => s + p.industry, 0);
    G.aiMoney += ind * 7 * G.cfg.aiBudget;

    // 증원: 전선(남한과 접한) 지역 위주로 편성
    const fronts = np.filter(p => (ADJACENCY[p.id] || []).some(n => prov(n).owner === 'south'));
    let guard = 0;
    while (G.aiMoney >= 120 && guard++ < 12) {
      G.aiMoney -= 120;
      const pool = fronts.length ? fronts : np;
      const target = pool[Math.floor(Math.random() * pool.length)];
      target.troops += 4;
    }
    // 후방 → 전선 재배치
    np.filter(p => !fronts.includes(p) && p.troops > 6).forEach(rear => {
      const adjFront = (ADJACENCY[rear.id] || []).map(prov).find(q => q && q.owner === 'north' && fronts.includes(q));
      if (adjFront && Math.random() < 0.6) {
        const mv = Math.floor((rear.troops - 4) / 2);
        if (mv > 0) { rear.troops -= mv; adjFront.troops += mv; }
      }
    });

    // 공세
    let attacks = 0;
    fronts.forEach(p => {
      if (attacks >= 3) return;
      if (Math.random() > aggro || p.troops <= 2) return;
      const targets = (ADJACENCY[p.id] || []).map(prov).filter(q => q.owner === 'south');
      if (!targets.length) return;
      targets.sort((a, b) => a.troops - b.troops);
      const tgt = targets[0];
      const atk = p.troops * rand(0.85, 1.2) * (0.9 + aggro * 0.3);
      const def = tgt.troops * (1 + tgt.fort * 0.15) * moraleFactor(G.morale) * rand(0.85, 1.15);
      if (atk > def && p.troops > tgt.troops * 0.7) {
        attacks++;
        const ratio = atk / def;
        const loss = Math.min(p.troops - 1, Math.ceil(tgt.troops * 0.8 / ratio));
        const survivors = Math.max(1, p.troops - loss);
        tgt.owner = 'north';
        tgt.troops = survivors;
        tgt.fort = Math.max(0, tgt.fort - 2);
        p.troops = 0;
        G.morale = Math.max(0, G.morale - 5);
        log(`🚨 북한군이 <b>${tgt.name}</b>을(를) 점령했습니다!`, 'l-war');
      } else {
        // 격퇴 처리
        const defLoss = Math.min(p.troops - 1, Math.ceil(p.troops * 0.4));
        const tgtLoss = Math.min(tgt.troops - 1, Math.ceil(tgt.troops * 0.3));
        p.troops = Math.max(1, p.troops - defLoss);
        tgt.troops = Math.max(1, tgt.troops - tgtLoss);
        if (Math.random() < aggro) attacks++;
      }
    });
  }

  function endTurn() {
    if (G.over) return;
    economyTick();
    productionTick();
    aiTurn();
    cooldownTick();
    G.acted.clear();
    G.turn += 1;
    checkVictory();
    if (!G.over) renderAll();
  }

  function checkVictory() {
    const py = prov('py'), seo = prov('seo');
    if (py.owner === 'south' && northProvs().length === 0) {
      endGame(true, '한반도 전역을 장악했습니다. 완전한 통일을 달성했습니다!');
    } else if (py.owner === 'south') {
      endGame(true, '평양을 점령하고 북한 정권을 붕괴시켰습니다. 한반도를 통일했습니다!');
    } else if (seo.owner === 'north') {
      endGame(false, '수도 서울이 함락되었습니다. 대한민국 정부가 붕괴했습니다.');
    } else if (southProvs().length === 0) {
      endGame(false, '모든 영토를 상실했습니다.');
    }
  }

  function endGame(win, text) {
    G.over = true;
    const es = document.getElementById('endscreen');
    const title = document.getElementById('end-title');
    title.textContent = win ? '승리 — 한반도 통일!' : '패배';
    title.className = win ? 'win' : 'lose';
    document.getElementById('end-text').textContent = `${text} (${G.turn}주 경과)`;
    es.classList.remove('hidden');
    document.getElementById('end-turn').disabled = true;
    log(win ? '🏆 승리했습니다!' : '💀 패배했습니다.', win ? 'l-win' : 'l-war');
    renderTop();
    draw(); // 종료 화면 뒤로 최종 전황 갱신
  }

  // ================= 입력 =================
  function canvasPoint(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (canvas.width / rect.width),
      y: (e.clientY - rect.top) * (canvas.height / rect.height),
    };
  }

  function hitProvince(x, y) {
    let best = null, bestD = Infinity;
    G.provs.forEach(p => {
      const r = nodeRadius(p.troops);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d <= r + 4 && d < bestD) { best = p; bestD = d; }
    });
    return best;
  }

  canvas.addEventListener('click', e => {
    if (G.over) return;
    const pt = canvasPoint(e);
    const hit = hitProvince(pt.x, pt.y);
    if (!hit) { G.selected = null; renderAll(); return; }

    const sel = G.selected ? prov(G.selected) : null;
    // 아군 선택 상태에서 인접 적 클릭 → 즉시 공격
    if (sel && sel.owner === 'south' && !G.acted.has(sel.id) && isAdj(sel.id, hit.id)) {
      if (hit.owner === 'north') { attack(sel.id, hit.id); return; }
      if (hit.owner === 'south' && sel.troops > 1) { moveTroops(sel.id, hit.id); return; }
    }
    G.selected = hit.id;
    if (hit.owner === 'south') buildProvId = hit.id;
    renderAll();
  });

  document.getElementById('prov-actions').addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn || !G.selected) return;
    const act = btn.dataset.act;
    if (act === 'attack') attack(G.selected, btn.dataset.target);
    else if (act === 'move') moveTroops(G.selected, btn.dataset.target);
    else if (act === 'fortify') fortify(G.selected);
    else if (act === 'setbuild') { buildProvId = G.selected; renderAll(); }
  });

  document.getElementById('build-list').addEventListener('click', e => {
    const btn = e.target.closest('button[data-build]');
    if (btn) buildUnit(btn.dataset.build);
  });

  document.getElementById('diplo-list').addEventListener('click', e => {
    const btn = e.target.closest('button[data-diplo]');
    if (btn) diplo(btn.dataset.diplo);
  });

  document.getElementById('end-turn').addEventListener('click', endTurn);

  // ===== 시작 / 재시작 =====
  let chosenDiff = 'normal';
  document.querySelectorAll('.diff').forEach(b => {
    b.addEventListener('click', () => {
      document.querySelectorAll('.diff').forEach(x => x.classList.remove('selected'));
      b.classList.add('selected');
      chosenDiff = b.dataset.diff;
    });
  });

  function start() {
    G = newGame(chosenDiff);
    buildProvId = 'seo';
    document.getElementById('overlay').classList.add('hidden');
    document.getElementById('endscreen').classList.add('hidden');
    document.getElementById('end-turn').disabled = false;
    log(`전쟁이 시작되었습니다. 난이도: ${G.cfg.label}. 평양으로 진격하십시오!`, 'l-info');
    renderAll();
  }

  document.getElementById('start-btn').addEventListener('click', start);
  document.getElementById('restart-btn').addEventListener('click', () => {
    document.getElementById('endscreen').classList.add('hidden');
    document.getElementById('overlay').classList.remove('hidden');
  });
})();
