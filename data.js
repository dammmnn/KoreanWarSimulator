// ===== 한반도 지역 데이터 =====
// owner: 'south' | 'north' | 'neutral'
// x,y : 캔버스(760x900) 좌표
// adj : 인접(또는 전선/해상 연결) 지역 id 목록

const PROVINCES = [
  // ----- 북한 -----
  { id: 'hb',  name: '함경북도', x: 590, y: 80,  owner: 'north', capital: false, industry: 4, pop: 23,  fort: 2, troops: 6 },
  { id: 'yg',  name: '양강도',   x: 480, y: 120, owner: 'north', capital: false, industry: 2, pop: 7,   fort: 2, troops: 4 },
  { id: 'jg',  name: '자강도',   x: 330, y: 140, owner: 'north', capital: false, industry: 3, pop: 13,  fort: 3, troops: 6 },
  { id: 'pb',  name: '평안북도', x: 220, y: 175, owner: 'north', capital: false, industry: 4, pop: 27,  fort: 2, troops: 7 },
  { id: 'hn',  name: '함경남도', x: 500, y: 215, owner: 'north', capital: false, industry: 5, pop: 31,  fort: 2, troops: 8 },
  { id: 'pn',  name: '평안남도', x: 310, y: 245, owner: 'north', capital: false, industry: 6, pop: 41,  fort: 3, troops: 9 },
  { id: 'py',  name: '평양',     x: 255, y: 305, owner: 'north', capital: true,  industry: 9, pop: 32,  fort: 5, troops: 14 },
  { id: 'gwn', name: '강원(북)', x: 445, y: 320, owner: 'north', capital: false, industry: 3, pop: 15,  fort: 4, troops: 10 },
  { id: 'hwh', name: '황해도',   x: 270, y: 375, owner: 'north', capital: false, industry: 5, pop: 36,  fort: 4, troops: 11 },

  // ----- 대한민국 -----
  { id: 'seo', name: '서울',     x: 305, y: 440, owner: 'south', capital: true,  industry: 10, pop: 96,  fort: 5, troops: 13 },
  { id: 'gg',  name: '경기·인천', x: 225, y: 475, owner: 'south', capital: false, industry: 9,  pop: 134, fort: 3, troops: 9 },
  { id: 'gws', name: '강원(남)', x: 460, y: 455, owner: 'south', capital: false, industry: 3,  pop: 15,  fort: 4, troops: 8 },
  { id: 'cb',  name: '충청북도', x: 365, y: 520, owner: 'south', capital: false, industry: 5,  pop: 16,  fort: 2, troops: 5 },
  { id: 'cn',  name: '충남·대전', x: 270, y: 555, owner: 'south', capital: false, industry: 6,  pop: 35,  fort: 2, troops: 5 },
  { id: 'gb',  name: '경북·대구', x: 480, y: 560, owner: 'south', capital: false, industry: 7,  pop: 50,  fort: 2, troops: 6 },
  { id: 'jb',  name: '전라북도', x: 300, y: 625, owner: 'south', capital: false, industry: 4,  pop: 18,  fort: 2, troops: 4 },
  { id: 'gn',  name: '경남·부산', x: 490, y: 655, owner: 'south', capital: false, industry: 8,  pop: 78,  fort: 3, troops: 7 },
  { id: 'jn',  name: '전남·광주', x: 300, y: 705, owner: 'south', capital: false, industry: 5,  pop: 33,  fort: 2, troops: 5 },
  { id: 'jj',  name: '제주',     x: 300, y: 830, owner: 'south', capital: false, industry: 2,  pop: 7,   fort: 3, troops: 3 },
];

const ADJACENCY = {
  hb:  ['yg', 'hn'],
  yg:  ['hb', 'jg', 'hn'],
  jg:  ['yg', 'pb', 'pn'],
  pb:  ['jg', 'pn'],
  hn:  ['hb', 'yg', 'pn', 'gwn'],
  pn:  ['jg', 'pb', 'py', 'hn', 'gwn'],
  py:  ['pn', 'hwh', 'gwn'],
  gwn: ['hn', 'pn', 'py', 'hwh', 'gws'],          // 전선: 강원(남)과 접경
  hwh: ['py', 'gwn', 'seo', 'gg'],                 // 전선: 서울·경기와 접경

  seo: ['hwh', 'gg', 'gws', 'cb'],
  gg:  ['hwh', 'seo', 'cn', 'cb'],
  gws: ['gwn', 'seo', 'cb', 'gb'],
  cb:  ['seo', 'gg', 'gws', 'cn', 'gb', 'jb'],
  cn:  ['gg', 'cb', 'jb'],
  gb:  ['gws', 'cb', 'gn', 'jb'],
  jb:  ['cb', 'cn', 'gb', 'jn', 'gn'],
  gn:  ['gb', 'jb', 'jn'],
  jn:  ['jb', 'gn', 'jj'],
  jj:  ['jn'],                                     // 해상 연결
};

// 병종 정의
const UNIT_TYPES = {
  inf: { key: 'inf', name: '보병사단',  icon: '🪖', power: 4,  cost: 120, supply: 3, mp: 8, turns: 1 },
  mech:{ key: 'mech',name: '기계화사단', icon: '🛡️', power: 7,  cost: 260, supply: 6, mp: 6, turns: 2 },
  arm: { key: 'arm', name: '기갑사단',  icon: '⚙️', power: 10, cost: 400, supply: 9, mp: 5, turns: 2 },
  art: { key: 'art', name: '포병여단',  icon: '💥', power: 6,  cost: 200, supply: 5, mp: 3, turns: 1 },
};

// 난이도 설정
const DIFFICULTY = {
  easy:   { aiAggro: 0.35, aiBudget: 0.7, startMoney: 1400, label: '평이' },
  normal: { aiAggro: 0.55, aiBudget: 1.0, startMoney: 1000, label: '표준' },
  hard:   { aiAggro: 0.8,  aiBudget: 1.4, startMoney: 700,  label: '치열' },
};

if (typeof module !== 'undefined') { module.exports = { PROVINCES, ADJACENCY, UNIT_TYPES, DIFFICULTY }; }
