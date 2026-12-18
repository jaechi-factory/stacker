// STACKER 공용 코어 — 순수 계산만 한다. DOM·저장소·시간에 손대지 않는다.
// 게임(index.html)과 소개 페이지(intro/index.html), 자체 점검(tools/selfcheck.html)이 같은 함수를 쓴다.
// 그리기·소개 장면은 4·8단계에서 이 파일에 더한다.
(() => {
  // 규칙이 바뀌면 값을 올린다. 기록 비교·순위는 같은 값끼리만 한다.
  const RULESET = 'v2';

  // 모드 표. 속도는 프레임당 px(60fps 환산). base/gain/cap = 블록 속도(층마다 gain씩 빨라지고 cap 에서 멈춤),
  // tol = 딱 맞음 판정 px, recover = 딱 맞을 때 되돌아오는 폭 px, lock = 놓은 뒤 연타 무시 ms.
  // start = 처음 몇 층의 속도 배율(1층부터). 기본 모드만 처음 몇 층이 느리다.
  const MODES = {
    base:  { key: 'base',  name: '기본',   base: 3.2, gain: 0.12, cap: 4.2, tol: 7,  recover: 4, lock: 170, start: [0.55, 0.7, 0.85] },
    seed:  { key: 'seed',  name: '쉬움',   base: 2.6, gain: 0.09, cap: 3.0, tol: 10, recover: 6, lock: 180, start: [] },
    bloom: { key: 'bloom', name: '어려움', base: 4.0, gain: 0.16, cap: 5.4, tol: 5,  recover: 2, lock: 160, start: [] },
    crown: { key: 'crown', name: '극한',   base: 5.0, gain: 0.20, cap: 6.8, tol: 3,  recover: 0, lock: 120, start: [] },
  };
  const MODE_ORDER = ['seed', 'base', 'bloom', 'crown'];   // 쉬운 것부터 어려운 순서로 보여 준다
  const DEFAULT_MODE = 'base';
  const isMode = k => Object.prototype.hasOwnProperty.call(MODES, k);

  // 층이 올라갈수록 빨라지고 cap 에서 멈춘다(상한은 증가분에 걸린다 — 원본 규칙). 기본 모드는 1~3층만 느리다.
  function speedFor(mode, layer) {
    const m = MODES[mode];
    const v = m.base + Math.min(layer * m.gain, m.cap);
    return v * (m.start[layer - 1] || 1);
  }
  const maxSpeed = mode => MODES[mode].base + MODES[mode].cap;

  // 첫 블록(1층)이 오갈 수 있는 x 구간 — 받침과 늘 겹치게 해서 첫 착지에서 실패하지 않는다.
  const firstRange = top => [top.x - 0.35 * top.w, top.x + 0.35 * top.w];

  // 블록을 놓은 결과. top = 맨 위 블록 {x,w}, moverX/moverDir = 놓는 순간의 위치·방향,
  // maxW = 폭 회복 상한(처음 폭), W = 화면 폭.
  //  kind 'over'    : 하나도 안 겹침 → 판 끝. cut = 통째로 떨어지는 블록
  //  kind 'perfect' : 딱 맞음. 폭은 좁아진 블록에서만, 모드가 허용할 때만 돌아온다
  //  kind 'cut'     : 겹친 만큼만 남고 바깥 조각이 떨어진다
  function landing(top, moverX, moverDir, mode, maxW, W) {
    const m = MODES[mode];
    const delta = moverX - top.x;
    const overlap = top.w - Math.abs(delta);
    if (overlap <= 0) return { kind: 'over', overlap, delta, cut: { x: moverX, w: top.w } };
    if (Math.abs(delta) <= m.tol) {
      const newW = Math.min(top.w + m.recover, maxW);
      const added = newW - top.w;
      // 블록이 가던 방향으로 늘린다: 오른쪽으로 가던 중이면 왼쪽 끝 고정, 왼쪽이면 오른쪽 끝 고정
      let newX = moverDir > 0 ? top.x : top.x - added;
      newX = Math.max(0, Math.min(newX, W - newW));
      return { kind: 'perfect', overlap, delta, newX, newW, grew: added, cut: null };
    }
    const newX = delta > 0 ? moverX : top.x;
    return { kind: 'cut', overlap, delta, newX, newW: overlap, cut: { x: delta > 0 ? newX + overlap : moverX, w: Math.abs(delta) } };
  }

  // 층수 = 받침을 뺀, 실제로 놓은 블록 수
  const floorsOf = blocks => blocks.length - 1;

  // ----- 기록 -----
  const bestKey = mode => RULESET + ':' + mode;
  // best = { "v2:base": { floors, combo, perfects, at } … }. 새 기록이면 갱신본을 돌려준다(원본은 건드리지 않는다).
  function applyResult(best, mode, res) {
    const key = bestKey(mode);
    const prev = (best && best[key]) || null;
    const isNew = !prev || res.floors > prev.floors;
    const next = Object.assign({}, best);
    if (isNew) next[key] = { floors: res.floors, combo: res.combo, perfects: res.perfects, at: res.at };
    return { best: next, isNew, prev: prev ? prev.floors : 0 };
  }

  // ----- 순위 정렬 -----
  // rows: { name, floors, at, ruleset }. 같은 규칙 버전만, 이름별 한 줄(최고 층, 같으면 이른 at),
  // 층수 내림차순, 같으면 이른 at 먼저.
  const nameKey = n => String(n).trim().toLowerCase();
  function rankRows(rows, ruleset = RULESET) {
    const byName = new Map();
    for (const r of rows) {
      if (r.ruleset !== ruleset) continue;
      const k = nameKey(r.name), cur = byName.get(k);
      if (!cur || r.floors > cur.floors || (r.floors === cur.floors && r.at < cur.at)) byName.set(k, r);
    }
    return [...byName.values()].sort((a, b) => b.floors - a.floors || a.at - b.at);
  }

  // ----- 원작 색·그리기 (수식은 원본 index.html 그대로) -----
  const COLORS = { bg: '#10141f', panel: '#171c2b', ink: '#eef1f8', gold: '#ffe27a', goldInk: '#1a1405', mint: '#7ee0a8', dim: 'rgba(238,241,248,.55)' };
  const MODE_COLOR = { base: '#7ee0a8', seed: '#c2a878', bloom: '#ff8ec7', crown: '#ffd166' };
  const BLOCK_H = 34;
  const FONT = "'Pretendard Variable', 'Pretendard', 'Apple SD Gothic Neo', 'Segoe UI', 'Malgun Gothic', sans-serif";

  const blockColor = (hueBase, i, l = 58) => `hsl(${(hueBase + i * 7) % 360} 62% ${l}%)`;
  const layerY = (H, layer, cam) => H - 90 - layer * BLOCK_H + cam;

  // 게임판 바탕: 세로 그라데이션. flash = 딱 맞음 번쩍임(0~0.35)
  function drawBackdrop(ctx, W, H, hueBase, layers, flash = 0) {
    const bgHue = (hueBase + layers * 2) % 360;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, `hsl(${bgHue} 30% ${10 + flash * 20}%)`);
    g.addColorStop(1, `hsl(${(bgHue + 40) % 360} 35% ${16 + flash * 20}%)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  // 블록 하나. moving = 움직이는 블록(명도 66, 윗면 띠 .22)
  function drawBlock(ctx, x, y, w, color, moving) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, BLOCK_H - 2);
    ctx.fillStyle = moving ? 'rgba(255,255,255,.22)' : 'rgba(255,255,255,.14)';
    ctx.fillRect(x, y, w, 5);
  }

  // 떨어지는 조각. fall = 지금까지 떨어진 거리
  function drawDebris(ctx, d, y, still) {
    ctx.save();
    ctx.translate(d.x + d.w / 2, y + BLOCK_H / 2);
    ctx.rotate(still ? 0 : d.rot);
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = d.color;
    ctx.fillRect(-d.w / 2, -BLOCK_H / 2, d.w, BLOCK_H - 2);
    ctx.restore();
  }

  // 딱 맞음 원 퍼짐
  function drawRing(ctx, r, y) {
    ctx.strokeStyle = `rgba(255,226,122,${r.a})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(r.x, y + BLOCK_H / 2, r.r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 블록 옆 글자(딱 맞음·꼬리표). 원작 #combo 글자처럼 굵기 700, 노랑, 노랑 빛.
  // t = 0~1(0.7초 동안의 진행). move=false 면 크기·위치 변화 없이 보였다 사라진다(움직임 줄이기).
  function drawLabel(ctx, text, blockX, blockW, W, y, t, move, color = COLORS.gold, size = 20) {
    let a, sc = 1, dy = 0;
    if (move) {
      a = t < 0.2 ? t / 0.2 : t < 0.45 ? 1 : 1 - (t - 0.45) / 0.55;
      sc = t < 0.2 ? 0.6 + 0.55 * (t / 0.2) : t < 0.45 ? 1.15 - 0.15 * ((t - 0.2) / 0.25) : 1;
      dy = t < 0.45 ? 0 : -26 * ((t - 0.45) / 0.55);
    } else a = t < 0.9 ? 1 : (1 - t) / 0.1;
    if (a <= 0) return;
    ctx.save();
    ctx.font = `700 ${size}px ${FONT}`;
    const tw = ctx.measureText(text).width;
    const leftRoom = blockX, rightRoom = W - (blockX + blockW);
    let x = leftRoom > rightRoom ? blockX - 10 - tw : blockX + blockW + 10;   // 더 넓은 쪽
    let up = 0;
    if (Math.max(leftRoom, rightRoom) < tw + 18) { x = blockX + blockW / 2 - tw / 2; up = BLOCK_H * 0.95; }  // 옆에 안 들어가면 블록 위
    x = Math.max(8, Math.min(x, W - 8 - tw));
    const cx = x + tw / 2, cy = y + BLOCK_H / 2 + dy - up;
    ctx.globalAlpha = Math.max(0, Math.min(1, a));
    ctx.translate(cx, cy); ctx.scale(sc, sc);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(255,190,60,.5)'; ctx.shadowBlur = 16;
    ctx.fillStyle = color;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  // 점선 + 꼬리표. y 는 그 층 윗면, label 은 흐린 글자, passed 면 지나간 표시(실선·옅게)
  function drawGuide(ctx, W, y, label, passed) {
    ctx.save();
    ctx.strokeStyle = passed ? 'rgba(238,241,248,.3)' : COLORS.dim;
    ctx.lineWidth = 2;
    ctx.setLineDash(passed ? [] : [8, 6]);
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    ctx.setLineDash([]);
    if (!label) { ctx.restore(); return; }
    ctx.font = `700 13px ${FONT}`;
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(12,16,26,.82)';
    ctx.fillRect(W - tw - 22, y - 24, tw + 16, 22);
    ctx.fillStyle = passed ? 'rgba(238,241,248,.68)' : COLORS.ink;
    ctx.textBaseline = 'middle';
    ctx.fillText(label, W - tw - 14, y - 13);
    ctx.restore();
  }

  // 기록 선이 화면 위로 벗어났을 때 위쪽에 고정하는 꼬리표
  function drawPinned(ctx, W, y, label) {
    ctx.save();
    ctx.font = `700 13px ${FONT}`;
    const tw = ctx.measureText(label).width, x = (W - tw) / 2 - 10;
    ctx.fillStyle = 'rgba(12,16,26,.82)';
    ctx.fillRect(x, y - 13, tw + 20, 26);
    ctx.fillStyle = COLORS.ink; ctx.textBaseline = 'middle';
    ctx.fillText(label, x + 10, y);
    ctx.restore();
  }


  // ----- 소개 장면 (규칙 보기·소개 페이지가 같은 그림을 쓴다) -----
  // 논리 폭 300(넓은 칸은 620)에 그린다(ctx 를 w/논리폭 으로 키움). p = 0~1 장면 진행.
  // 블록은 같은 속도로 움직이고, 누르는 순간(tap) 멈춘다. still = [누르기 전, 누른 뒤] 정지 그림의 p, idle = 재생하지 않을 때 보여 줄 p.
  // 그림 속 글자는 칸이 휴대폰에서 약 170px 로 줄어도 읽히게 논리 20px 이상으로 쓴다.
  const SCENE_W = 300, SCENE_H = 190, SCENE_WIDE = 620, SCENE_HUE = 150;
  const B3 = [{ x: 80, w: 140 }, { x: 80, w: 140 }, { x: 80, w: 140 }];
  const SCENES = [
    { key: 'stack', title: '블록이 아래 블록 위에 오면 눌러서 쌓아요',
      line: '휴대폰은 화면을 누르면 블록이 쌓여요.\n컴퓨터는 클릭하거나 스페이스바를 누르면 블록이 쌓여요.',   // 두 줄은 따로 읽히게(pre-line)
      alt: ['블록이 좌우로 오가다 아래 블록 바로 위로 와요.', '누르자 그 자리에 놓이고, 다음 블록이 옆에서 들어와요.'],
      pre: B3, path: [[-40, 0], [150, 0.3], [80, 0.5]], tap: 0.5, land: { x: 80, w: 140 }, next: true,
      still: [0.47, 1], idle: 1, dur: 2800 },
    { key: 'cut', title: '어긋나면 튀어나온 만큼 잘려요',
      line: '잘린 만큼 다음 블록도 좁아져요.',
      alt: ['블록이 아래 블록보다 오른쪽으로 비켜 움직여요.', '누르자 아래 블록 밖으로 튀어나온 부분이 잘려 떨어져요.'],
      pre: B3, path: [[-60, 0], [120, 0.55]], tap: 0.55, land: { x: 120, w: 100, cut: { x: 220, w: 40 } },
      still: [0.48, 0.8], idle: 1, dur: 2400 },
    { key: 'end', title: '아래 블록과 하나도 안 겹치면 판이 끝나요',
      line: '조금이라도 겹치면 잘린 채로 계속 쌓을 수 있어요.',
      alt: ['블록이 아래 블록과 겹치지 않는 왼쪽에서 움직여요.', '누르자 블록이 탑 옆으로 통째로 떨어지고 판 끝 글자가 떠요.'],
      pre: [{ x: 140, w: 140 }, { x: 140, w: 140 }, { x: 180, w: 100 }], w: 96, path: [[-110, 0], [18, 0.5]], tap: 0.5, miss: true, badge: 'tl',
      still: [0.45, 1], idle: 1, dur: 2800 },
    { key: 'perfect', title: '딱 맞게 놓으면 블록이 다시 조금 넓어져요',
      line: '잘리지 않고, 처음 폭보다 넓어지지는 않아요.',
      alt: ['좁아진 블록이 아래 블록과 같은 자리로 움직여 와요.', '딱 맞게 놓여 잘리지 않고, 오른쪽으로 조금 넓어져요.'],
      pre: [{ x: 80, w: 140 }, { x: 100, w: 100 }, { x: 100, w: 100 }], w: 100, path: [[-40, 0], [100, 0.5]], tap: 0.5, grow: 8,
      still: [0.42, 1], idle: 1, dur: 2600 },
    { key: 'speed', title: '높이 쌓을수록 블록이 빨라져요',
      line: '처음 몇 층은 천천히 움직여요.',
      alt: ['3층에서는 블록이 느리게 한 번 오가요.', '20층이 되자 같은 시간에 세 번 빠르게 오가요.'],
      pre: B3, speed: true, caps: ['낮은 층', '높은 층'],
      still: [0.2, 0.86], idle: 1, dur: 3600 },
    { key: 'best', title: '내 최고 기록을 넘으면 바로 알려 줘요',
      line: '첫 판에 쌓은 층수가 첫 최고 기록이 되고, 기록은 이 기기에 저장돼요.',
      alt: ['33층 탑 꼭대기에 최고 33층 선이 있어요.', '34층을 쌓아 선을 넘자 최고 기록 넘음이 떠요.'],
      pre: B3, tall: true, path: [[-60, 0], [92, 0.5]], tap: 0.5, land: { x: 92, w: 128, cut: { x: 220, w: 12 } }, best: 33,
      caps: ['넘기 전', '넘은 뒤'], still: [0.42, 1], idle: 1, dur: 2600 },
    { key: 'rank', title: '원하면 내 기록을 전체 순위에 올릴 수 있어요', wide: true,
      alt: ['내 최고 기록 34층 옆에 순위에 올리기 버튼과 예시 순위 세 줄이 있어요.', '순위에 올리기를 누르자 예시 순위 3위에 내 기록이 들어가요.'],
      tap: 0.4, badge: 'tr', still: [0.2, 1], idle: 1, dur: 2600 },
  ];
  // compact = 좁은 화면(1열)에서 넓은 칸을 위아래로 쌓아 그림 속 글자가 작아지지 않게
  const sceneSize = (sc, compact) => sc.wide ? (compact ? { w: 340, h: 330 } : { w: SCENE_WIDE, h: SCENE_H }) : { w: SCENE_W, h: SCENE_H };
  const clamp01 = v => Math.max(0, Math.min(1, v));
  // 그림 바탕: 카드 표면색(#171c2b) 한 색
  function sceneBackdrop(ctx, W, H) {
    ctx.fillStyle = COLORS.panel; ctx.fillRect(0, 0, W, H);   // 3차: 카드·시트 표면과 같은 색으로 녹여 그림이 제목보다 앞서지 않게
  }
  // 그림 속 블록: 원작 색 그대로, 모서리만 살짝 둥글게 하고 위 빛·아래 그늘로 입체감
  function sBlock(ctx, x, y, w, color, moving) {
    const h = BLOCK_H - 2;
    ctx.save();
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 4); ctx.fillStyle = color; ctx.fill(); ctx.clip();
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, moving ? 'rgba(255,255,255,.26)' : 'rgba(255,255,255,.16)'); g.addColorStop(0.45, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,.14)');
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    ctx.restore();
  }
  // 떨어지는 조각: 놓인 자리에서 바닥(탑 옆)까지 떨어져 기울어진 채 남는다. f = 0~1
  function drawFallen(ctx, x, w, my, LH, col, f, dir = 1) {
    const ground = LH - 14 - BLOCK_H / 2, k = f * f;
    ctx.save(); ctx.globalAlpha = 0.92;
    ctx.translate(x + w / 2 + dir * 14 * f, my + BLOCK_H / 2 + (ground - my - BLOCK_H / 2 + 2) * k); ctx.rotate(dir * 0.32 * f);
    sBlock(ctx, -w / 2, -BLOCK_H / 2, w, col); ctx.restore();
  }
  // 한 번 왕복을 0~1 로: 0 → 1 → 0
  const tri = u => { const v = u % 1; return v < 0.5 ? v * 2 : 2 - v * 2; };

  // 꺾은선 경로를 같은 속도로 따라간 x, 그리고 진행 방향
  function pathAt(path, p) {
    if (p <= path[0][1]) return { x: path[0][0], dir: Math.sign(path[1][0] - path[0][0]) };
    for (let i = 1; i < path.length; i++) {
      const [x0, p0] = path[i - 1], [x1, p1] = path[i];
      if (p <= p1) return { x: x0 + (x1 - x0) * (p - p0) / (p1 - p0), dir: Math.sign(x1 - x0) };
    }
    const n = path.length;
    return { x: path[n - 1][0], dir: Math.sign(path[n - 1][0] - path[n - 2][0]) };
  }
  // 움직이는 블록: 뒤쪽 속도선으로 움직이는 중임을 정지 그림에서도 보이게(len = 선 길이, 빠를수록 길게)
  function drawMover(ctx, x, y, w, col, dir, len = 18) {
    ctx.save(); ctx.strokeStyle = 'rgba(238,241,248,.45)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    const tail = dir > 0 ? x - 6 : x + w + 6;
    [9, 17, 25].forEach((dy, i) => { const l = len * (i === 1 ? 1 : 0.7); ctx.beginPath(); ctx.moveTo(tail, y + dy); ctx.lineTo(tail - dir * l, y + dy); ctx.stroke(); });
    ctx.restore();
    sBlock(ctx, x, y, w, col, true);
  }
  function drawTap(ctx, x, y, u) {               // 누른 자리: 흰 원이 퍼지며 사라진다
    if (u <= 0 || u >= 1) return;
    ctx.save(); ctx.strokeStyle = 'rgba(238,241,248,' + (0.85 * (1 - u)) + ')'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x, y + BLOCK_H / 2, 8 + 26 * u, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }
  function text(ctx, s, x, y, size, color, align = 'left', weight = 700) {
    ctx.save(); ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
    ctx.fillText(s, x, y); ctx.restore();
  }

  // 전체 순위 칸: 내 기록 카드의 '순위에 올리기'를 누르면 예시 순위 3위에 내 기록이 들어온다.
  // 넓은 화면은 좌우, 좁은 화면(compact)은 위아래 배치
  function drawRank(ctx, sc, p, compact) {
    const W = compact ? 340 : SCENE_WIDE, H = compact ? 330 : SCENE_H;
    sceneBackdrop(ctx, W, H);
    const done = p >= sc.tap, ins = clamp01((p - sc.tap - 0.1) / 0.2);
    const panel = (x, y, w, h) => { ctx.fillStyle = 'rgba(12,16,26,.55)'; ctx.beginPath(); ctx.roundRect(x, y, w, h, 14); ctx.fill(); };
    // 내 기록 카드
    const m = compact ? { x: 14, y: 14, w: 312, h: 104 } : { x: 16, y: 14, w: 272, h: 162 };
    panel(m.x, m.y, m.w, m.h);
    text(ctx, '내 최고 기록', m.x + 18, m.y + 26, 18, COLORS.dim, 'left', 600);
    text(ctx, '34층', m.x + 18, m.y + (compact ? 68 : 68), 36, COLORS.ink, 'left', 800);
    const bt = compact ? { x: m.x + 150, y: m.y + 46, w: 146, h: 42 } : { x: m.x + 18, y: m.y + 102, w: m.w - 36, h: 44 };
    // 그림 속 버튼은 테두리만 그려 아래 진짜 '게임 시작' 버튼(노랑 채움)과 구별한다
    ctx.save(); ctx.beginPath(); ctx.roundRect(bt.x + 1, bt.y + 1, bt.w - 2, bt.h - 2, 10);
    ctx.fillStyle = done ? 'rgba(238,241,248,.08)' : 'rgba(255,226,122,.08)'; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = done ? 'rgba(238,241,248,.3)' : COLORS.gold; ctx.stroke(); ctx.restore();
    text(ctx, done ? '올렸어요' : '순위에 올리기', bt.x + bt.w / 2, bt.y + bt.h / 2 + 1, 18, done ? COLORS.ink : COLORS.gold, 'center', 700);
    drawTap(ctx, bt.x + bt.w / 2, bt.y + bt.h / 2 - BLOCK_H / 2, (p - sc.tap) / 0.15);
    // 예시 순위
    const r = compact ? { x: 14, y: 130, w: 312, h: 186 } : { x: 304, y: 14, w: 300, h: 162 };
    panel(r.x, r.y, r.w, r.h);
    text(ctx, '전체 순위 예시', r.x + 18, r.y + 26, 18, COLORS.dim, 'left', 600);
    const y0 = r.y + (compact ? 64 : 58), gap = compact ? 34 : 28;
    const row = (d, y, me, a = 1) => {
      ctx.save(); ctx.globalAlpha = a;
      if (me) { ctx.fillStyle = 'rgba(255,226,122,.16)'; ctx.beginPath(); ctx.roundRect(r.x + 8, y - 14, r.w - 16, 28, 8); ctx.fill(); }
      const c = me ? COLORS.gold : COLORS.ink;
      text(ctx, d[0], r.x + 20, y, 19, me ? c : COLORS.dim, 'left', 700); text(ctx, d[1], r.x + 48, y, 19, c, 'left', 600);
      text(ctx, d[2] + '층', r.x + r.w - 20, y, 19, c, 'right', 700); ctx.restore();
    };
    row(['1', '하늘', 41], y0, false); row(['2', '모카', 36], y0 + gap, false);
    if (ins > 0) { row(['4', '구름', 31], y0 + gap * 2 + gap * ins, false, 1 - ins * 0.4); row(['3', '별빛 (나)', 34], y0 + gap * 2 + 10 * (1 - ins), true, ins); }
    else row(['3', '구름', 31], y0 + gap * 2, false);
  }

  function drawScene(ctx, w, h, scene, p = 1) {
    const compact = scene.wide && h / w > 0.6;      // 캔버스 비율로 배치를 고른다
    const { w: lw } = sceneSize(scene, compact), s = w / lw, LH = h / s;
    ctx.save();
    ctx.scale(s, s);
    if (scene.wide) { drawRank(ctx, scene, p, compact); ctx.restore(); return; }
    sceneBackdrop(ctx, SCENE_W, LH);
    const yOf = scene.tall ? (i => LH + 10 - (i + 1) * BLOCK_H) : (i => LH - 14 - (i + 1) * BLOCK_H);   // tall: 탑이 아래로 더 이어진 것처럼
    const pre = scene.tall ? [B3[0]].concat(scene.pre) : scene.pre;
    const A = 0.4, B = 0.58;                         // 빨라짐 칸: 층이 오르는 구간
    const rise = scene.speed ? 17 * clamp01((p - A) / (B - A)) : 0;   // 오른 층수(탑이 아래로 밀려 내려가며 위에 새 층이 쌓인다)
    if (rise > 0) for (let i = Math.max(0, Math.floor(rise) - 1); i < Math.ceil(3 + rise); i++) sBlock(ctx, 80, yOf(i) + rise * BLOCK_H, 140, blockColor(SCENE_HUE, i));
    else pre.forEach((b, i) => sBlock(ctx, b.x, yOf(i), b.w, blockColor(SCENE_HUE, i)));
    const L = pre.length + Math.round(rise), my = yOf(pre.length), col = blockColor(SCENE_HUE, L);

    if (scene.speed) {                              // 3층: 느리게 한 번 왕복 → 탑이 20층까지 오름 → 같은 시간에 세 번 빠르게 왕복 (누르지 않는다)
      let u, trips, len, floor, fast;
      if (p < A) { u = p / A; trips = 1; len = 12; floor = 3; fast = false; }
      else if (p < B) { u = 0; trips = 0; len = 0; floor = Math.round(3 + 17 * clamp01((p - A) / (B - A))); fast = null; }
      else { u = (p - B) / (1 - B); trips = 3; len = 46; floor = 20; fast = true; }
      const v = (u * trips) % 1, x = 10 + 140 * tri(u * trips), dir = v < 0.5 ? 1 : -1;
      if (fast !== null) drawMover(ctx, x, my, 140, col, dir, len);
      text(ctx, floor + '층', 14, 22, 22, COLORS.ink);
      if (fast === null) text(ctx, '↑', 14 + (floor >= 10 ? 52 : 40), 22, 22, COLORS.gold);
      else text(ctx, fast ? '빨라요' : '느려요', 14 + (floor >= 10 ? 52 : 40), 22, 18, fast ? COLORS.gold : COLORS.dim);
      ctx.restore(); return;
    }
    const tapped = p >= scene.tap, u = (p - scene.tap) / 0.16;
    const mw = scene.w || scene.pre[scene.pre.length - 1].w;
    const lineY = scene.best ? yOf(L - 1) : 0;
    if (scene.best) {                               // 최고 기록 선(지금 탑 꼭대기)과 지금 층수
      ctx.save(); ctx.strokeStyle = tapped ? 'rgba(238,241,248,.35)' : COLORS.dim; ctx.lineWidth = 2;
      if (!tapped) ctx.setLineDash([8, 6]);
      ctx.beginPath(); ctx.moveTo(0, lineY); ctx.lineTo(SCENE_W, lineY); ctx.stroke(); ctx.restore();
      text(ctx, (tapped ? scene.best + 1 : scene.best) + '층', 12, 16, 22, COLORS.ink);
      if (!tapped) text(ctx, '최고 ' + scene.best + '층', SCENE_W - 6, lineY + 16, 18, COLORS.ink, 'right', 700);
    }
    if (!tapped) {
      const m = pathAt(scene.path, p);
      drawMover(ctx, m.x, my, mw, col, m.dir);
    } else if (scene.miss) {                        // 하나도 안 겹침: 통째로 떨어지고 '판 끝'
      const x = scene.path[scene.path.length - 1][0], f = clamp01((p - scene.tap) / 0.4);
      ctx.save(); ctx.globalAlpha = clamp01(f * 3) * 0.7; ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 2; ctx.setLineDash([6, 5]);   // 빗나간 자리
      ctx.beginPath(); ctx.roundRect(x, my, mw, BLOCK_H - 2, 4); ctx.stroke(); ctx.restore();
      drawFallen(ctx, x, mw, my, LH, col, f, -1);
      drawTap(ctx, x + mw / 2, my, u);
      const a = clamp01((p - scene.tap - 0.1) / 0.12);
      if (a > 0) { ctx.save(); ctx.globalAlpha = a; text(ctx, '판 끝', 230, 22, 26, COLORS.gold, 'center'); ctx.restore(); }
    } else if (scene.grow) {                        // 딱 맞음: 잘리지 않고, 가던 방향(오른쪽)으로 조금 넓어진다
      const x = scene.path[scene.path.length - 1][0], g = clamp01((p - scene.tap - 0.08) / 0.2) * scene.grow;
      sBlock(ctx, x, my, mw + g, col);
      if (g > 0) {
        ctx.fillStyle = COLORS.gold; ctx.beginPath(); ctx.roundRect(x + mw - 2, my, g + 2, BLOCK_H - 2, [0, 4, 4, 0]); ctx.fill();
        const ax = x + mw + g + 8, ay = my + BLOCK_H / 2;          // 넓어진 쪽을 가리키는 화살표
        ctx.save(); ctx.globalAlpha = clamp01(g / scene.grow); ctx.fillStyle = COLORS.gold;
        ctx.beginPath(); ctx.moveTo(ax, ay - 9); ctx.lineTo(ax + 12, ay); ctx.lineTo(ax, ay + 9); ctx.closePath(); ctx.fill(); ctx.restore();
      }
      drawTap(ctx, x + mw / 2, my, u);
      if (p >= scene.tap + 0.05) text(ctx, '딱 맞음', x + (mw + g) / 2, my - 18, 22, COLORS.gold, 'center');
    } else {                                        // 놓임 + 튀어나온 조각이 떨어진다
      const Ld = scene.land, f = clamp01((p - scene.tap) / 0.4);
      sBlock(ctx, Ld.x, my, Ld.w, col);
      if (Ld.cut) {
        drawFallen(ctx, Ld.cut.x, Ld.cut.w, my, LH, col, f, 1);
      }
      if (scene.next) {                            // 쌓기가 이어진다: 다음 블록이 왼쪽에서 들어온다. 누른 자리 원은 옅게 남긴다
        drawTap(ctx, Ld.x + Ld.w / 2, my, Math.min(u, 0.55));
        const n = clamp01((p - scene.tap - 0.2) / 0.5);
        if (n > 0) drawMover(ctx, -150 + 170 * (1 - (1 - n) * (1 - n)), yOf(L + 1), Ld.w, blockColor(SCENE_HUE, L + 1), 1);
      } else drawTap(ctx, Ld.x + Ld.w / 2, my, u);
      if (scene.best) text(ctx, '최고 기록 넘음', SCENE_W - 12, my - 16, 20, COLORS.gold, 'right');
    }
    ctx.restore();
  }

  // 공유: 기기 공유 창 → 링크 복사 → (둘 다 안 되면) 'manual' 로 알려 주소를 직접 보여 주게 한다
  async function share(text, url) {
    try {
      if (navigator.share) { await navigator.share({ text, url }); return 'shared'; }
    } catch (e) { if (e && e.name === 'AbortError') return 'cancel'; }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text + ' ' + url); return 'copied'; }
    } catch (e) {}
    return 'manual';
  }

  // 그림 속 글자(캔버스)는 페이지 글자와 달리 글꼴을 스스로 부르지 않는다 — 미리 불러 둔 뒤 다시 그린다
  const SCENE_GLYPHS = '0123456789층판끝딱맞음최고기록넘내전체순위예시올리기렸어요하늘모카구름별빛나↑빨라느';
  const loadSceneFont = () => (document.fonts && document.fonts.load ? Promise.all([700, 800].map(w => document.fonts.load(w + " 20px 'Pretendard Variable'", SCENE_GLYPHS))).catch(() => {}) : Promise.resolve());
  window.StackerCore = { RULESET, MODES, MODE_ORDER, DEFAULT_MODE, isMode, speedFor, maxSpeed, firstRange, landing, floorsOf, bestKey, applyResult, rankRows, nameKey, COLORS, MODE_COLOR, BLOCK_H, FONT, blockColor, layerY, drawBackdrop, drawBlock, drawDebris, drawRing, drawLabel, drawGuide, drawPinned, share, SCENES, SCENE_W, SCENE_H, SCENE_WIDE, sceneSize, drawScene, loadSceneFont };
})();
